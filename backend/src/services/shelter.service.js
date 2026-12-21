import {
  SHELTER_REQUEST_STATUSES,
  CLAIM_STATUSES,
  DELIVERY_TASK_STATUSES,
  createShelterRequestRecord,
  findShelterRequestById,
  findShelterRequestByIdempotencyKey,
  findShelterRequestsByShelterId,
  updateShelterRequestRecord,
  getReservedQuantityByDonationId,
  getReservedQuantitiesMap,
  reserveDonationStockAtomically,
  findClaimsByShelterId,
  findClaimById,
  cancelClaimAtomically,
  updateClaimRecord,
  findDeliveryTaskById,
  findDeliveryTasksByShelterId,
  updateDeliveryTaskRecord,
  createShelterNotification,
  findNotificationsByShelterId,
  findNotificationById,
  markNotificationRead,
  markAllNotificationsReadForShelter,
  createReceivingLocation,
  findReceivingLocationsByShelterId,
  findReceivingLocationById,
  updateReceivingLocationById,
  findShelterPreferences,
  upsertShelterPreferences,
} from '../repositories/shelter.repository.js';
import {
  planRoadRoute,
  calculateRouteProgressPercent,
  broadcastDeliveryLocation,
} from '../utils/routeService.js';
import { randomUUID } from 'node:crypto';
import { findUserById, updateUserById } from '../repositories/user.repository.js';
import {
  DONATION_STATUSES,
  findAllDonations,
  findDonationById,
  updateDonationById,
  releaseDonationReservation,
  createDonorNotification,
} from '../repositories/donation.repository.js';
import { createVolunteerNotification } from '../repositories/volunteer.repository.js';
import { sanitizeUser } from './auth.service.js';
import { ApiError } from '../utils/apiResponse.js';

const PRIORITY_RANK = Object.freeze({
  URGENT: 4,
  HIGH: 3,
  NORMAL: 2,
  LOW: 1,
});

const EDITABLE_STATUSES = new Set([
  SHELTER_REQUEST_STATUSES.DRAFT,
  SHELTER_REQUEST_STATUSES.OPEN,
  SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED,
]);

const createTimelineEntry = ({
  action,
  previousStatus,
  newStatus,
  actorId,
  note = null,
}) => ({
  action,
  previousStatus,
  newStatus,
  actorId,
  note,
  timestamp: new Date().toISOString(),
});

const formatRequestView = (request) => {
  const remainingQuantity = Math.max(
    0,
    request.quantityRequired - request.receivedQuantity
  );

  return {
    ...request,
    remainingQuantity,
  };
};

const getOwnedRequestOrThrow = async (shelterId, requestId) => {
  const request = await findShelterRequestById(requestId);
  if (!request) {
    throw new ApiError(404, 'Shelter request not found');
  }

  if (request.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: you do not own this shelter request');
  }

  return request;
};

/**
 * Verifies the authenticated user is an active and Admin-approved Shelter account.
 */
export const verifyApprovedActiveShelter = async (shelterId) => {
  const user = await findUserById(shelterId);
  if (!user || user.role !== 'SHELTER') {
    throw new ApiError(403, 'Access denied: Shelter account required');
  }

  if (user.accountStatus === 'DEACTIVATED') {
    throw new ApiError(403, 'Account is deactivated. Please contact an administrator.');
  }

  if (user.approvalStatus !== 'APPROVED') {
    throw new ApiError(
      403,
      `Shelter account is not approved (current status: ${user.approvalStatus || 'PENDING'})`
    );
  }

  return user;
};

/**
 * Returns safe basic profile information for the authenticated Shelter.
 * Never exposes passwordHash or private verification documents.
 */
export const getShelterProfile = async (shelterId) => {
  const user = await findUserById(shelterId);
  if (!user) {
    throw new ApiError(404, 'Shelter profile not found');
  }

  const [savedLocations, preferences] = await Promise.all([
    findReceivingLocationsByShelterId(shelterId),
    findShelterPreferences(shelterId),
  ]);

  const { verificationDocument: _privateDoc, ...safeUser } = sanitizeUser(user);
  return {
    ...safeUser,
    accountStatus: safeUser.accountStatus || 'ACTIVE',
    approvalStatus: safeUser.approvalStatus || 'PENDING',
    defaultReceivingLocation: savedLocations.find((l) => l.isDefault) || null,
    savedReceivingLocations: savedLocations,
    notificationPreferences: preferences.notificationPreferences,
    language: preferences.language,
  };
};

export const updateShelterProfile = async (shelterId, updates) => {
  const userUpdates = {};
  if (updates.fullName !== undefined) userUpdates.fullName = updates.fullName;
  if (updates.phone !== undefined) userUpdates.phone = updates.phone;
  if (updates.address !== undefined) userUpdates.address = updates.address;

  if (Object.keys(userUpdates).length > 0) {
    const updatedUser = await updateUserById(shelterId, userUpdates);
    if (!updatedUser) {
      throw new ApiError(404, 'Shelter profile not found');
    }
  }

  if (updates.notificationPreferences !== undefined || updates.language !== undefined) {
    await upsertShelterPreferences(shelterId, {
      notificationPreferences: updates.notificationPreferences,
      language: updates.language,
    });
  }

  return getShelterProfile(shelterId);
};

export const listShelterNotifications = async (shelterId, { category, unreadOnly } = {}) => {
  const notifications = await findNotificationsByShelterId(shelterId, {
    category,
    unreadOnly,
  });
  return {
    notifications,
    total: notifications.length,
    unreadCount: notifications.filter((n) => !n.isRead).length,
  };
};

export const markShelterNotificationRead = async (shelterId, notificationId) => {
  const notification = await findNotificationById(notificationId);
  if (!notification) {
    throw new ApiError(404, 'Notification not found');
  }
  if (notification.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: you do not own this notification');
  }
  return markNotificationRead(notificationId);
};

export const markAllShelterNotificationsRead = async (shelterId) => {
  const updatedCount = await markAllNotificationsReadForShelter(shelterId);
  return { updatedCount };
};

export const listShelterLocations = async (shelterId) => {
  const locations = await findReceivingLocationsByShelterId(shelterId);
  return { locations, total: locations.length };
};

export const addShelterLocation = async (shelterId, payload) => {
  return createReceivingLocation({
    shelterId,
    ...payload,
  });
};

export const editShelterLocation = async (shelterId, locationId, updates) => {
  const existing = await findReceivingLocationById(locationId, { shelterId });
  if (!existing) {
    throw new ApiError(404, 'Receiving location not found');
  }
  if (existing.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: you do not own this receiving location');
  }
  return updateReceivingLocationById(locationId, updates, { shelterId });
};

export const setDefaultShelterLocation = async (shelterId, locationId) => {
  const existing = await findReceivingLocationById(locationId, { shelterId });
  if (!existing) {
    throw new ApiError(404, 'Receiving location not found');
  }
  if (existing.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: you do not own this receiving location');
  }
  return updateReceivingLocationById(locationId, { isDefault: true }, { shelterId });
};

/**
 * Creates a new Shelter request in DRAFT or OPEN status with duplicate-submission protection.
 */
export const createShelterRequest = async (shelterId, payload) => {
  if (payload.idempotencyKey) {
    const duplicate = await findShelterRequestByIdempotencyKey(
      shelterId,
      payload.idempotencyKey
    );
    if (duplicate) {
      throw new ApiError(
        409,
        'Duplicate request submission detected for this idempotencyKey'
      );
    }
  }

  const initialStatus = payload.saveAsDraft
    ? SHELTER_REQUEST_STATUSES.DRAFT
    : SHELTER_REQUEST_STATUSES.OPEN;

  const created = await createShelterRequestRecord({
    shelterId,
    itemCategory: payload.itemCategory,
    itemName: payload.itemName,
    quantityRequired: payload.quantityRequired,
    unit: payload.unit,
    priority: payload.priority,
    requiredByDate: payload.requiredByDate,
    receivingLocation: payload.receivingLocation,
    contactPerson: payload.contactPerson,
    contactNumber: payload.contactNumber,
    additionalInstructions: payload.additionalInstructions ?? '',
    status: initialStatus,
    idempotencyKey: payload.idempotencyKey ?? null,
    timeline: [
      createTimelineEntry({
        action: payload.saveAsDraft ? 'SAVED_AS_DRAFT' : 'PUBLISHED',
        previousStatus: null,
        newStatus: initialStatus,
        actorId: shelterId,
      }),
    ],
  });

  return formatRequestView(created);
};

const emitShelterNotification = async (params) => {
  await createShelterNotification(params);
};

/**
 * Lists requests belonging to the authenticated Shelter with search, filters, sorting, and pagination.
 */
export const listShelterRequests = async (
  shelterId,
  {
    search,
    status,
    priority,
    requiredByDate,
    sortBy = 'newest',
    page = 1,
    limit = 10,
  } = {}
) => {
  let requests = await findShelterRequestsByShelterId(shelterId);

  if (search) {
    const normalizedSearch = search.toLowerCase();
    requests = requests.filter(
      (req) =>
        req.requestId.toLowerCase().includes(normalizedSearch) ||
        req.itemName.toLowerCase().includes(normalizedSearch) ||
        req.itemCategory.toLowerCase().includes(normalizedSearch)
    );
  }

  if (status) {
    requests = requests.filter((req) => req.status === status);
  }

  if (priority) {
    requests = requests.filter((req) => req.priority === priority);
  }

  if (requiredByDate) {
    const targetPrefix = requiredByDate.slice(0, 10);
    requests = requests.filter((req) =>
      String(req.requiredByDate).startsWith(targetPrefix)
    );
  }

  if (sortBy === 'oldest') {
    requests.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  } else if (sortBy === 'priority') {
    requests.sort((a, b) => {
      const diff = (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
      if (diff !== 0) return diff;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  } else {
    requests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  const total = requests.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const paginated = requests.slice(offset, offset + limit).map(formatRequestView);

  return {
    requests: paginated,
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
};

/**
 * Returns details for a single request owned by the authenticated Shelter.
 */
export const getShelterRequestById = async (shelterId, requestId) => {
  const request = await getOwnedRequestOrThrow(shelterId, requestId);
  return formatRequestView(request);
};

/**
 * Edits an eligible request owned by the authenticated Shelter.
 */
export const updateShelterRequest = async (shelterId, requestId, updates) => {
  const request = await getOwnedRequestOrThrow(shelterId, requestId);

  if (!EDITABLE_STATUSES.has(request.status)) {
    throw new ApiError(
      409,
      `Cannot edit request with status ${request.status}`
    );
  }

  if (updates.quantityRequired !== undefined) {
    const minimumAllowed = request.receivedQuantity + request.committedQuantity;
    if (updates.quantityRequired < minimumAllowed) {
      throw new ApiError(
        409,
        `quantityRequired cannot be less than already received and committed quantity (${minimumAllowed})`
      );
    }
  }

  const nextStatus =
    updates.quantityRequired !== undefined &&
    request.status === SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED &&
    request.receivedQuantity >= updates.quantityRequired
      ? SHELTER_REQUEST_STATUSES.FULFILLED
      : request.status;

  const updatedTimeline = [
    ...request.timeline,
    createTimelineEntry({
      action: 'UPDATED',
      previousStatus: request.status,
      newStatus: nextStatus,
      actorId: shelterId,
      note: 'Shelter updated request details',
    }),
  ];

  const updated = await updateShelterRequestRecord(requestId, {
    ...updates,
    status: nextStatus,
    timeline: updatedTimeline,
  });

  return formatRequestView(updated);
};

/**
 * Publishes a DRAFT request so it enters OPEN status.
 */
export const publishShelterRequest = async (shelterId, requestId) => {
  const request = await getOwnedRequestOrThrow(shelterId, requestId);

  if (request.status !== SHELTER_REQUEST_STATUSES.DRAFT) {
    throw new ApiError(
      409,
      `Only DRAFT requests can be published (current status: ${request.status})`
    );
  }

  const updated = await updateShelterRequestRecord(requestId, {
    status: SHELTER_REQUEST_STATUSES.OPEN,
    timeline: [
      ...request.timeline,
      createTimelineEntry({
        action: 'PUBLISHED',
        previousStatus: request.status,
        newStatus: SHELTER_REQUEST_STATUSES.OPEN,
        actorId: shelterId,
      }),
    ],
  });

  return formatRequestView(updated);
};

/**
 * Cancels an eligible request without silently releasing active committed allocations.
 */
export const cancelShelterRequest = async (shelterId, requestId, { reason } = {}) => {
  const request = await getOwnedRequestOrThrow(shelterId, requestId);

  if (
    request.status === SHELTER_REQUEST_STATUSES.CANCELLED ||
    request.status === SHELTER_REQUEST_STATUSES.FULFILLED
  ) {
    throw new ApiError(
      409,
      `Cannot cancel request with status ${request.status}`
    );
  }

  if (request.committedQuantity > 0) {
    throw new ApiError(
      409,
      'Cannot cancel request while committed donation allocations are still active'
    );
  }

  const updated = await updateShelterRequestRecord(requestId, {
    status: SHELTER_REQUEST_STATUSES.CANCELLED,
    timeline: [
      ...request.timeline,
      createTimelineEntry({
        action: 'CANCELLED',
        previousStatus: request.status,
        newStatus: SHELTER_REQUEST_STATUSES.CANCELLED,
        actorId: shelterId,
        note: reason ?? null,
      }),
    ],
  });

  return formatRequestView(updated);
};

/**
 * Closes a request when the Shelter no longer needs the remaining quantity.
 */
export const closeShelterRequest = async (shelterId, requestId, { reason } = {}) => {
  const request = await getOwnedRequestOrThrow(shelterId, requestId);

  if (
    request.status !== SHELTER_REQUEST_STATUSES.OPEN &&
    request.status !== SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED
  ) {
    throw new ApiError(
      409,
      `Only OPEN or PARTIALLY_FULFILLED requests can be closed (current status: ${request.status})`
    );
  }

  if (request.committedQuantity > 0) {
    throw new ApiError(
      409,
      'Cannot close request while committed donation allocations are still active'
    );
  }

  const finalStatus =
    request.receivedQuantity > 0
      ? SHELTER_REQUEST_STATUSES.FULFILLED
      : SHELTER_REQUEST_STATUSES.CANCELLED;

  const updated = await updateShelterRequestRecord(requestId, {
    status: finalStatus,
    closedEarly: true,
    timeline: [
      ...request.timeline,
      createTimelineEntry({
        action: 'CLOSED',
        previousStatus: request.status,
        newStatus: finalStatus,
        actorId: shelterId,
        note: reason ?? 'Shelter closed remaining request quantity',
      }),
    ],
  });

  return formatRequestView(updated);
};

const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  const toRadians = (deg) => (deg * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
};

const formatDiscoverableDonation = (donation, donorName, reservedQty, originCoords = null) => {
  const availableQuantity = Math.max(0, donation.quantity - reservedQty);
  let availabilityStatus = 'AVAILABLE';
  if (availableQuantity === 0) {
    availabilityStatus = 'FULLY_CLAIMED';
  } else if (reservedQty > 0) {
    availabilityStatus = 'PARTIALLY_CLAIMED';
  }

  const cp = donation.collectionPoint;
  const distanceKm =
    originCoords && cp?.latitude != null && cp?.longitude != null
      ? calculateDistanceKm(
          originCoords.latitude,
          originCoords.longitude,
          cp.latitude,
          cp.longitude
        )
      : null;

  return {
    donationId: donation.donationId,
    donorName,
    item: {
      title: donation.title,
      category: donation.category,
      unit: donation.unit,
    },
    originalQuantity: donation.quantity,
    reservedQuantity: reservedQty,
    availableQuantity,
    pickupLocation: cp ? { ...cp } : null,
    ...(distanceKm !== null ? { distanceKm } : {}),
    notes: donation.description || '',
    datePosted: donation.createdAt,
    donationStatus: donation.status,
    availabilityStatus,
  };
};

/**
 * STAGE 2: Discovers eligible donor donations using the existing donation repository.
 */
export const discoverDonations = async ({
  search,
  category,
  pickupLocation,
  minAvailableQuantity,
  status,
  latitude,
  longitude,
  maxDistanceKm,
} = {}) => {
  const [donations, reservedMap] = await Promise.all([
    findAllDonations(),
    getReservedQuantitiesMap(),
  ]);

  const originCoords =
    latitude !== undefined && longitude !== undefined ? { latitude, longitude } : null;

  const eligible = [];
  for (const donation of donations) {
    if (donation.isMatched) continue;
    if (
      donation.status !== DONATION_STATUSES.PENDING &&
      donation.status !== DONATION_STATUSES.RECEIVED
    ) {
      continue;
    }
    if (status && donation.status !== status) continue;
    if (category && donation.category !== category) continue;

    const reservedQty = reservedMap.get(donation.donationId) || 0;
    const availableQty = Math.max(0, donation.quantity - reservedQty);
    if (availableQty <= 0) continue;
    if (minAvailableQuantity !== undefined && availableQty < minAvailableQuantity) continue;

    if (pickupLocation) {
      const locNeedle = pickupLocation.toLowerCase();
      const cp = donation.collectionPoint || {};
      const matchesLoc =
        (cp.id || '').toLowerCase().includes(locNeedle) ||
        (cp.name || '').toLowerCase().includes(locNeedle) ||
        (cp.address || '').toLowerCase().includes(locNeedle);
      if (!matchesLoc) continue;
    }

    const donor = await findUserById(donation.donorId);
    const donorName = donor ? donor.fullName : 'Anonymous Donor';

    if (search) {
      const needle = search.toLowerCase();
      const matchesSearch =
        donation.title.toLowerCase().includes(needle) ||
        donation.category.toLowerCase().includes(needle) ||
        donorName.toLowerCase().includes(needle);
      if (!matchesSearch) continue;
    }

    const formatted = formatDiscoverableDonation(
      donation,
      donorName,
      reservedQty,
      originCoords
    );

    if (
      originCoords &&
      maxDistanceKm !== undefined &&
      (formatted.distanceKm === undefined || formatted.distanceKm > maxDistanceKm)
    ) {
      continue;
    }

    eligible.push(formatted);
  }

  eligible.sort((a, b) => {
    if (originCoords && a.distanceKm !== undefined && b.distanceKm !== undefined) {
      return a.distanceKm - b.distanceKm;
    }
    return new Date(b.datePosted) - new Date(a.datePosted);
  });

  return {
    donations: eligible,
    total: eligible.length,
  };
};

/**
 * STAGE 2: Returns discoverable details for a single donor donation.
 */
export const getDiscoverableDonationById = async (donationId) => {
  const donation = await findDonationById(donationId);
  if (!donation) {
    throw new ApiError(404, 'Donation not found');
  }

  const [reservedQty, donor] = await Promise.all([
    getReservedQuantityByDonationId(donationId),
    findUserById(donation.donorId),
  ]);

  return formatDiscoverableDonation(
    donation,
    donor ? donor.fullName : 'Anonymous Donor',
    reservedQty
  );
};

/**
 * STAGE 2: Atomically claims a specific quantity of an available donor donation
 * for one of the Shelter's own open requests. Does NOT auto-assign a volunteer.
 */
export const claimDonationStock = async (
  shelterId,
  donationId,
  { requestId, quantity, idempotencyKey }
) => {
  const donation = await findDonationById(donationId);
  if (!donation) {
    throw new ApiError(404, 'Donation not found');
  }

  if (
    donation.isMatched ||
    (donation.status !== DONATION_STATUSES.PENDING &&
      donation.status !== DONATION_STATUSES.RECEIVED)
  ) {
    throw new ApiError(409, 'Donation is no longer available for claiming');
  }

  const request = await getOwnedRequestOrThrow(shelterId, requestId);
  if (
    request.status !== SHELTER_REQUEST_STATUSES.OPEN &&
    request.status !== SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED
  ) {
    throw new ApiError(
      409,
      `Claims can only be linked to OPEN or PARTIALLY_FULFILLED requests (current status: ${request.status})`
    );
  }

  if (request.itemCategory !== donation.category) {
    throw new ApiError(
      400,
      `Item category mismatch: request requires ${request.itemCategory}, donation offers ${donation.category}`
    );
  }

  const result = await reserveDonationStockAtomically({
    shelterId,
    requestId,
    donationId,
    originalDonationQuantity: donation.quantity,
    quantity,
    unit: donation.unit,
    itemCategory: donation.category,
    itemName: donation.title,
    pickupLocation: donation.collectionPoint,
    receivingLocation: request.receivingLocation,
    idempotencyKey: idempotencyKey ?? null,
    requestTimelineEntry: {
      action: 'CLAIM_CONFIRMED',
      previousStatus: request.status,
      newStatus: request.status,
      actorId: shelterId,
      note: `Reserved ${quantity} ${donation.unit} from donation ${donationId}`,
    },
  });

  if (result.errorCode === 'DUPLICATE_CLAIM') {
    throw new ApiError(409, 'Duplicate claim submission detected for this idempotencyKey');
  }
  if (result.errorCode === 'INSUFFICIENT_STOCK') {
    throw new ApiError(
      409,
      `Insufficient available stock. Requested ${quantity}, available ${result.availableStock}`
    );
  }
  if (result.errorCode === 'EXCEEDS_REQUEST_NEED') {
    throw new ApiError(
      409,
      `Claim exceeds remaining uncommitted request quantity (${result.requestRemainingToCommit})`
    );
  }

  await emitShelterNotification({
    shelterId,
    category: 'CLAIM_CONFIRMED',
    message: `Claim confirmed for ${quantity} ${donation.unit} of ${donation.title}.`,
    relatedRequestId: requestId,
    relatedDonationId: donationId,
    relatedDeliveryId: result.deliveryTask.deliveryId,
  });

  if (donation.donorId) {
    await createDonorNotification({
      donorId: donation.donorId,
      category: 'MATCH',
      title: 'Donation claimed by a shelter',
      message: `A shelter claimed ${quantity} ${donation.unit} of your ${donation.title}.`,
      relatedDonationId: donationId,
      relatedMatchId: result.claim?.claimId ?? null,
      eventKey: `SHELTER_CLAIM:${result.claim?.claimId || `${donationId}:${requestId}`}`,
    });
  }

  return {
    claim: result.claim,
    deliveryTask: result.deliveryTask,
    request: formatRequestView(result.request),
    availableStockAfterClaim: result.availableStockAfterClaim,
  };
};

export const listShelterClaims = async (shelterId, { status } = {}) => {
  const claims = await findClaimsByShelterId(shelterId, { status });
  return { claims, total: claims.length };
};

export const getShelterClaimById = async (shelterId, claimId) => {
  const claim = await findClaimById(claimId);
  if (!claim) {
    throw new ApiError(404, 'Claim not found');
  }
  if (claim.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: you do not own this claim');
  }
  return claim;
};

export const cancelShelterClaim = async (shelterId, claimId, { reason } = {}) => {
  const claim = await getShelterClaimById(shelterId, claimId);

  const result = await cancelClaimAtomically({
    claimId,
    actorId: shelterId,
    reason: reason ?? null,
  });

  if (result.errorCode === 'CLAIM_NOT_CANCELLABLE') {
    throw new ApiError(409, `Cannot cancel claim with status ${result.status}`);
  }
  if (result.errorCode === 'DELIVERY_ALREADY_STARTED') {
    throw new ApiError(
      409,
      `Cannot cancel claim after volunteer accepted delivery (status: ${result.deliveryStatus})`
    );
  }

  const donation = await findDonationById(claim.donationId);
  if (donation?.donorId) {
    await createDonorNotification({
      donorId: donation.donorId,
      category: 'MATCH',
      title: 'Shelter claim cancelled',
      message: `A shelter cancelled its claim of ${claim.claimedQuantity} ${donation.unit} on your ${donation.title}.`,
      relatedDonationId: donation.donationId,
      relatedMatchId: claim.claimId,
      eventKey: `SHELTER_CLAIM_CANCELLED:${claim.claimId}`,
    });
  }

  return result;
};

const VALID_DELIVERY_TRANSITIONS = Object.freeze({
  [DELIVERY_TASK_STATUSES.ACCEPTED]: [DELIVERY_TASK_STATUSES.TRAVELLING_TO_PICKUP],
  [DELIVERY_TASK_STATUSES.TRAVELLING_TO_PICKUP]: [DELIVERY_TASK_STATUSES.PICKUP_CONFIRMED],
  [DELIVERY_TASK_STATUSES.PICKUP_CONFIRMED]: [DELIVERY_TASK_STATUSES.IN_TRANSIT],
  [DELIVERY_TASK_STATUSES.IN_TRANSIT]: [DELIVERY_TASK_STATUSES.DELIVERED],
});

const HALFWAY_CUTOFF_MESSAGE = 'Rerouting is unavailable — halfway point passed.';

const getDeliveryOrThrow = async (deliveryId) => {
  const delivery = await findDeliveryTaskById(deliveryId);
  if (!delivery) {
    throw new ApiError(404, 'Delivery task not found');
  }
  return delivery;
};

const ensureAssignedVolunteer = (delivery, volunteerId) => {
  if (!delivery.volunteerId || delivery.volunteerId !== volunteerId) {
    throw new ApiError(
      403,
      'Access denied: only the volunteer assigned to this delivery can perform this action'
    );
  }
};

export const listShelterDeliveries = async (shelterId) => {
  const deliveries = await findDeliveryTasksByShelterId(shelterId);
  return { deliveries, total: deliveries.length };
};

export const getShelterDeliveryById = async (shelterId, deliveryId) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const isTargetOfRemap = (delivery.remappingRequests || []).some((remap) =>
    remap.allocations.some((a) => a.targetShelterId === shelterId)
  );
  if (delivery.shelterId !== shelterId && !isTargetOfRemap) {
    throw new ApiError(403, 'Access denied: you do not have access to this delivery');
  }
  return delivery;
};

export const acceptDeliveryTask = async (volunteer, deliveryId) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  if (delivery.status !== DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER) {
    throw new ApiError(
      409,
      `Delivery task is not available for acceptance (current status: ${delivery.status})`
    );
  }

  const route = await planRoadRoute(delivery.pickupLocation, delivery.receivingLocation, 1);
  const now = new Date().toISOString();

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    volunteerId: volunteer.userId,
    volunteerName: volunteer.fullName,
    status: DELIVERY_TASK_STATUSES.ACCEPTED,
    route,
    originalRoute: { ...route },
    routeProgressPercent: 0,
    timeline: [
      ...delivery.timeline,
      {
        status: DELIVERY_TASK_STATUSES.ACCEPTED,
        actorId: volunteer.userId,
        note: `Volunteer ${volunteer.fullName} accepted the delivery task`,
        timestamp: now,
      },
    ],
  });

  await emitShelterNotification({
    shelterId: updated.shelterId,
    category: 'VOLUNTEER_ACCEPTED',
    message: `Volunteer ${volunteer.fullName} accepted delivery for ${updated.itemName}.`,
    relatedRequestId: updated.requestId,
    relatedDonationId: updated.donationId,
    relatedDeliveryId: updated.deliveryId,
  });

  return updated;
};

export const updateDeliveryTaskStatus = async (
  volunteerId,
  deliveryId,
  { status, note }
) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  ensureAssignedVolunteer(delivery, volunteerId);

  const allowedNext = VALID_DELIVERY_TRANSITIONS[delivery.status] || [];
  if (!allowedNext.includes(status)) {
    throw new ApiError(
      409,
      `Invalid delivery transition from ${delivery.status} to ${status}`
    );
  }

  const now = new Date().toISOString();
  return updateDeliveryTaskRecord(deliveryId, {
    status,
    ...(status === DELIVERY_TASK_STATUSES.DELIVERED ? { deliveredAt: now } : {}),
    timeline: [
      ...delivery.timeline,
      {
        status,
        actorId: volunteerId,
        note: note ?? null,
        timestamp: now,
      },
    ],
  });
};

export const submitDeliveryLiveLocation = async (
  volunteerId,
  deliveryId,
  { latitude, longitude, routeProgressPercent }
) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  ensureAssignedVolunteer(delivery, volunteerId);

  const now = new Date().toISOString();
  const baseRoute = delivery.originalRoute || delivery.route;
  const computedProgress =
    routeProgressPercent !== undefined
      ? routeProgressPercent
      : calculateRouteProgressPercent(baseRoute, { latitude, longitude });

  // Never lose or reset original route progress
  const nextProgress =
    computedProgress !== null
      ? Math.max(delivery.routeProgressPercent || 0, computedProgress)
      : delivery.routeProgressPercent || 0;

  const liveLocation = {
    latitude,
    longitude,
    updatedAt: now,
    volunteerId,
  };

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    liveLocation,
    lastLocationUpdatedAt: now,
    routeProgressPercent: nextProgress,
  });

  broadcastDeliveryLocation({
    deliveryId,
    shelterId: updated.shelterId,
    location: liveLocation,
  });

  return updated;
};

export const initiateDeliveryRemapping = async (
  volunteerId,
  deliveryId,
  { reason, allocations }
) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  ensureAssignedVolunteer(delivery, volunteerId);

  if (delivery.status !== DELIVERY_TASK_STATUSES.IN_TRANSIT) {
    throw new ApiError(
      409,
      `Remapping can only be initiated while delivery is IN_TRANSIT (current status: ${delivery.status})`
    );
  }

  // Strict 50% cutoff along original planned road route
  if ((delivery.routeProgressPercent || 0) >= 50) {
    throw new ApiError(409, HALFWAY_CUTOFF_MESSAGE);
  }

  const totalAllocated = allocations.reduce((sum, a) => sum + a.quantity, 0);
  const undeliveredQty = delivery.quantity - (delivery.deliveredQuantity || 0);
  if (totalAllocated > undeliveredQty) {
    throw new ApiError(
      409,
      `Total remapped quantity (${totalAllocated}) exceeds undelivered quantity (${undeliveredQty})`
    );
  }

  const validatedAllocations = [];
  for (const alloc of allocations) {
    const targetShelter = await findUserById(alloc.targetShelterId);
    if (
      !targetShelter ||
      targetShelter.role !== 'SHELTER' ||
      targetShelter.accountStatus === 'DEACTIVATED' ||
      targetShelter.approvalStatus !== 'APPROVED'
    ) {
      throw new ApiError(
        400,
        `Destination shelter ${alloc.targetShelterId} is not an active, approved shelter`
      );
    }

    const targetRequest = await findShelterRequestById(alloc.targetRequestId);
    if (!targetRequest || targetRequest.shelterId !== alloc.targetShelterId) {
      throw new ApiError(
        404,
        `Open request ${alloc.targetRequestId} not found for shelter ${alloc.targetShelterId}`
      );
    }
    if (
      targetRequest.status !== SHELTER_REQUEST_STATUSES.OPEN &&
      targetRequest.status !== SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED
    ) {
      throw new ApiError(
        409,
        `Destination request ${alloc.targetRequestId} is not open for remapping`
      );
    }
    if (targetRequest.itemCategory !== delivery.itemCategory) {
      throw new ApiError(
        400,
        `Item category mismatch for destination request ${alloc.targetRequestId}`
      );
    }
    const targetRemaining =
      targetRequest.quantityRequired -
      targetRequest.receivedQuantity -
      targetRequest.committedQuantity;
    if (alloc.quantity > targetRemaining) {
      throw new ApiError(
        409,
        `Allocation (${alloc.quantity}) exceeds remaining capacity (${targetRemaining}) for request ${alloc.targetRequestId}`
      );
    }

    validatedAllocations.push({
      targetShelterId: alloc.targetShelterId,
      targetShelterName: targetShelter.fullName,
      targetRequestId: alloc.targetRequestId,
      receivingLocation: { ...targetRequest.receivingLocation },
      quantity: alloc.quantity,
      status: 'PENDING_CONFIRMATION',
      respondedAt: null,
      responseReason: null,
    });
  }

  const now = new Date().toISOString();
  const remapRequest = {
    remapId: randomUUID(),
    initiatedBy: volunteerId,
    reason,
    originalRouteVersion: (delivery.originalRoute || delivery.route)?.version || 1,
    originalRouteProgressPercent: delivery.routeProgressPercent || 0,
    totalRemappedQuantity: totalAllocated,
    status: 'PENDING_CONFIRMATION',
    allocations: validatedAllocations,
    createdAt: now,
    updatedAt: now,
  };

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    remappingRequests: [...(delivery.remappingRequests || []), remapRequest],
    timeline: [
      ...delivery.timeline,
      {
        status: 'REMAPPING_INITIATED',
        actorId: volunteerId,
        note: `Remapping requested for ${totalAllocated} ${delivery.unit}: ${reason}`,
        timestamp: now,
      },
    ],
  });

  return { remapRequest, delivery: updated };
};

export const respondToDeliveryRemapping = async (
  shelterId,
  deliveryId,
  remapId,
  { decision, reason }
) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const remaps = delivery.remappingRequests || [];
  const remapIndex = remaps.findIndex((r) => r.remapId === remapId);
  if (remapIndex === -1) {
    throw new ApiError(404, 'Remapping request not found');
  }

  const remap = remaps[remapIndex];
  if (remap.status !== 'PENDING_CONFIRMATION') {
    throw new ApiError(
      409,
      `Remapping request is already ${remap.status}`
    );
  }

  const allocIndex = remap.allocations.findIndex(
    (a) => a.targetShelterId === shelterId
  );
  if (allocIndex === -1) {
    throw new ApiError(
      403,
      'Access denied: you are not a designated destination shelter for this remapping'
    );
  }

  if (remap.allocations[allocIndex].status !== 'PENDING_CONFIRMATION') {
    throw new ApiError(409, 'You have already responded to this remapping request');
  }

  const now = new Date().toISOString();
  const updatedAllocations = remap.allocations.map((a, idx) =>
    idx === allocIndex
      ? {
          ...a,
          status: decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED',
          respondedAt: now,
          responseReason: reason ?? null,
        }
      : a
  );

  let nextRemapStatus = 'PENDING_CONFIRMATION';
  const nextTimeline = [...delivery.timeline];
  let deliveryUpdates = {};

  if (decision === 'REJECT') {
    nextRemapStatus = 'REJECTED';
    nextTimeline.push({
      status: 'REMAPPING_REJECTED',
      actorId: shelterId,
      note: reason || 'Destination shelter rejected remapping request',
      timestamp: now,
    });
  } else if (updatedAllocations.every((a) => a.status === 'CONFIRMED')) {
    // Re-enforce strict 50% cutoff before finalizing destination switch
    if ((delivery.routeProgressPercent || 0) >= 50) {
      throw new ApiError(409, HALFWAY_CUTOFF_MESSAGE);
    }

    nextRemapStatus = 'CONFIRMED';

    // Atomically transfer committed quantity from original request to destination requests
    const originalRequest = await findShelterRequestById(delivery.requestId);
    if (originalRequest) {
      await updateShelterRequestRecord(originalRequest.requestId, {
        committedQuantity: Math.max(
          0,
          originalRequest.committedQuantity - remap.totalRemappedQuantity
        ),
        timeline: [
          ...originalRequest.timeline,
          {
            action: 'REMAPPED_OUT',
            previousStatus: originalRequest.status,
            newStatus: originalRequest.status,
            actorId: shelterId,
            note: `Remapped ${remap.totalRemappedQuantity} ${delivery.unit} to destination shelter(s)`,
            timestamp: now,
          },
        ],
      });
    }

    for (const alloc of updatedAllocations) {
      const targetReq = await findShelterRequestById(alloc.targetRequestId);
      if (targetReq) {
        await updateShelterRequestRecord(targetReq.requestId, {
          committedQuantity: targetReq.committedQuantity + alloc.quantity,
          timeline: [
            ...targetReq.timeline,
            {
              action: 'REMAPPED_IN',
              previousStatus: targetReq.status,
              newStatus: targetReq.status,
              actorId: shelterId,
              note: `Received remapped allocation of ${alloc.quantity} ${delivery.unit}`,
              timestamp: now,
            },
          ],
        });
      }
    }

    const primaryDest = updatedAllocations[0];
    const nextRouteVersion = ((delivery.route && delivery.route.version) || 1) + 1;
    const newRoute = await planRoadRoute(
      delivery.liveLocation || delivery.pickupLocation,
      primaryDest.receivingLocation,
      nextRouteVersion
    );

    deliveryUpdates = {
      route: newRoute,
      // Preserve originalRoute and originalRouteProgressPercent
      remappedAllocations: updatedAllocations,
      ...(remap.totalRemappedQuantity === delivery.quantity && updatedAllocations.length === 1
        ? {
            shelterId: primaryDest.targetShelterId,
            requestId: primaryDest.targetRequestId,
            receivingLocation: primaryDest.receivingLocation,
          }
        : {}),
    };

    nextTimeline.push({
      status: 'REMAPPING_CONFIRMED',
      actorId: shelterId,
      note: `Remapping confirmed for ${remap.totalRemappedQuantity} ${delivery.unit}`,
      timestamp: now,
    });
  } else {
    nextTimeline.push({
      status: 'REMAPPING_PARTIAL_CONFIRMATION',
      actorId: shelterId,
      note: 'One destination shelter confirmed; awaiting remaining confirmations',
      timestamp: now,
    });
  }

  const updatedRemap = {
    ...remap,
    status: nextRemapStatus,
    allocations: updatedAllocations,
    updatedAt: now,
  };
  const updatedRemaps = remaps.map((r, idx) => (idx === remapIndex ? updatedRemap : r));

  const updatedDelivery = await updateDeliveryTaskRecord(deliveryId, {
    ...deliveryUpdates,
    remappingRequests: updatedRemaps,
    timeline: nextTimeline,
  });

  return { remapRequest: updatedRemap, delivery: updatedDelivery };
};

export const initiateDeliveryReturn = async (
  volunteerId,
  deliveryId,
  { reason, returnQuantity }
) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  ensureAssignedVolunteer(delivery, volunteerId);

  if (
    delivery.status !== DELIVERY_TASK_STATUSES.PICKUP_CONFIRMED &&
    delivery.status !== DELIVERY_TASK_STATUSES.IN_TRANSIT
  ) {
    throw new ApiError(
      409,
      `Return can only be initiated when delivery is PICKUP_CONFIRMED or IN_TRANSIT (current status: ${delivery.status})`
    );
  }

  const undeliveredQty = delivery.quantity - (delivery.deliveredQuantity || 0);
  if (returnQuantity > undeliveredQty) {
    throw new ApiError(
      409,
      `Return quantity (${returnQuantity}) exceeds undelivered quantity (${undeliveredQty})`
    );
  }

  const now = new Date().toISOString();
  const returnRequest = {
    initiatedBy: volunteerId,
    reason,
    returnQuantity,
    status: 'RETURN_INITIATED',
    initiatedAt: now,
    confirmedAt: null,
    confirmedBy: null,
  };

  return updateDeliveryTaskRecord(deliveryId, {
    status: DELIVERY_TASK_STATUSES.RETURN_INITIATED,
    returnRequest,
    timeline: [
      ...delivery.timeline,
      {
        status: DELIVERY_TASK_STATUSES.RETURN_INITIATED,
        actorId: volunteerId,
        note: `Return initiated for ${returnQuantity} ${delivery.unit}: ${reason}`,
        timestamp: now,
      },
    ],
  });
};

export const confirmDeliveryReturn = async (adminId, deliveryId) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  if (delivery.status !== DELIVERY_TASK_STATUSES.RETURN_INITIATED) {
    throw new ApiError(
      409,
      `Only RETURN_INITIATED deliveries can be confirmed as returned (current status: ${delivery.status})`
    );
  }

  const now = new Date().toISOString();
  const returnQty = delivery.returnRequest?.returnQuantity || delivery.quantity;

  // Release reserved stock only AFTER return is confirmed (never counted as delivery)
  await updateClaimRecord(delivery.claimId, { status: CLAIM_STATUSES.CANCELLED });

  const request = await findShelterRequestById(delivery.requestId);
  if (request) {
    await updateShelterRequestRecord(request.requestId, {
      committedQuantity: Math.max(0, request.committedQuantity - returnQty),
      timeline: [
        ...request.timeline,
        {
          action: 'DELIVERY_RETURNED',
          previousStatus: request.status,
          newStatus: request.status,
          actorId: adminId,
          note: `Returned ${returnQty} ${delivery.unit} to original collection point; stock released`,
          timestamp: now,
        },
      ],
    });
  }

  return updateDeliveryTaskRecord(deliveryId, {
    status: DELIVERY_TASK_STATUSES.RETURNED,
    returnRequest: {
      ...delivery.returnRequest,
      status: 'RETURNED',
      confirmedAt: now,
      confirmedBy: adminId,
    },
    timeline: [
      ...delivery.timeline,
      {
        status: DELIVERY_TASK_STATUSES.RETURNED,
        actorId: adminId,
        note: `Collection point confirmed return of ${returnQty} ${delivery.unit}`,
        timestamp: now,
      },
    ],
  });
};

export const confirmShelterDeliveryReceipt = async (
  shelterId,
  deliveryId,
  { deliveredQuantity, note } = {}
) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  if (delivery.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: only the destination shelter can confirm receipt');
  }

  if (delivery.status !== DELIVERY_TASK_STATUSES.DELIVERED) {
    throw new ApiError(
      409,
      `Receipt can only be confirmed when delivery is DELIVERED (current status: ${delivery.status})`
    );
  }

  const qtyToConfirm =
    deliveredQuantity !== undefined ? deliveredQuantity : delivery.quantity;
  const undeliveredQty = delivery.quantity - (delivery.deliveredQuantity || 0);
  if (qtyToConfirm > undeliveredQty) {
    throw new ApiError(
      409,
      `Confirmed quantity (${qtyToConfirm}) exceeds undelivered quantity (${undeliveredQty})`
    );
  }

  const now = new Date().toISOString();
  await updateClaimRecord(delivery.claimId, { status: CLAIM_STATUSES.COMPLETED });

  const request = await findShelterRequestById(delivery.requestId);
  let updatedRequest = request;
  if (request) {
    const newReceived = request.receivedQuantity + qtyToConfirm;
    const newCommitted = Math.max(0, request.committedQuantity - qtyToConfirm);
    const nextStatus =
      newReceived >= request.quantityRequired
        ? SHELTER_REQUEST_STATUSES.FULFILLED
        : SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED;

    updatedRequest = await updateShelterRequestRecord(request.requestId, {
      receivedQuantity: newReceived,
      committedQuantity: newCommitted,
      status: nextStatus,
      timeline: [
        ...request.timeline,
        {
          action: 'DELIVERY_RECEIVED',
          previousStatus: request.status,
          newStatus: nextStatus,
          actorId: shelterId,
          note: note || `Confirmed receipt of ${qtyToConfirm} ${delivery.unit}`,
          timestamp: now,
        },
      ],
    });
  }

  const updatedDelivery = await updateDeliveryTaskRecord(deliveryId, {
    status: DELIVERY_TASK_STATUSES.RECEIPT_CONFIRMED,
    deliveredQuantity: (delivery.deliveredQuantity || 0) + qtyToConfirm,
    receiptConfirmedAt: now,
    timeline: [
      ...delivery.timeline,
      {
        status: DELIVERY_TASK_STATUSES.RECEIPT_CONFIRMED,
        actorId: shelterId,
        note: note || `Shelter confirmed receipt of ${qtyToConfirm} ${delivery.unit}`,
        timestamp: now,
      },
    ],
  });

  await emitShelterNotification({
    shelterId,
    category:
      updatedRequest?.status === SHELTER_REQUEST_STATUSES.FULFILLED
        ? 'REQUEST_FULFILLED'
        : 'REQUEST_PARTIALLY_FULFILLED',
    message: `Receipt confirmed for ${qtyToConfirm} ${delivery.unit} of ${delivery.itemName}.`,
    relatedRequestId: delivery.requestId,
    relatedDonationId: delivery.donationId,
    relatedDeliveryId: delivery.deliveryId,
  });

  return {
    delivery: updatedDelivery,
    request: updatedRequest ? formatRequestView(updatedRequest) : null,
  };
};

/**
 * Dynamically calculates Shelter Dashboard basic metrics from actual repository records.
 */
export const getShelterDashboard = async (shelterId) => {
  const [requests, allDonations, reservedMap] = await Promise.all([
    findShelterRequestsByShelterId(shelterId),
    findAllDonations(),
    getReservedQuantitiesMap(),
  ]);

  const openRequests = requests.filter(
    (req) =>
      req.status === SHELTER_REQUEST_STATUSES.OPEN ||
      req.status === SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED
  );

  const totalItemsReceived = requests.reduce(
    (sum, req) => sum + (req.receivedQuantity || 0),
    0
  );

  const availableDonations = allDonations.filter((d) => {
    if (d.isMatched) return false;
    if (
      d.status !== DONATION_STATUSES.PENDING &&
      d.status !== DONATION_STATUSES.RECEIVED
    ) {
      return false;
    }
    const reserved = reservedMap.get(d.donationId) || 0;
    return d.quantity - reserved > 0;
  });

  const shelterDonations = allDonations.filter(
    (d) => d.matchedShelterId === shelterId
  );

  const activeDeliveriesList = shelterDonations.filter(
    (d) =>
      d.status === DONATION_STATUSES.MATCHED ||
      d.status === DONATION_STATUSES.IN_TRANSIT
  );

  const recentActivity = requests
    .flatMap((req) =>
      req.timeline.map((entry) => ({
        requestId: req.requestId,
        itemName: req.itemName,
        ...entry,
      }))
    )
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 10);

  return {
    metrics: {
      totalOpenRequests: openRequests.length,
      availableDonationPosts: availableDonations.length,
      activeDeliveries: activeDeliveriesList.length,
      totalItemsReceived,
    },
    deliveryProgress: {
      matched: shelterDonations.filter((d) => d.status === DONATION_STATUSES.MATCHED).length,
      inTransit: shelterDonations.filter((d) => d.status === DONATION_STATUSES.IN_TRANSIT).length,
      completed: shelterDonations.filter((d) => d.status === DONATION_STATUSES.COMPLETED).length,
    },
    recentRequests: requests.slice(0, 5).map(formatRequestView),
    recentAvailableDonations: availableDonations.slice(0, 5).map((d) => ({
      donationId: d.donationId,
      title: d.title,
      category: d.category,
      quantity: d.quantity,
      unit: d.unit,
      status: d.status,
      collectionPoint: d.collectionPoint,
      createdAt: d.createdAt,
    })),
    activeDeliverySummary: activeDeliveriesList.slice(0, 5).map((d) => ({
      donationId: d.donationId,
      title: d.title,
      category: d.category,
      quantity: d.quantity,
      unit: d.unit,
      status: d.status,
      volunteerName: d.volunteerName,
      pickupWindow: d.pickupWindow,
    })),
    recentActivity,
  };
};

const MODIFICATION_BLOCKED_STATUSES = new Set(['CANCELLED', 'DELIVERED', 'COMPLETED']);
const HALFWAY_MODIFICATION_CLOSED_MESSAGE =
  'Modification window closed: volunteer has reached or passed the 50% halfway point.';

const assertDeliveryModifiableByShelter = (delivery, shelterId) => {
  if (!delivery) {
    throw new ApiError(404, 'Delivery not found');
  }
  if (delivery.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: delivery belongs to another shelter');
  }
  if (MODIFICATION_BLOCKED_STATUSES.has(delivery.status)) {
    throw new ApiError(409, `Cannot modify delivery with status ${delivery.status}`);
  }
  if (delivery.halfwayReached === true || (delivery.routeProgressPercent ?? 0) >= 50) {
    throw new ApiError(409, HALFWAY_MODIFICATION_CLOSED_MESSAGE);
  }
};

/**
 * Cancels an active delivery order before the volunteer reaches the 50% halfway point.
 */
export const cancelShelterDelivery = async (shelterId, deliveryId, { reason } = {}) => {
  const delivery = await findDeliveryTaskById(deliveryId);
  assertDeliveryModifiableByShelter(delivery, shelterId);

  const now = new Date().toISOString();

  // When no volunteer has accepted yet and a claim exists, use the atomic claim cancellation transaction
  if (!delivery.volunteerId && delivery.claimId) {
    const atomicRes = await cancelClaimAtomically({
      claimId: delivery.claimId,
      actorId: shelterId,
      reason: reason ?? null,
    });
    if (atomicRes?.errorCode === 'CLAIM_NOT_CANCELLABLE' || atomicRes?.errorCode === 'DELIVERY_ALREADY_STARTED') {
      throw new ApiError(409, 'Delivery can no longer be cancelled');
    }
    const updatedDelivery = (await findDeliveryTaskById(deliveryId)) || {
      ...delivery,
      status: 'CANCELLED',
      cancelledAt: now,
      cancelledBy: shelterId,
      cancellationReason: reason ?? null,
    };
    return {
      delivery: updatedDelivery,
      cancelled: true,
    };
  }

  const hasPickedUp = Boolean(delivery.pickedUpAt);
  const hasVolunteer = Boolean(delivery.volunteerId);
  const nextStatus = hasVolunteer ? 'REROUTE_PENDING' : 'CANCELLED';

  const updatedDelivery = await updateDeliveryTaskRecord(
    deliveryId,
    {
      status: nextStatus,
      cancelledAt: now,
      cancelledBy: shelterId,
      cancellationReason: reason ?? null,
      ...(hasVolunteer
        ? {
            shelterCancelled: true,
            shelterCancelledAfterPickup: hasPickedUp,
            requiresVolunteerResolution: true,
            volunteerAcknowledgedChange: false,
            affectedQuantity: delivery.collectedQuantity ?? delivery.quantity,
            ...(hasPickedUp ? { physicalCustodyStatus: 'HELD_BY_VOLUNTEER' } : {}),
          }
        : {}),
      timeline: [
        ...(delivery.timeline || []),
        {
          status: nextStatus,
          actorId: shelterId,
          note:
            reason ||
            (hasVolunteer
              ? 'Order cancelled by shelter; volunteer resolution required (reroute or return)'
              : 'Order cancelled by shelter before halfway'),
          timestamp: now,
        },
      ],
    },
    {
      expectedNotStatuses: ['CANCELLED', 'DELIVERED', 'COMPLETED'],
      requireBeforeHalfway: true,
    }
  );

  if (!updatedDelivery) {
    throw new ApiError(409, HALFWAY_MODIFICATION_CLOSED_MESSAGE);
  }

  // Release reserved stock immediately only when no volunteer is assigned;
  // when a volunteer is assigned, stock is resolved via Reroute or Return confirmation.
  if (!hasVolunteer && delivery.claimId) {
    await updateClaimRecord(delivery.claimId, {
      status: 'CANCELLED',
      cancelledAt: now,
      cancellationReason: reason ?? null,
    });
  }

  if (!hasVolunteer && delivery.donationId) {
    await releaseDonationReservation(delivery.donationId, delivery.quantity);
  }

  if (!hasVolunteer && delivery.requestId) {
    const req = await findShelterRequestById(delivery.requestId);
    if (req) {
      const nextCommitted = Math.max(0, (req.committedQuantity ?? 0) - delivery.quantity);
      const nextRemainingToCommit = Math.max(
        0,
        (req.quantityRequired ?? 0) - (req.receivedQuantity ?? 0) - nextCommitted
      );
      await updateShelterRequestRecord(req.requestId, {
        committedQuantity: nextCommitted,
        remainingToCommit: nextRemainingToCommit,
      });
    }
  }

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'ORDER_CANCELLED',
      message: reason
        ? `Delivery ${deliveryId} was cancelled by the shelter (${reason}).`
        : `Delivery ${deliveryId} was cancelled by the shelter.`,
      relatedDeliveryId: deliveryId,
      eventKey: `SHELTER_ORDER_CANCELLED:${deliveryId}`,
    });
  }

  return {
    delivery: updatedDelivery,
    cancelled: true,
  };
};

/**
 * Reduces the quantity of an active delivery order before the volunteer reaches the 50% halfway point.
 */
export const reduceShelterDeliveryQuantity = async (
  shelterId,
  deliveryId,
  { newQuantity, reason }
) => {
  const delivery = await findDeliveryTaskById(deliveryId);
  assertDeliveryModifiableByShelter(delivery, shelterId);

  if (newQuantity >= delivery.quantity) {
    throw new ApiError(
      400,
      `New quantity (${newQuantity}) must be less than current quantity (${delivery.quantity})`
    );
  }

  const now = new Date().toISOString();
  const previousQuantity = delivery.quantity;
  const delta = previousQuantity - newQuantity;
  const originalQuantity = delivery.originalQuantity ?? previousQuantity;
  const modificationHistory = [
    ...(Array.isArray(delivery.modificationHistory) ? delivery.modificationHistory : []),
    {
      type: 'QUANTITY_REDUCED',
      previousQuantity,
      newQuantity,
      reason: reason ?? null,
      actorId: shelterId,
      timestamp: now,
    },
  ];

  const updatedDelivery = await updateDeliveryTaskRecord(
    deliveryId,
    {
      quantity: newQuantity,
      originalQuantity,
      affectedQuantity: delta,
      requiresVolunteerResolution: Boolean(delivery.volunteerId),
      volunteerAcknowledgedChange: false,
      modificationHistory,
      timeline: [
        ...(delivery.timeline || []),
        {
          status: delivery.status,
          actorId: shelterId,
          note: `Quantity reduced from ${previousQuantity} to ${newQuantity}${reason ? `: ${reason}` : ''}`,
          timestamp: now,
        },
      ],
    },
    {
      expectedNotStatuses: ['CANCELLED', 'DELIVERED', 'COMPLETED'],
      requireBeforeHalfway: true,
    }
  );

  if (!updatedDelivery) {
    throw new ApiError(409, HALFWAY_MODIFICATION_CLOSED_MESSAGE);
  }

  if (delivery.claimId) {
    await updateClaimRecord(delivery.claimId, {
      claimedQuantity: newQuantity,
    });
  }

  if (!delivery.pickedUpAt && delivery.donationId) {
    await releaseDonationReservation(delivery.donationId, delta);
  }

  if (!delivery.pickedUpAt && delivery.requestId) {
    const req = await findShelterRequestById(delivery.requestId);
    if (req) {
      const nextCommitted = Math.max(0, (req.committedQuantity ?? 0) - delta);
      const nextRemainingToCommit = Math.max(
        0,
        (req.quantityRequired ?? 0) - (req.receivedQuantity ?? 0) - nextCommitted
      );
      await updateShelterRequestRecord(req.requestId, {
        committedQuantity: nextCommitted,
        remainingToCommit: nextRemainingToCommit,
      });
    }
  }

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'QUANTITY_REDUCED',
      message: `Shelter reduced quantity for delivery ${deliveryId} from ${previousQuantity} to ${newQuantity} ${delivery.unit || 'items'}.`,
      relatedDeliveryId: deliveryId,
      eventKey: `SHELTER_QTY_REDUCED:${deliveryId}:${newQuantity}`,
    });
  }

  return {
    delivery: updatedDelivery,
    previousQuantity,
    newQuantity,
    originalQuantity,
  };
};

/**
 * STAGE 4: Requests a distinct partial replacement for an active delivery before halfway.
 * Preserves the original order, originalQuantity, and full modificationHistory.
 */
export const requestPartialReplacement = async (
  shelterId,
  deliveryId,
  { affectedQuantity, replacementCategory, reason, idempotencyKey }
) => {
  const delivery = await findDeliveryTaskById(deliveryId);
  assertDeliveryModifiableByShelter(delivery, shelterId);

  if (delivery.replacementStatus === 'REQUESTED') {
    throw new ApiError(409, 'A partial replacement has already been requested for this delivery');
  }
  if (idempotencyKey && delivery.replacementIdempotencyKey === idempotencyKey) {
    throw new ApiError(409, 'Duplicate partial replacement request rejected');
  }
  if (affectedQuantity > delivery.quantity) {
    throw new ApiError(
      400,
      `Affected quantity (${affectedQuantity}) cannot exceed order quantity (${delivery.quantity})`
    );
  }

  const now = new Date().toISOString();
  const originalQuantity = delivery.originalQuantity ?? delivery.quantity;
  const replacementQuantity = affectedQuantity;
  const resolvedCategory = replacementCategory || delivery.itemCategory;

  const modificationHistory = [
    ...(Array.isArray(delivery.modificationHistory) ? delivery.modificationHistory : []),
    {
      type: 'PARTIAL_REPLACEMENT_REQUESTED',
      originalQuantity,
      affectedQuantity,
      replacementQuantity,
      replacementCategory: resolvedCategory,
      reason: reason ?? null,
      actorId: shelterId,
      timestamp: now,
    },
  ];

  const updatedDelivery = await updateDeliveryTaskRecord(
    deliveryId,
    {
      originalQuantity,
      affectedQuantity,
      replacementQuantity,
      replacementCategory: resolvedCategory,
      replacementStatus: 'REQUESTED',
      replacementReason: reason ?? null,
      replacementIdempotencyKey: idempotencyKey ?? null,
      modificationHistory,
      timeline: [
        ...(delivery.timeline || []),
        {
          status: delivery.status,
          actorId: shelterId,
          note: `Partial replacement requested for ${affectedQuantity} of ${originalQuantity} (${resolvedCategory})${reason ? `: ${reason}` : ''}`,
          timestamp: now,
        },
      ],
    },
    {
      expectedNotStatuses: ['CANCELLED', 'DELIVERED', 'COMPLETED'],
      requireBeforeHalfway: true,
    }
  );

  if (!updatedDelivery) {
    throw new ApiError(409, HALFWAY_MODIFICATION_CLOSED_MESSAGE);
  }

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'PARTIAL_REPLACEMENT',
      message: `Shelter requested partial replacement of ${affectedQuantity} ${delivery.unit || 'items'} (${resolvedCategory}) on delivery ${deliveryId}.`,
      relatedDeliveryId: deliveryId,
      eventKey: `PARTIAL_REPLACEMENT:${deliveryId}`,
    });
  }

  if (delivery.donationId) {
    const donation = await findDonationById(delivery.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'MATCH',
        title: 'Partial replacement requested',
        message: `Shelter requested a partial replacement of ${affectedQuantity} ${delivery.unit || 'items'} (${resolvedCategory}) for your donation.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `DONOR_PARTIAL_REPLACEMENT:${deliveryId}`,
      });
    }
  }

  return {
    delivery: updatedDelivery,
    originalQuantity,
    affectedQuantity,
    replacementQuantity,
    replacementCategory: resolvedCategory,
    replacementStatus: 'REQUESTED',
  };
};
