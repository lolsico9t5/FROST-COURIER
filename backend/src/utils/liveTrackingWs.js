import { createHash } from 'node:crypto';
import { verifyToken } from './generateToken.js';
import { findUserById } from '../repositories/user.repository.js';
import { findDeliveryTaskById } from '../repositories/shelter.repository.js';
import { submitDeliveryLiveLocation } from '../services/shelter.service.js';
import { deliveryLocationEmitter } from './routeService.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_PATH = '/ws/tracking';

const encodeTextFrame = (text) => {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;

  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
};

const encodeControlFrame = (opcode, payload = Buffer.alloc(0)) => {
  const header = Buffer.alloc(2);
  header[0] = 0x80 | opcode;
  header[1] = payload.length;
  return Buffer.concat([header, payload]);
};

const parseFrames = (buffer) => {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const isMasked = (secondByte & 0x80) !== 0;
    let payloadLength = secondByte & 0x7f;
    let headerSize = 2;

    if (payloadLength === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLength = buffer.readUInt16BE(offset + 2);
      headerSize = 4;
    } else if (payloadLength === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLength = Number(buffer.readBigUInt64BE(offset + 2));
      headerSize = 10;
    }

    const maskSize = isMasked ? 4 : 0;
    const frameSize = headerSize + maskSize + payloadLength;
    if (offset + frameSize > buffer.length) break;

    const payloadStart = offset + headerSize + maskSize;
    const payload = Buffer.from(buffer.subarray(payloadStart, payloadStart + payloadLength));

    if (isMasked) {
      const mask = buffer.subarray(offset + headerSize, offset + headerSize + 4);
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] ^= mask[i % 4];
      }
    }

    messages.push({ opcode, payload });
    offset += frameSize;
  }

  return { messages, remaining: buffer.subarray(offset) };
};

const rejectUpgrade = (socket, statusCode, message) => {
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${message.length}\r\n\r\n${message}`
  );
  socket.destroy();
};

const isValidCoordinate = (val, min, max) =>
  typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;

const canUserSubscribe = (user, delivery) => {
  if (user.role === 'ADMIN') return true;
  if (user.role === 'VOLUNTEER') {
    return Boolean(delivery.volunteerId && delivery.volunteerId === user.userId);
  }
  if (user.role === 'SHELTER') {
    if (user.approvalStatus !== 'APPROVED') return false;
    if (delivery.shelterId === user.userId) return true;
    return (delivery.remappingRequests || []).some((remap) =>
      remap.allocations.some((a) => a.targetShelterId === user.userId)
    );
  }
  return false;
};

/**
 * Attaches an authenticated, delivery-isolated WebSocket live tracking server
 * bridged directly to deliveryLocationEmitter.
 */
export const attachLiveTrackingWebSocket = (httpServer) => {
  const rooms = new Map(); // deliveryId -> Set<client>
  const roomListeners = new Map(); // deliveryId -> emitter handler
  const clients = new Set();

  const sendJson = (client, payload) => {
    if (client.closed || client.socket.destroyed) return;
    try {
      client.socket.write(encodeTextFrame(JSON.stringify(payload)));
    } catch {
      cleanupClient(client);
    }
  };

  const unsubscribeClientFromRoom = (client, deliveryId) => {
    const room = rooms.get(deliveryId);
    if (room) {
      room.delete(client);
      if (room.size === 0) {
        rooms.delete(deliveryId);
        const listener = roomListeners.get(deliveryId);
        if (listener) {
          deliveryLocationEmitter.off(`delivery:${deliveryId}`, listener);
          roomListeners.delete(deliveryId);
        }
      }
    }
    client.subscriptions.delete(deliveryId);
  };

  const cleanupClient = (client) => {
    if (client.closed) return;
    client.closed = true;
    for (const deliveryId of [...client.subscriptions]) {
      unsubscribeClientFromRoom(client, deliveryId);
    }
    clients.delete(client);
    if (!client.socket.destroyed) {
      try {
        client.socket.end(encodeControlFrame(0x8));
      } catch {
        client.socket.destroy();
      }
    }
  };

  const ensureRoomListener = (deliveryId) => {
    if (roomListeners.has(deliveryId)) return;

    const listener = (event) => {
      const room = rooms.get(deliveryId);
      if (!room || room.size === 0) return;

      // Broadcast minimal safe location data (never expose emails, phones, or hashes)
      const outbound = {
        type: 'location_update',
        deliveryId: event.deliveryId,
        location: {
          latitude: event.location.latitude,
          longitude: event.location.longitude,
          updatedAt: event.location.updatedAt,
        },
      };

      for (const subscriber of room) {
        sendJson(subscriber, outbound);
      }
    };

    roomListeners.set(deliveryId, listener);
    deliveryLocationEmitter.on(`delivery:${deliveryId}`, listener);
  };

  const handleMessage = async (client, rawText) => {
    let message;
    try {
      message = JSON.parse(rawText);
    } catch {
      sendJson(client, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Message must be valid JSON',
      });
      return;
    }

    const { type, deliveryId } = message || {};
    if (!deliveryId || typeof deliveryId !== 'string') {
      sendJson(client, {
        type: 'error',
        code: 'INVALID_DELIVERY_ID',
        message: 'deliveryId is required',
      });
      return;
    }

    if (type === 'subscribe') {
      const delivery = await findDeliveryTaskById(deliveryId);
      if (!delivery) {
        sendJson(client, {
          type: 'error',
          code: 'NOT_FOUND',
          message: 'Delivery not found',
        });
        return;
      }

      if (!canUserSubscribe(client.user, delivery)) {
        sendJson(client, {
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Not authorized to subscribe to this delivery',
        });
        return;
      }

      if (!rooms.has(deliveryId)) {
        rooms.set(deliveryId, new Set());
      }
      rooms.get(deliveryId).add(client);
      client.subscriptions.add(deliveryId);
      ensureRoomListener(deliveryId);

      sendJson(client, {
        type: 'subscribed',
        deliveryId,
        lastKnownLocation: delivery.liveLocation
          ? {
              latitude: delivery.liveLocation.latitude,
              longitude: delivery.liveLocation.longitude,
              updatedAt: delivery.liveLocation.updatedAt,
            }
          : null,
      });
      return;
    }

    if (type === 'unsubscribe') {
      unsubscribeClientFromRoom(client, deliveryId);
      sendJson(client, { type: 'unsubscribed', deliveryId });
      return;
    }

    if (type === 'location_update') {
      const { latitude, longitude, routeProgressPercent, timestamp } = message;

      if (!isValidCoordinate(latitude, -90, 90) || !isValidCoordinate(longitude, -180, 180)) {
        sendJson(client, {
          type: 'error',
          code: 'INVALID_COORDINATES',
          message: 'Valid latitude (-90..90) and longitude (-180..180) are required',
        });
        return;
      }

      if (timestamp !== undefined && Number.isNaN(Date.parse(timestamp))) {
        sendJson(client, {
          type: 'error',
          code: 'INVALID_TIMESTAMP',
          message: 'timestamp must be a valid ISO date-time string',
        });
        return;
      }

      if (client.user.role !== 'VOLUNTEER') {
        sendJson(client, {
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Only the assigned volunteer can publish location updates',
        });
        return;
      }

      try {
        const updated = await submitDeliveryLiveLocation(client.user.userId, deliveryId, {
          latitude,
          longitude,
          routeProgressPercent,
        });
        sendJson(client, {
          type: 'ack',
          deliveryId,
          updatedAt: updated.lastLocationUpdatedAt,
        });
      } catch (error) {
        sendJson(client, {
          type: 'error',
          code: error.statusCode === 403 ? 'FORBIDDEN' : 'UPDATE_FAILED',
          message: error.message,
        });
      }
      return;
    }

    sendJson(client, {
      type: 'error',
      code: 'UNKNOWN_EVENT_TYPE',
      message: 'Supported types: subscribe, unsubscribe, location_update',
    });
  };

  const onUpgrade = async (req, socket) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== WS_PATH) {
        return rejectUpgrade(socket, 404, 'Not Found');
      }

      const authHeader = req.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      const token = url.searchParams.get('token') || bearerToken;

      if (!token) {
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }

      let decoded;
      try {
        decoded = verifyToken(token);
      } catch {
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }

      const user = await findUserById(decoded.sub);
      if (!user || user.accountStatus === 'DEACTIVATED') {
        return rejectUpgrade(socket, 403, 'Forbidden');
      }

      const wsKey = req.headers['sec-websocket-key'];
      if (!wsKey) {
        return rejectUpgrade(socket, 400, 'Bad Request');
      }

      const acceptKey = createHash('sha1')
        .update(`${wsKey}${WS_GUID}`)
        .digest('base64');

      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${acceptKey}`,
          '\r\n',
        ].join('\r\n')
      );

      const client = {
        socket,
        user: {
          userId: user.userId,
          role: user.role,
          approvalStatus: user.approvalStatus || 'PENDING',
        },
        subscriptions: new Set(),
        closed: false,
      };
      clients.add(client);

      let pendingBuffer = Buffer.alloc(0);

      socket.on('data', (chunk) => {
        pendingBuffer = Buffer.concat([pendingBuffer, chunk]);
        const { messages, remaining } = parseFrames(pendingBuffer);
        pendingBuffer = remaining;

        for (const frame of messages) {
          if (frame.opcode === 0x8) {
            cleanupClient(client);
            return;
          }
          if (frame.opcode === 0x9) {
            socket.write(encodeControlFrame(0x0a, frame.payload)); // Pong
            continue;
          }
          if (frame.opcode === 0x1) {
            handleMessage(client, frame.payload.toString('utf8'));
          }
        }
      });

      socket.on('close', () => cleanupClient(client));
      socket.on('error', () => cleanupClient(client));
    } catch {
      rejectUpgrade(socket, 500, 'Internal Server Error');
    }
  };

  httpServer.on('upgrade', onUpgrade);

  return {
    close: () => {
      httpServer.off('upgrade', onUpgrade);
      for (const client of [...clients]) {
        cleanupClient(client);
      }
      for (const [deliveryId, listener] of roomListeners.entries()) {
        deliveryLocationEmitter.off(`delivery:${deliveryId}`, listener);
      }
      rooms.clear();
      roomListeners.clear();
    },
    getListenerCount: (deliveryId) =>
      deliveryLocationEmitter.listenerCount(`delivery:${deliveryId}`),
  };
};
