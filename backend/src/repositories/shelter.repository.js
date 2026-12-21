import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { shelterDynamoDbRepository } from './dynamodb/shelter.dynamodb.repository.js';

export const SHELTER_REQUEST_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  OPEN: 'OPEN',
  PARTIALLY_FULFILLED: 'PARTIALLY_FULFILLED',
  FULFILLED: 'FULFILLED',
  CANCELLED: 'CANCELLED',
});

export const SHELTER_REQUEST_PRIORITIES = Object.freeze({
  LOW: 'LOW',
  NORMAL: 'NORMAL',
  HIGH: 'HIGH',
  URGENT: 'URGENT',
});

export const CLAIM_STATUSES = Object.freeze({
  CONFIRMED: 'CONFIRMED',
  CANCELLED: 'CANCELLED',
  COMPLETED: 'COMPLETED',
});

export const DELIVERY_TASK_STATUSES = Object.freeze({
  WAITING_VOLUNTEER: 'WAITING_VOLUNTEER',
  ACCEPTED: 'ACCEPTED',
  TRAVELLING_TO_PICKUP: 'TRAVELLING_TO_PICKUP',
  PICKUP_CONFIRMED: 'PICKUP_CONFIRMED',
  IN_TRANSIT: 'IN_TRANSIT',
  DELIVERED: 'DELIVERED',
  RECEIPT_CONFIRMED: 'RECEIPT_CONFIRMED',
  RETURN_INITIATED: 'RETURN_INITIATED',
  RETURNED: 'RETURNED',
  CANCELLED: 'CANCELLED',
});

/**
 * Temporary in-memory Shelter repository.
 * Designed with an async interface so it can be replaced with Amazon DynamoDB later.
 */
const shelterRequestsById = new Map();
const idempotencyKeyToRequestId = new Map();
const claimsById = new Map();
const claimIdempotencyKeys = new Map();
const deliveryTasksById = new Map();
const notificationsById = new Map();
const receivingLocationsById = new Map();
const shelterPreferencesById = new Map();

const cloneRequest = (request) => {
  if (!request) return null;
  return {
    ...request,
    receivingLocation: request.receivingLocation
      ? { ...request.receivingLocation }
      : null,
    timeline: Array.isArray(request.timeline)
      ? request.timeline.map((entry) => ({ ...entry }))
      : [],
    claims: Array.isArray(request.claims)
      ? request.claims.map((claim) => ({ ...claim }))
      : [],
    deliveries: Array.isArray(request.deliveries)
      ? request.deliveries.map((delivery) => ({ ...delivery }))
      : [],
  };
};

export const createShelterRequestRecord = async ({
  shelterId,
  itemCategory,
  itemName,
  quantityRequired,
  unit,
  priority = SHELTER_REQUEST_PRIORITIES.NORMAL,
  requiredByDate,
  receivingLocation,
  contactPerson,
  contactNumber,
  additionalInstructions = '',
  status = SHELTER_REQUEST_STATUSES.OPEN,
  idempotencyKey = null,
  timeline = [],
}) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.createShelterRequestRecord({
      shelterId, itemCategory, itemName, quantityRequired, unit, priority,
      requiredByDate, receivingLocation, contactPerson, contactNumber,
      additionalInstructions, status, idempotencyKey, timeline,
    });
  }
  const now = new Date().toISOString();
  const request = {
    requestId: randomUUID(),
    shelterId,
    itemCategory,
    itemName,
    quantityRequired,
    committedQuantity: 0,
    receivedQuantity: 0,
    unit,
    priority,
    requiredByDate,
    receivingLocation: { ...receivingLocation },
    contactPerson,
    contactNumber,
    additionalInstructions,
    status,
    closedEarly: false,
    idempotencyKey,
    timeline: timeline.map((entry) => ({ ...entry })),
    claims: [],
    deliveries: [],
    createdAt: now,
    updatedAt: now,
  };

  shelterRequestsById.set(request.requestId, request);
  if (idempotencyKey) {
    idempotencyKeyToRequestId.set(`${shelterId}:${idempotencyKey}`, request.requestId);
  }

  return cloneRequest(request);
};

export const findShelterRequestById = async (requestId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findShelterRequestById(requestId);
  if (!requestId) return null;
  return cloneRequest(shelterRequestsById.get(requestId));
};

export const findShelterRequestByIdempotencyKey = async (shelterId, idempotencyKey) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findShelterRequestByIdempotencyKey(shelterId, idempotencyKey);
  if (!shelterId || !idempotencyKey) return null;
  const requestId = idempotencyKeyToRequestId.get(`${shelterId}:${idempotencyKey}`);
  if (!requestId) return null;
  return cloneRequest(shelterRequestsById.get(requestId));
};

export const findShelterRequestsByShelterId = async (shelterId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findShelterRequestsByShelterId(shelterId);
  const results = [];
  for (const request of shelterRequestsById.values()) {
    if (request.shelterId !== shelterId) continue;
    results.push(cloneRequest(request));
  }
  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findAllShelterRequests = async () => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findAllShelterRequests();
  return [...shelterRequestsById.values()]
    .map(cloneRequest)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const updateShelterRequestRecord = async (requestId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.updateShelterRequestRecord(requestId, updates, options);
  const existing = shelterRequestsById.get(requestId);
  if (!existing) return null;

  const updated = {
    ...existing,
    ...updates,
    requestId: existing.requestId,
    shelterId: existing.shelterId,
    updatedAt: new Date().toISOString(),
  };

  shelterRequestsById.set(requestId, updated);
  return cloneRequest(updated);
};

const cloneClaim = (claim) => (claim ? { ...claim } : null);

const cloneDeliveryTask = (task) => {
  if (!task) return null;
  return {
    ...task,
    pickupLocation: task.pickupLocation ? { ...task.pickupLocation } : null,
    receivingLocation: task.receivingLocation ? { ...task.receivingLocation } : null,
    timeline: Array.isArray(task.timeline)
      ? task.timeline.map((e) => ({ ...e }))
      : [],
  };
};

const getActiveReservedQuantitySync = (donationId) => {
  let reserved = 0;
  for (const claim of claimsById.values()) {
    if (claim.donationId !== donationId) continue;
    if (claim.status === CLAIM_STATUSES.CONFIRMED || claim.status === CLAIM_STATUSES.COMPLETED) {
      reserved += claim.quantity;
    }
  }
  return reserved;
};

export const getReservedQuantityByDonationId = async (donationId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.getReservedQuantityByDonationId(donationId);
  return getActiveReservedQuantitySync(donationId);
};

export const getReservedQuantitiesMap = async () => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.getReservedQuantitiesMap();
  const map = new Map();
  for (const claim of claimsById.values()) {
    if (claim.status === CLAIM_STATUSES.CONFIRMED || claim.status === CLAIM_STATUSES.COMPLETED) {
      map.set(claim.donationId, (map.get(claim.donationId) || 0) + claim.quantity);
    }
  }
  return map;
};

/**
 * Atomically checks stock availability, prevents duplicate claims, reserves donation stock,
 * updates request committedQuantity, creates a claim record, and creates an unassigned
 * volunteer delivery task. No awaits occur inside the critical section.
 */
export const reserveDonationStockAtomically = async ({
  shelterId,
  requestId,
  donationId,
  originalDonationQuantity,
  quantity,
  unit,
  itemCategory,
  itemName,
  pickupLocation,
  receivingLocation,
  idempotencyKey = null,
  requestTimelineEntry = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.reserveDonationStockAtomically({
      shelterId, requestId, donationId, originalDonationQuantity, quantity,
      unit, itemCategory, itemName, pickupLocation, receivingLocation,
      idempotencyKey, requestTimelineEntry,
    });
  }
  if (idempotencyKey) {
    const existingClaimId = claimIdempotencyKeys.get(`${shelterId}:${idempotencyKey}`);
    if (existingClaimId) {
      return { errorCode: 'DUPLICATE_CLAIM', claim: cloneClaim(claimsById.get(existingClaimId)) };
    }
  }

  const request = shelterRequestsById.get(requestId);
  if (!request) {
    return { errorCode: 'REQUEST_NOT_FOUND' };
  }

  const alreadyReserved = getActiveReservedQuantitySync(donationId);
  const availableStock = originalDonationQuantity - alreadyReserved;
  if (quantity > availableStock) {
    return { errorCode: 'INSUFFICIENT_STOCK', availableStock };
  }

  const requestRemainingToCommit =
    request.quantityRequired - request.receivedQuantity - request.committedQuantity;
  if (quantity > requestRemainingToCommit) {
    return {
      errorCode: 'EXCEEDS_REQUEST_NEED',
      requestRemainingToCommit,
    };
  }

  const now = new Date().toISOString();
  const claimId = randomUUID();
  const deliveryId = randomUUID();

  const claim = {
    claimId,
    shelterId,
    requestId,
    donationId,
    deliveryId,
    itemCategory,
    itemName,
    quantity,
    unit,
    status: CLAIM_STATUSES.CONFIRMED,
    idempotencyKey,
    createdAt: now,
    updatedAt: now,
  };

  const deliveryTask = {
    deliveryId,
    claimId,
    donationId,
    requestId,
    shelterId,
    itemCategory,
    itemName,
    quantity,
    unit,
    pickupLocation: pickupLocation ? { ...pickupLocation } : null,
    receivingLocation: receivingLocation ? { ...receivingLocation } : null,
    volunteerId: null,
    volunteerName: null,
    status: DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER,
    liveLocation: null,
    route: null,
    routeProgressPercent: 0,
    timeline: [
      {
        status: DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER,
        actorId: shelterId,
        note: 'Claim confirmed; delivery task exposed for volunteer acceptance',
        timestamp: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  claimsById.set(claimId, claim);
  deliveryTasksById.set(deliveryId, deliveryTask);
  if (idempotencyKey) {
    claimIdempotencyKeys.set(`${shelterId}:${idempotencyKey}`, claimId);
  }

  const updatedRequest = {
    ...request,
    committedQuantity: request.committedQuantity + quantity,
    claims: [...request.claims, { claimId, donationId, quantity, status: claim.status, createdAt: now }],
    deliveries: [...request.deliveries, { deliveryId, claimId, quantity, status: deliveryTask.status, createdAt: now }],
    timeline: requestTimelineEntry
      ? [...request.timeline, { ...requestTimelineEntry, timestamp: now }]
      : request.timeline,
    updatedAt: now,
  };
  shelterRequestsById.set(requestId, updatedRequest);

  return {
    claim: cloneClaim(claim),
    deliveryTask: cloneDeliveryTask(deliveryTask),
    request: cloneRequest(updatedRequest),
    availableStockAfterClaim: availableStock - quantity,
  };
};

export const findClaimsByShelterId = async (shelterId, { status } = {}) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findClaimsByShelterId(shelterId, { status });
  const results = [];
  for (const claim of claimsById.values()) {
    if (claim.shelterId !== shelterId) continue;
    if (status && claim.status !== status) continue;
    results.push(cloneClaim(claim));
  }
  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findClaimById = async (claimId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findClaimById(claimId);
  if (!claimId) return null;
  return cloneClaim(claimsById.get(claimId));
};

export const cancelClaimAtomically = async ({ claimId, actorId, reason = null }) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.cancelClaimAtomically({ claimId, actorId, reason });
  const claim = claimsById.get(claimId);
  if (!claim) {
    return { errorCode: 'CLAIM_NOT_FOUND' };
  }
  if (claim.status !== CLAIM_STATUSES.CONFIRMED) {
    return { errorCode: 'CLAIM_NOT_CANCELLABLE', status: claim.status };
  }

  const delivery = deliveryTasksById.get(claim.deliveryId);
  if (delivery && delivery.status !== DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER) {
    return { errorCode: 'DELIVERY_ALREADY_STARTED', deliveryStatus: delivery.status };
  }

  const now = new Date().toISOString();
  const updatedClaim = {
    ...claim,
    status: CLAIM_STATUSES.CANCELLED,
    cancellationReason: reason,
    updatedAt: now,
  };
  claimsById.set(claimId, updatedClaim);

  if (delivery) {
    deliveryTasksById.set(delivery.deliveryId, {
      ...delivery,
      status: DELIVERY_TASK_STATUSES.CANCELLED,
      timeline: [
        ...delivery.timeline,
        {
          status: DELIVERY_TASK_STATUSES.CANCELLED,
          actorId,
          note: reason || 'Claim cancelled by Shelter before volunteer acceptance',
          timestamp: now,
        },
      ],
      updatedAt: now,
    });
  }

  const request = shelterRequestsById.get(claim.requestId);
  if (request) {
    shelterRequestsById.set(request.requestId, {
      ...request,
      committedQuantity: Math.max(0, request.committedQuantity - claim.quantity),
      claims: request.claims.map((c) =>
        c.claimId === claimId ? { ...c, status: CLAIM_STATUSES.CANCELLED } : c
      ),
      deliveries: request.deliveries.map((d) =>
        d.deliveryId === claim.deliveryId
          ? { ...d, status: DELIVERY_TASK_STATUSES.CANCELLED }
          : d
      ),
      timeline: [
        ...request.timeline,
        {
          action: 'CLAIM_CANCELLED',
          previousStatus: request.status,
          newStatus: request.status,
          actorId,
          note: reason || `Released ${claim.quantity} ${claim.unit} back to donation stock`,
          timestamp: now,
        },
      ],
      updatedAt: now,
    });
  }

  return {
    claim: cloneClaim(updatedClaim),
    deliveryTask: delivery ? cloneDeliveryTask(deliveryTasksById.get(delivery.deliveryId)) : null,
  };
};

export const findDeliveryTaskById = async (deliveryId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findDeliveryTaskById(deliveryId);
  if (!deliveryId) return null;
  return cloneDeliveryTask(deliveryTasksById.get(deliveryId));
};

export const findDeliveryTasksByShelterId = async (shelterId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findDeliveryTasksByShelterId(shelterId);
  const results = [];
  for (const task of deliveryTasksById.values()) {
    if (task.shelterId !== shelterId) continue;
    results.push(cloneDeliveryTask(task));
  }
  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findAllDeliveryTasks = async () => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findAllDeliveryTasks();
  return [...deliveryTasksById.values()]
    .map(cloneDeliveryTask)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

/**
 * Atomically assigns an unassigned delivery task to a volunteer.
 * No awaits occur inside the critical section.
 */
export const acceptDeliveryTaskAtomically = async ({
  deliveryId,
  volunteerId,
  volunteerName,
  route,
  nextStatus,
  note,
  scheduledPickupAt = null,
  assignmentPriority = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.acceptDeliveryTaskAtomically({
      deliveryId, volunteerId, volunteerName, route, nextStatus, note, scheduledPickupAt, assignmentPriority,
    });
  }
  const existing = deliveryTasksById.get(deliveryId);
  if (!existing) {
    return { errorCode: 'NOT_FOUND' };
  }

  const isUnassignedStatus =
    existing.status === DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER ||
    existing.status === 'PENDING_VOLUNTEER';

  if (!isUnassignedStatus || existing.volunteerId) {
    return { errorCode: 'ALREADY_ACCEPTED', currentStatus: existing.status };
  }

  const now = new Date().toISOString();
  const updated = {
    ...existing,
    volunteerId,
    volunteerName,
    status: nextStatus,
    acceptedAt: now,
    scheduledPickupAt: scheduledPickupAt ?? null,
    assignmentPriority: assignmentPriority ?? null,
    route,
    originalRoute: existing.originalRoute || route,
    routeProgressPercent: existing.routeProgressPercent || 0,
    timeline: [
      ...existing.timeline,
      {
        status: nextStatus,
        actorId: volunteerId,
        note,
        timestamp: now,
      },
    ],
    updatedAt: now,
  };

  deliveryTasksById.set(deliveryId, updated);
  return { deliveryTask: cloneDeliveryTask(updated) };
};

/**
 * Inserts a new delivery task record (used for child deliveries during partial fulfillment splits).
 */
export const createDeliveryTaskRecord = async (taskData) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.createDeliveryTaskRecord(taskData);
  const now = new Date().toISOString();
  const delivery = {
    deliveryId: randomUUID(),
    ...taskData,
    createdAt: now,
    updatedAt: now,
  };
  deliveryTasksById.set(delivery.deliveryId, delivery);
  return cloneDeliveryTask(delivery);
};

export const updateDeliveryTaskRecord = async (deliveryId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.updateDeliveryTaskRecord(deliveryId, updates, options);
  }
  const existing = deliveryTasksById.get(deliveryId);
  if (!existing) return null;

  if (
    Array.isArray(options.expectedNotStatuses) &&
    options.expectedNotStatuses.includes(existing.status)
  ) {
    return null;
  }

  if (
    options.requireBeforeHalfway &&
    (existing.halfwayReached === true || (existing.routeProgressPercent ?? 0) >= 50)
  ) {
    return null;
  }

  const updated = {
    ...existing,
    ...updates,
    deliveryId: existing.deliveryId,
    updatedAt: new Date().toISOString(),
  };

  deliveryTasksById.set(deliveryId, updated);
  return cloneDeliveryTask(updated);
};

export const splitPartialDeliveryAtomically = async (params) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.splitPartialDeliveryAtomically(params);
  }
  throw new Error('splitPartialDeliveryAtomically is only supported in STORAGE_BACKEND=dynamodb');
};

export const updateClaimRecord = async (claimId, updates) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.updateClaimRecord(claimId, updates);
  const existing = claimsById.get(claimId);
  if (!existing) return null;

  const updated = {
    ...existing,
    ...updates,
    claimId: existing.claimId,
    updatedAt: new Date().toISOString(),
  };

  claimsById.set(claimId, updated);
  return cloneClaim(updated);
};

export const createShelterNotification = async ({
  shelterId,
  category,
  message,
  relatedRequestId = null,
  relatedDonationId = null,
  relatedDeliveryId = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.createShelterNotification({
      shelterId, category, message, relatedRequestId, relatedDonationId, relatedDeliveryId,
    });
  }
  const notification = {
    notificationId: randomUUID(),
    shelterId,
    category,
    message,
    relatedRequestId,
    relatedDonationId,
    relatedDeliveryId,
    isRead: false,
    readAt: null,
    createdAt: new Date().toISOString(),
  };

  notificationsById.set(notification.notificationId, notification);
  return { ...notification };
};

export const findNotificationsByShelterId = async (
  shelterId,
  { category, unreadOnly = false } = {}
) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findNotificationsByShelterId(shelterId, { category, unreadOnly });
  const results = [];
  for (const n of notificationsById.values()) {
    if (n.shelterId !== shelterId) continue;
    if (category && n.category !== category) continue;
    if (unreadOnly && n.isRead) continue;
    results.push({ ...n });
  }
  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findNotificationById = async (notificationId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findNotificationById(notificationId);
  if (!notificationId) return null;
  const n = notificationsById.get(notificationId);
  return n ? { ...n } : null;
};

export const markNotificationRead = async (notificationId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.markNotificationRead(notificationId);
  const existing = notificationsById.get(notificationId);
  if (!existing) return null;
  const updated = {
    ...existing,
    isRead: true,
    readAt: existing.readAt || new Date().toISOString(),
  };
  notificationsById.set(notificationId, updated);
  return { ...updated };
};

export const markAllNotificationsReadForShelter = async (shelterId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.markAllNotificationsReadForShelter(shelterId);
  const now = new Date().toISOString();
  let updatedCount = 0;
  for (const [id, existing] of notificationsById.entries()) {
    if (existing.shelterId !== shelterId || existing.isRead) continue;
    notificationsById.set(id, { ...existing, isRead: true, readAt: now });
    updatedCount += 1;
  }
  return updatedCount;
};

export const createReceivingLocation = async ({
  shelterId,
  label,
  address,
  city = null,
  district = null,
  state = null,
  pinCode = null,
  latitude = null,
  longitude = null,
  isDefault = false,
}) => {
  if (env.isDynamoDbEnabled) {
    return shelterDynamoDbRepository.createReceivingLocation({
      shelterId, label, address, city, district, state, pinCode, latitude, longitude, isDefault,
    });
  }
  const now = new Date().toISOString();
  if (isDefault) {
    for (const [id, loc] of receivingLocationsById.entries()) {
      if (loc.shelterId === shelterId && loc.isDefault) {
        receivingLocationsById.set(id, { ...loc, isDefault: false, updatedAt: now });
      }
    }
  }

  const location = {
    locationId: randomUUID(),
    shelterId,
    label,
    address,
    city,
    district,
    state,
    pinCode,
    latitude,
    longitude,
    isDefault,
    createdAt: now,
    updatedAt: now,
  };
  receivingLocationsById.set(location.locationId, location);
  return { ...location };
};

export const findReceivingLocationsByShelterId = async (shelterId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findReceivingLocationsByShelterId(shelterId);
  const results = [];
  for (const loc of receivingLocationsById.values()) {
    if (loc.shelterId !== shelterId) continue;
    results.push({ ...loc });
  }
  return results.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
};

export const findReceivingLocationById = async (locationId, options = {}) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findReceivingLocationById(locationId, options);
  if (!locationId) return null;
  const loc = receivingLocationsById.get(locationId);
  return loc ? { ...loc } : null;
};

export const updateReceivingLocationById = async (locationId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.updateReceivingLocationById(locationId, updates, options);
  const existing = receivingLocationsById.get(locationId);
  if (!existing) return null;

  const now = new Date().toISOString();
  if (updates.isDefault === true) {
    for (const [id, loc] of receivingLocationsById.entries()) {
      if (loc.shelterId === existing.shelterId && id !== locationId && loc.isDefault) {
        receivingLocationsById.set(id, { ...loc, isDefault: false, updatedAt: now });
      }
    }
  }

  const updated = {
    ...existing,
    ...updates,
    locationId: existing.locationId,
    shelterId: existing.shelterId,
    updatedAt: now,
  };
  receivingLocationsById.set(locationId, updated);
  return { ...updated };
};

export const findShelterPreferences = async (shelterId) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.findShelterPreferences(shelterId);
  const existing = shelterPreferencesById.get(shelterId);
  return existing
    ? { ...existing }
    : {
        notificationPreferences: { email: true, inApp: true, deliveryAlerts: true },
        language: 'en',
      };
};

export const upsertShelterPreferences = async (shelterId, updates) => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.upsertShelterPreferences(shelterId, updates);
  const existing = await findShelterPreferences(shelterId);
  const next = {
    notificationPreferences: {
      ...existing.notificationPreferences,
      ...(updates.notificationPreferences || {}),
    },
    language: updates.language ?? existing.language,
  };
  shelterPreferencesById.set(shelterId, next);
  return { ...next };
};

export const clearShelterData = async () => {
  if (env.isDynamoDbEnabled) return shelterDynamoDbRepository.clearShelterData();
  shelterRequestsById.clear();
  idempotencyKeyToRequestId.clear();
  claimsById.clear();
  claimIdempotencyKeys.clear();
  deliveryTasksById.clear();
  notificationsById.clear();
  receivingLocationsById.clear();
  shelterPreferencesById.clear();
};
