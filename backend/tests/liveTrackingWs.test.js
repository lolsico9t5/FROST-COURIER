import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';
import { clearShelterData } from '../src/repositories/shelter.repository.js';
import { attachLiveTrackingWebSocket } from '../src/utils/liveTrackingWs.js';
import { generateToken } from '../src/utils/generateToken.js';

let server;
let wsBridge;
let baseUrl;
let wsUrl;

const createUserWithToken = async ({
  email,
  fullName,
  role,
  approvalStatus = 'APPROVED',
  accountStatus = 'ACTIVE',
}) => {
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const user = await createUser({
    fullName,
    email,
    passwordHash,
    role,
    approvalStatus,
    accountStatus,
  });
  const token = generateToken({ sub: user.userId, email: user.email, role });
  return { user, token };
};

const openWs = (token) =>
  new Promise((resolve, reject) => {
    const url = token ? `${wsUrl}?token=${encodeURIComponent(token)}` : wsUrl;
    const ws = new WebSocket(url);
    const onOpen = () => {
      ws.removeEventListener('error', onError);
      resolve(ws);
    };
    const onError = (err) => {
      ws.removeEventListener('open', onOpen);
      reject(err);
    };
    ws.addEventListener('open', onOpen, { once: true });
    ws.addEventListener('error', onError, { once: true });
  });

const nextMessage = (ws) =>
  new Promise((resolve) => {
    ws.addEventListener('message', (event) => resolve(JSON.parse(event.data)), {
      once: true,
    });
  });

describe('Task C - WebSocket Live Delivery Tracking', () => {
  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        wsUrl = `ws://127.0.0.1:${port}/ws/tracking`;
        wsBridge = attachLiveTrackingWebSocket(server);
        resolve();
      });
    });
  });

  after(async () => {
    wsBridge.close();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(async () => {
    await clearUsers();
    await clearDonations();
    await clearShelterData();
  });

  it('rejects unauthenticated and invalid-token WebSocket upgrades', async () => {
    await assert.rejects(() => openWs(null));
    await assert.rejects(() => openWs('invalid.jwt.token'));
  });

  it('bridges authorized live location updates to destination shelter, isolates other shelters, enforces volunteer publish rights, validates coordinates, and cleans up listeners', async () => {
    const donor = await createUserWithToken({
      email: 'donor@ws.org',
      fullName: 'WS Donor',
      role: 'DONOR',
    });
    const shelterA = await createUserWithToken({
      email: 'sa@ws.org',
      fullName: 'Shelter A',
      role: 'SHELTER',
    });
    const shelterB = await createUserWithToken({
      email: 'sb@ws.org',
      fullName: 'Shelter B',
      role: 'SHELTER',
    });
    const vol1 = await createUserWithToken({
      email: 'v1@ws.org',
      fullName: 'Vol One',
      role: 'VOLUNTEER',
    });
    const vol2 = await createUserWithToken({
      email: 'v2@ws.org',
      fullName: 'Vol Two',
      role: 'VOLUNTEER',
    });

    const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donor.token}` };
    const hA = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelterA.token}` };
    const hV1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol1.token}` };

    const donation = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: hD,
          body: JSON.stringify({ title: 'Blankets', category: 'BLANKETS', quantity: 20 }),
        })
      ).json()
    ).data.donation;

    const reqA = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({
            itemCategory: 'BLANKETS',
            itemName: 'Thermal Blankets',
            quantityRequired: 20,
            unit: 'blankets',
            priority: 'HIGH',
            requiredByDate: '2026-12-30T18:00:00.000Z',
            receivingLocation: {
              address: '410 Pine St, North District',
              latitude: 40.7812,
              longitude: -73.9735,
            },
            contactPerson: 'Maya Lin',
            contactNumber: '+15551112222',
          }),
        })
      ).json()
    ).data.request;

    const claimData = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({ requestId: reqA.requestId, quantity: 20 }),
        })
      ).json()
    ).data;
    const deliveryId = claimData.deliveryTask.deliveryId;

    await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/accept`, {
      method: 'POST',
      headers: hV1,
    });

    // Open WebSockets for Shelter A (authorized), Shelter B (unauthorized), Vol 1 (assigned), Vol 2 (unassigned)
    const wsA = await openWs(shelterA.token);
    const wsB = await openWs(shelterB.token);
    const wsV1 = await openWs(vol1.token);
    const wsV2 = await openWs(vol2.token);

    try {
      // Shelter A subscribes -> success
      const subAMsgPromise = nextMessage(wsA);
      wsA.send(JSON.stringify({ type: 'subscribe', deliveryId }));
      const subAMsg = await subAMsgPromise;
      assert.equal(subAMsg.type, 'subscribed');
      assert.equal(wsBridge.getListenerCount(deliveryId), 1);

      // Shelter B subscribes -> FORBIDDEN
      const subBMsgPromise = nextMessage(wsB);
      wsB.send(JSON.stringify({ type: 'subscribe', deliveryId }));
      const subBMsg = await subBMsgPromise;
      assert.equal(subBMsg.type, 'error');
      assert.equal(subBMsg.code, 'FORBIDDEN');

      // Unassigned Vol 2 tries publishing -> FORBIDDEN
      const v2ErrPromise = nextMessage(wsV2);
      wsV2.send(
        JSON.stringify({
          type: 'location_update',
          deliveryId,
          latitude: 40.74,
          longitude: -73.99,
        })
      );
      const v2Err = await v2ErrPromise;
      assert.equal(v2Err.type, 'error');
      assert.equal(v2Err.code, 'FORBIDDEN');

      // Invalid coordinates rejected
      const badCoordPromise = nextMessage(wsV1);
      wsV1.send(
        JSON.stringify({
          type: 'location_update',
          deliveryId,
          latitude: 120,
          longitude: -73.99,
        })
      );
      const badCoord = await badCoordPromise;
      assert.equal(badCoord.code, 'INVALID_COORDINATES');

      // Assigned Vol 1 publishes valid live location via WS -> Shelter A receives update without private fields
      const shelterReceivePromise = nextMessage(wsA);
      const ackPromise = nextMessage(wsV1);
      wsV1.send(
        JSON.stringify({
          type: 'location_update',
          deliveryId,
          latitude: 40.742,
          longitude: -73.988,
          routeProgressPercent: 35,
        })
      );

      const [ackMsg, shelterUpdate] = await Promise.all([ackPromise, shelterReceivePromise]);
      assert.equal(ackMsg.type, 'ack');
      assert.equal(shelterUpdate.type, 'location_update');
      assert.equal(shelterUpdate.deliveryId, deliveryId);
      assert.equal(shelterUpdate.location.latitude, 40.742);
      assert.equal(shelterUpdate.location.longitude, -73.988);
      assert.equal(shelterUpdate.location.volunteerEmail, undefined);
      assert.equal(shelterUpdate.location.passwordHash, undefined);
    } finally {
      wsA.close();
      wsB.close();
      wsV1.close();
      wsV2.close();
    }

    // Allow socket close events to settle and verify emitter listener cleanup
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(wsBridge.getListenerCount(deliveryId), 0);
  });
});
