import {
  DONATION_STATUSES,
  MATCH_STATUSES,
  PICKUP_STATUSES,
  DEFAULT_COLLECTION_POINT,
  MOCK_VOLUNTEERS,
  createDonation,
  findDonationsByDonorId,
  findDonationById,
  updateDonationById,
  findOpenShelterRequirements,
  updateShelterRequirementById,
  createMatchingActivity,
  findMatchingActivitiesByDonorId,
  findMatchingActivityById,
  createPickupRecord,
  findPickupsByDonorId,
  findPickupById,
  findAllCollectionPoints,
  findCollectionPointById,
  createSavedAddress,
  findSavedAddressesByDonorId,
  findSavedAddressById,
  updateSavedAddressById,
  deleteSavedAddressById,
  findAllShelters,
  findShelterById,
  findAllShelterRequirements,
  findCompletedDonationsCountByShelter,
  createDonorNotification,
  findNotificationsByDonorId,
  findDonorNotificationById,
  markDonorNotificationRead,
  markAllNotificationsReadForDonor,
} from '../repositories/donation.repository.js';
import { findUserById, updateUserById } from '../repositories/user.repository.js';
import { findShelterRequestById } from '../repositories/shelter.repository.js';
import { sanitizeUser } from './auth.service.js';
import {
  storePrivateDocument,
  retrievePrivateDocument,
  deletePrivateDocument,
  sanitizeDocumentMetadata,
} from '../utils/documentStorage.js';
import { ApiError } from '../utils/apiResponse.js';

const ELIGIBLE_CANCEL_STATUSES = new Set([DONATION_STATUSES.PENDING]);

const normalizeCollectionPoint = (collectionPoint) => {
  if (!collectionPoint) {
    return { ...DEFAULT_COLLECTION_POINT };
  }

  return {
    id: collectionPoint.id || 'cp-custom-01',
    name: collectionPoint.name,
    address: collectionPoint.address,
    latitude: collectionPoint.latitude ?? null,
    longitude: collectionPoint.longitude ?? null,
  };
};

const resolveCollectionPoint = async ({ collectionPointId, collectionPoint }) => {
  if (collectionPointId) {
    const found = await findCollectionPointById(collectionPointId);
    if (!found) {
      throw new ApiError(404, 'Selected collection point not found');
    }
    return {
      id: found.id,
      name: found.name,
      address: found.address,
      latitude: found.latitude,
      longitude: found.longitude,
    };
  }

  return normalizeCollectionPoint(collectionPoint);
};

const getOwnedSavedAddressOrThrow = async (donorId, addressId) => {
  const address = await findSavedAddressById(addressId, { donorId });
  if (!address) {
    throw new ApiError(404, 'Saved address not found');
  }

  if (address.donorId !== donorId) {
    throw new ApiError(403, 'Access denied: you do not own this saved address');
  }

  return address;
};

const resolveSavedAddressReference = async (donorId, savedAddressId) => {
  if (!savedAddressId) {
    return { savedAddressId: null, savedAddress: null };
  }

  const address = await getOwnedSavedAddressOrThrow(donorId, savedAddressId);
  return {
    savedAddressId: address.addressId,
    savedAddress: {
      addressId: address.addressId,
      label: address.label,
      addressLine: address.addressLine,
      city: address.city,
      postalCode: address.postalCode,
      latitude: address.latitude,
      longitude: address.longitude,
    },
  };
};

const getOwnedDonationOrThrow = async (donorId, donationId) => {
  const donation = await findDonationById(donationId);
  if (!donation) {
    throw new ApiError(404, 'Donation not found');
  }

  if (donation.donorId !== donorId) {
    throw new ApiError(403, 'Access denied: you do not own this donation');
  }

  return donation;
};

const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  const toRadians = (deg) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((earthRadiusKm * c).toFixed(2));
};

/**
 * Deterministic shelter priority calculation:
 * Fewer previous completed donations = higher priority.
 */
const calculateShelterPriority = (completedDonationsCount) => {
  if (completedDonationsCount <= 5) {
    return {
      priorityLevel: 'HIGH',
      priorityLabel: 'Higher',
      priorityScore: 3,
    };
  }
  if (completedDonationsCount <= 12) {
    return {
      priorityLevel: 'MEDIUM',
      priorityLabel: 'Medium',
      priorityScore: 2,
    };
  }
  return {
    priorityLevel: 'LOW',
    priorityLabel: 'Lower',
    priorityScore: 1,
  };
};

const buildShelterDetails = (
  shelter,
  requirements,
  liveCompletedCounts,
  originCoords = null
) => {
  const liveCompleted = liveCompletedCounts.get(shelter.shelterId) || 0;
  const previousCompletedDonations =
    (shelter.baseCompletedDonations || 0) + liveCompleted;
  const priority = calculateShelterPriority(previousCompletedDonations);

  const shelterReqs = requirements
    .filter((req) => req.shelterId === shelter.shelterId)
    .map((req) => ({
      requirementId: req.requirementId,
      category: req.category,
      itemSummary: req.itemSummary,
      requiredQuantity: req.requiredQuantity,
      fulfilledQuantity: req.fulfilledQuantity,
      remainingQuantity: Math.max(0, req.requiredQuantity - req.fulfilledQuantity),
      status: req.status,
    }));

  const requiredCategories = [...new Set(shelterReqs.map((r) => r.category))];
  const distanceKm =
    originCoords && shelter.latitude !== undefined && shelter.longitude !== undefined
      ? calculateDistanceKm(
          originCoords.latitude,
          originCoords.longitude,
          shelter.latitude,
          shelter.longitude
        )
      : null;

  return {
    shelterId: shelter.shelterId,
    name: shelter.name,
    address: shelter.address,
    latitude: shelter.latitude,
    longitude: shelter.longitude,
    isActive: shelter.isActive,
    isVerified: shelter.isVerified,
    isEligibleForMatching: shelter.isActive && shelter.isVerified,
    requiredCategories,
    requirements: shelterReqs,
    previousCompletedDonations,
    priority,
    ...(distanceKm !== null ? { distanceKm } : {}),
  };
};

const selectBestShelterRequirement = (
  requirements,
  donationQuantity,
  sheltersByIdMap,
  liveCompletedCounts
) => {
  const eligible = requirements.filter((req) => {
    const shelter = sheltersByIdMap.get(req.shelterId);
    if (!shelter || !shelter.isActive || !shelter.isVerified) {
      return false;
    }

    const remainingNeeded = req.requiredQuantity - req.fulfilledQuantity;
    return remainingNeeded >= donationQuantity;
  });

  if (eligible.length === 0) {
    return null;
  }

  // Deterministic matching preference:
  // 1. Fewer previous completed donations (higher priority)
  // 2. Smaller remaining requirement (best capacity fit)
  // 3. Alphabetical shelterId ascending (tie-breaker)
  eligible.sort((a, b) => {
    const aShelter = sheltersByIdMap.get(a.shelterId);
    const bShelter = sheltersByIdMap.get(b.shelterId);
    const aCompleted =
      (aShelter.baseCompletedDonations || 0) +
      (liveCompletedCounts.get(a.shelterId) || 0);
    const bCompleted =
      (bShelter.baseCompletedDonations || 0) +
      (liveCompletedCounts.get(b.shelterId) || 0);

    if (aCompleted !== bCompleted) {
      return aCompleted - bCompleted;
    }

    const aRemaining = a.requiredQuantity - a.fulfilledQuantity;
    const bRemaining = b.requiredQuantity - b.fulfilledQuantity;
    if (aRemaining !== bRemaining) {
      return aRemaining - bRemaining;
    }

    return a.shelterId.localeCompare(b.shelterId);
  });

  return eligible[0];
};

const selectMockVolunteer = (donationId) => {
  const index = donationId.charCodeAt(0) % MOCK_VOLUNTEERS.length;
  return { ...MOCK_VOLUNTEERS[index] };
};

const buildScheduledPickupTime = () => {
  const scheduled = new Date(Date.now() + 24 * 60 * 60 * 1000);
  scheduled.setUTCHours(10, 0, 0, 0);
  return scheduled.toISOString();
};

/**
 * Matches a single RECEIVED, unmatched donation against open shelter requirements
 * based on item category and available remaining shelter quantity.
 */
export const matchReceivedDonation = async (donation) => {
  if (donation.status !== DONATION_STATUSES.RECEIVED || donation.isMatched) {
    throw new ApiError(
      400,
      'Only received and unmatched donations can undergo automatic matching'
    );
  }

  const [openRequirements, shelters, liveCompletedCounts] = await Promise.all([
    findOpenShelterRequirements({ category: donation.category }),
    findAllShelters(),
    findCompletedDonationsCountByShelter(),
  ]);

  const sheltersByIdMap = new Map(shelters.map((s) => [s.shelterId, s]));

  const selectedRequirement = selectBestShelterRequirement(
    openRequirements,
    donation.quantity,
    sheltersByIdMap,
    liveCompletedCounts
  );

  const now = new Date().toISOString();

  if (!selectedRequirement) {
    const matchingActivity = await createMatchingActivity({
      donorId: donation.donorId,
      donationId: donation.donationId,
      donationTitle: donation.title,
      category: donation.category,
      quantity: donation.quantity,
      unit: donation.unit,
      requirementId: null,
      shelterId: null,
      shelterName: null,
      shelterAddress: null,
      status: MATCH_STATUSES.UNMATCHED,
      reason: `No open ${donation.category} shelter requirement currently has capacity for ${donation.quantity} ${donation.unit}`,
      matchedAt: null,
    });

    return {
      matched: false,
      donation,
      matchingActivity,
      pickup: null,
    };
  }

  const remainingBefore =
    selectedRequirement.requiredQuantity - selectedRequirement.fulfilledQuantity;
  const newFulfilled = selectedRequirement.fulfilledQuantity + donation.quantity;

  await updateShelterRequirementById(selectedRequirement.requirementId, {
    fulfilledQuantity: newFulfilled,
    status: newFulfilled >= selectedRequirement.requiredQuantity ? 'FULFILLED' : 'OPEN',
  });

  const volunteer = selectMockVolunteer(donation.donationId);
  const scheduledPickupAt = buildScheduledPickupTime();
  const pickupWindow = '09:00 AM - 12:00 PM';

  const updatedDonation = await updateDonationById(donation.donationId, {
    status: DONATION_STATUSES.MATCHED,
    isMatched: true,
    matchedShelterId: selectedRequirement.shelterId,
    matchedShelterName: selectedRequirement.shelterName,
    matchedAt: now,
    volunteerId: volunteer.volunteerId,
    volunteerName: volunteer.name,
    pickupWindow,
  });

  const matchingActivity = await createMatchingActivity({
    donorId: donation.donorId,
    donationId: donation.donationId,
    donationTitle: donation.title,
    category: donation.category,
    quantity: donation.quantity,
    unit: donation.unit,
    requirementId: selectedRequirement.requirementId,
    shelterId: selectedRequirement.shelterId,
    shelterName: selectedRequirement.shelterName,
    shelterAddress: selectedRequirement.shelterAddress,
    status: MATCH_STATUSES.MATCHED,
    reason: `Matched ${donation.quantity} ${donation.unit} (${donation.category}) to ${selectedRequirement.shelterName} (${remainingBefore} needed before match)`,
    matchedAt: now,
  });

  const pickup = await createPickupRecord({
    donorId: donation.donorId,
    donationId: donation.donationId,
    donationTitle: donation.title,
    category: donation.category,
    quantity: donation.quantity,
    unit: donation.unit,
    transportType: 'COLLECTION_POINT_TO_SHELTER',
    collectionPoint: { ...donation.collectionPoint },
    destinationShelter: {
      shelterId: selectedRequirement.shelterId,
      shelterName: selectedRequirement.shelterName,
      shelterAddress: selectedRequirement.shelterAddress,
    },
    volunteer,
    scheduledPickupAt,
    pickupWindow,
    status: PICKUP_STATUSES.SCHEDULED,
  });

  return {
    matched: true,
    ...(() => {
      void createDonorNotification({
        donorId: donation.donorId,
        category: 'MATCH',
        title: 'Donation matched with a shelter',
        message: `Your donation of ${donation.quantity} ${donation.unit} (${donation.category}) was matched with ${selectedRequirement.shelterName}.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: matchingActivity.activityId,
        eventKey: `DONATION_MATCHED:${donation.donationId}:${matchingActivity.activityId}`,
      });
      void createDonorNotification({
        donorId: donation.donorId,
        category: 'PICKUP',
        title: 'Pickup scheduled',
        message: `A pickup for your ${donation.category} donation has been scheduled with ${volunteer.fullName}.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: pickup.pickupId,
        eventKey: `PICKUP_SCHEDULED:${donation.donationId}:${pickup.pickupId}`,
      });
      return {};
    })(),
    donation: updatedDonation,
    matchingActivity,
    pickup,
  };
};

const resolveShelterNeedForDonation = async ({
  category,
  shelterNeedId,
  shelterId,
}) => {
  if (!shelterNeedId) return null;

  const requirements = await findAllShelterRequirements({});
  const matchedReq = requirements.find((r) => r.requirementId === shelterNeedId);

  if (matchedReq) {
    if (shelterId && matchedReq.shelterId !== shelterId) {
      throw new ApiError(400, 'Selected shelter need does not belong to the specified shelter');
    }
    if (matchedReq.status !== 'OPEN') {
      throw new ApiError(400, 'Selected shelter need is no longer open');
    }
    const remaining = (matchedReq.requiredQuantity ?? 0) - (matchedReq.fulfilledQuantity ?? 0);
    if (remaining <= 0) {
      throw new ApiError(400, 'Selected shelter need has already been fulfilled');
    }
    if (matchedReq.category !== category) {
      throw new ApiError(
        400,
        `Selected shelter need requires ${matchedReq.category}, not ${category}`
      );
    }

    const shelter = await findShelterById(matchedReq.shelterId);
    if (!shelter || shelter.isActive === false || shelter.isVerified === false) {
      throw new ApiError(400, 'Selected shelter is not eligible to receive donations');
    }

    return {
      shelterNeedId: matchedReq.requirementId,
      targetShelterId: shelter.shelterId,
      targetShelterName: shelter.name,
      shelterLocation: {
        id: shelter.shelterId,
        name: shelter.name,
        address: shelter.address || shelter.name,
        latitude: shelter.latitude ?? null,
        longitude: shelter.longitude ?? null,
      },
    };
  }

  const shelterReq = await findShelterRequestById(shelterNeedId);
  if (!shelterReq) {
    throw new ApiError(404, 'Selected shelter need was not found');
  }
  if (shelterId && shelterReq.shelterId !== shelterId) {
    throw new ApiError(400, 'Selected shelter need does not belong to the specified shelter');
  }
  if (shelterReq.status !== 'OPEN') {
    throw new ApiError(400, 'Selected shelter need is no longer open');
  }
  const reqRemaining =
    (shelterReq.quantityRequested ?? 0) - (shelterReq.quantityReceived ?? 0);
  if (reqRemaining <= 0) {
    throw new ApiError(400, 'Selected shelter need has already been fulfilled');
  }
  if (shelterReq.itemCategory !== category) {
    throw new ApiError(
      400,
      `Selected shelter need requires ${shelterReq.itemCategory}, not ${category}`
    );
  }

  const shelterUser = await findUserById(shelterReq.shelterId);
  if (
    !shelterUser ||
    shelterUser.role !== 'SHELTER' ||
    shelterUser.accountStatus === 'DEACTIVATED' ||
    shelterUser.approvalStatus !== 'APPROVED'
  ) {
    throw new ApiError(400, 'Selected shelter is not eligible to receive donations');
  }

  return {
    shelterNeedId: shelterReq.requestId,
    targetShelterId: shelterUser.userId,
    targetShelterName: shelterUser.fullName,
    shelterLocation: {
      id: shelterUser.userId,
      name: shelterUser.fullName,
      address: shelterReq.receivingLocation?.address || shelterUser.address || shelterUser.fullName,
      latitude: shelterReq.receivingLocation?.latitude ?? shelterUser.latitude ?? null,
      longitude: shelterReq.receivingLocation?.longitude ?? shelterUser.longitude ?? null,
    },
  };
};

/**
 * Creates a new DROP_OFF donation in PENDING status.
 */
export const createDonorDonation = async (donorId, payload) => {
  const [resolvedNeed, resolvedAddress] = await Promise.all([
    resolveShelterNeedForDonation({
      category: payload.category,
      shelterNeedId: payload.shelterNeedId,
      shelterId: payload.shelterId,
    }),
    resolveSavedAddressReference(donorId, payload.savedAddressId),
  ]);

  const hasExplicitCollectionPoint =
    payload.collectionPointId !== undefined || payload.collectionPoint !== undefined;

  const resolvedCollectionPoint = hasExplicitCollectionPoint
    ? await resolveCollectionPoint({
        collectionPointId: payload.collectionPointId,
        collectionPoint: payload.collectionPoint,
      })
    : resolvedNeed
      ? resolvedNeed.shelterLocation
      : await resolveCollectionPoint({});

  const donation = await createDonation({
    donorId,
    title: payload.title,
    category: payload.category,
    quantity: payload.quantity,
    unit: payload.unit,
    description: payload.description,
    collectionPoint: resolvedCollectionPoint,
    savedAddressId: resolvedAddress.savedAddressId,
    savedAddress: resolvedAddress.savedAddress,
    preferredDropOffDate: payload.preferredDropOffDate ?? null,
    condition: payload.condition ?? null,
    pickupLocation: payload.pickupLocation ?? null,
    shelterNeedId: resolvedNeed?.shelterNeedId ?? null,
    targetShelterId: resolvedNeed?.targetShelterId ?? null,
    targetShelterName: resolvedNeed?.targetShelterName ?? null,
  });

  await createDonorNotification({
    donorId,
    category: 'DONATION',
    title: 'Donation submitted',
    message: resolvedNeed
      ? `Your donation of ${donation.quantity} ${donation.unit} (${donation.category}) has been submitted for ${resolvedNeed.targetShelterName}.`
      : `Your donation of ${donation.quantity} ${donation.unit} (${donation.category}) has been listed.`,
    relatedDonationId: donation.donationId,
    eventKey: `DONATION_SUBMITTED:${donation.donationId}`,
  });

  return donation;
};

/**
 * Lists all donations belonging to the authenticated donor, optionally filtered by status.
 */
export const getDonorDonations = async (donorId, { status } = {}) => {
  let normalizedStatus;
  if (status !== undefined && status !== '') {
    normalizedStatus = String(status).trim().toUpperCase();
    const validStatuses = Object.values(DONATION_STATUSES);
    if (!validStatuses.includes(normalizedStatus)) {
      throw new ApiError(
        400,
        `Invalid status filter. Must be one of: ${validStatuses.join(', ')}`
      );
    }
  }

  const donations = await findDonationsByDonorId(donorId, {
    status: normalizedStatus,
  });

  return {
    donations,
    total: donations.length,
  };
};

/**
 * Retrieves details for a single donation owned by the authenticated donor.
 */
export const getDonorDonationById = async (donorId, donationId) => {
  return getOwnedDonationOrThrow(donorId, donationId);
};

/**
 * Edits a donation only if it is currently PENDING and unmatched.
 */
export const updateDonorDonation = async (donorId, donationId, updates) => {
  const donation = await getOwnedDonationOrThrow(donorId, donationId);

  if (donation.status !== DONATION_STATUSES.PENDING || donation.isMatched) {
    throw new ApiError(
      400,
      'Only pending and unmatched donations can be edited'
    );
  }

  const allowedUpdates = {};
  if (updates.title !== undefined) allowedUpdates.title = updates.title;
  if (updates.category !== undefined) allowedUpdates.category = updates.category;
  if (updates.quantity !== undefined) allowedUpdates.quantity = updates.quantity;
  if (updates.unit !== undefined) allowedUpdates.unit = updates.unit;
  if (updates.description !== undefined) allowedUpdates.description = updates.description;
  if (updates.collectionPointId !== undefined || updates.collectionPoint !== undefined) {
    allowedUpdates.collectionPoint = await resolveCollectionPoint({
      collectionPointId: updates.collectionPointId,
      collectionPoint: updates.collectionPoint,
    });
  }
  if (updates.savedAddressId !== undefined) {
    const resolvedAddress = await resolveSavedAddressReference(
      donorId,
      updates.savedAddressId
    );
    allowedUpdates.savedAddressId = resolvedAddress.savedAddressId;
    allowedUpdates.savedAddress = resolvedAddress.savedAddress;
  }
  if (updates.preferredDropOffDate !== undefined) {
    allowedUpdates.preferredDropOffDate = updates.preferredDropOffDate;
  }
  if (updates.condition !== undefined) {
    allowedUpdates.condition = updates.condition;
  }
  if (updates.pickupLocation !== undefined) {
    allowedUpdates.pickupLocation = updates.pickupLocation;
  }

  return updateDonationById(donationId, allowedUpdates);
};

/**
 * Cancels an eligible donation owned by the authenticated donor.
 */
export const cancelDonorDonation = async (donorId, donationId, { reason } = {}) => {
  const donation = await getOwnedDonationOrThrow(donorId, donationId);

  if (donation.status === DONATION_STATUSES.CANCELLED) {
    throw new ApiError(400, 'Donation is already cancelled');
  }

  if (!ELIGIBLE_CANCEL_STATUSES.has(donation.status)) {
    throw new ApiError(
      400,
      `Donations in ${donation.status} status are not eligible for cancellation`
    );
  }

  const cancelled = await updateDonationById(donationId, {
    status: DONATION_STATUSES.CANCELLED,
    cancelledAt: new Date().toISOString(),
    cancellationReason: reason ?? null,
  });

  await createDonorNotification({
    donorId,
    category: 'DONATION',
    title: 'Donation cancelled',
    message: `Your donation of ${donation.quantity} ${donation.unit} (${donation.category}) has been cancelled.`,
    relatedDonationId: donation.donationId,
    eventKey: `DONATION_CANCELLED:${donation.donationId}`,
  });

  return cancelled;
};

/**
 * Records collection-point drop-off receipt (PENDING -> RECEIVED)
 * and runs automatic matching against shelter requirements.
 */
export const recordDonationDropOff = async (
  donorId,
  donationId,
  { dropOffNotes, receivedAt } = {}
) => {
  const donation = await getOwnedDonationOrThrow(donorId, donationId);

  if (donation.status !== DONATION_STATUSES.PENDING) {
    throw new ApiError(
      400,
      `Only PENDING donations can record collection-point drop-off (current status: ${donation.status})`
    );
  }

  const receivedDonation = await updateDonationById(donationId, {
    status: DONATION_STATUSES.RECEIVED,
    receivedAt: receivedAt || new Date().toISOString(),
    dropOffNotes: dropOffNotes ?? null,
  });

  await createDonorNotification({
    donorId,
    category: 'DONATION',
    title: 'Drop-off received',
    message: `Your donation of ${donation.quantity} ${donation.unit} (${donation.category}) was received at the collection point.`,
    relatedDonationId: donation.donationId,
    eventKey: `DONATION_RECEIVED:${donation.donationId}`,
  });

  return matchReceivedDonation(receivedDonation);
};

/**
 * Runs automatic matching for all RECEIVED and unmatched donations owned by the donor.
 */
export const runAutoMatchingForDonor = async (donorId) => {
  const receivedDonations = await findDonationsByDonorId(donorId, {
    status: DONATION_STATUSES.RECEIVED,
  });

  const unmatchedDonations = receivedDonations.filter((d) => !d.isMatched);
  const results = [];
  let matchedCount = 0;
  let unmatchedCount = 0;

  for (const donation of unmatchedDonations) {
    const result = await matchReceivedDonation(donation);
    if (result.matched) {
      matchedCount += 1;
    } else {
      unmatchedCount += 1;
    }
    results.push(result);
  }

  return {
    processedCount: unmatchedDonations.length,
    matchedCount,
    unmatchedCount,
    results,
  };
};

/**
 * Lists automatic matching activity records for the authenticated donor.
 */
export const getDonorMatchingActivity = async (donorId, { status, category } = {}) => {
  const activities = await findMatchingActivitiesByDonorId(donorId, {
    status,
    category,
  });

  return {
    activities,
    total: activities.length,
  };
};

/**
 * Retrieves a single matching activity record owned by the authenticated donor.
 */
export const getDonorMatchingActivityById = async (donorId, activityId) => {
  const activity = await findMatchingActivityById(activityId, { donorId });
  if (!activity) {
    throw new ApiError(404, 'Matching activity record not found');
  }

  if (activity.donorId !== donorId) {
    throw new ApiError(403, 'Access denied: you do not own this matching activity');
  }

  return activity;
};

const UPCOMING_PICKUP_STATUSES = new Set([
  PICKUP_STATUSES.SCHEDULED,
  PICKUP_STATUSES.IN_TRANSIT,
]);

const TERMINAL_DONATION_STATUSES = new Set([
  DONATION_STATUSES.COMPLETED,
  DONATION_STATUSES.CANCELLED,
]);

const synchronizePickupsWithDonations = (pickups, donationsByIdMap, { upcomingOnly = true } = {}) => {
  const synchronized = [];

  for (const pickup of pickups) {
    const linkedDonation = donationsByIdMap.get(pickup.donationId);
    let effectiveStatus = pickup.status;

    if (linkedDonation) {
      if (linkedDonation.status === DONATION_STATUSES.COMPLETED) {
        effectiveStatus = PICKUP_STATUSES.COMPLETED;
      } else if (linkedDonation.status === DONATION_STATUSES.CANCELLED) {
        effectiveStatus = PICKUP_STATUSES.CANCELLED;
      } else if (
        linkedDonation.status === DONATION_STATUSES.IN_TRANSIT &&
        pickup.status === PICKUP_STATUSES.SCHEDULED
      ) {
        effectiveStatus = PICKUP_STATUSES.IN_TRANSIT;
      }
    }

    if (upcomingOnly) {
      if (linkedDonation && TERMINAL_DONATION_STATUSES.has(linkedDonation.status)) {
        continue;
      }
      if (!UPCOMING_PICKUP_STATUSES.has(effectiveStatus)) {
        continue;
      }
    }

    synchronized.push({
      ...(effectiveStatus === pickup.status ? pickup : { ...pickup, status: effectiveStatus }),
      deliveryStatus: linkedDonation ? linkedDonation.status : effectiveStatus,
    });
  }

  return synchronized;
};

const formatMatchView = (activity, linkedDonation) => ({
  matchId: activity.activityId,
  donationId: activity.donationId,
  donationTitle: activity.donationTitle,
  category: activity.category,
  quantityMatched: activity.status === MATCH_STATUSES.MATCHED ? activity.quantity : 0,
  unit: activity.unit,
  shelterId: activity.shelterId,
  shelterName: activity.shelterName,
  shelterAddress: activity.shelterAddress,
  matchStatus: activity.status,
  matchDate: activity.matchedAt || activity.createdAt,
  deliveryStatus: linkedDonation ? linkedDonation.status : null,
  reason: activity.reason,
});

/**
 * Lists formatted match records for the authenticated donor using existing
 * matching activity and donation records (no duplicate store).
 */
export const getDonorMatches = async (donorId, { status, category } = {}) => {
  const [activities, donations] = await Promise.all([
    findMatchingActivitiesByDonorId(donorId, { status, category }),
    findDonationsByDonorId(donorId),
  ]);

  const donationsByIdMap = new Map(donations.map((d) => [d.donationId, d]));
  const matches = activities.map((activity) =>
    formatMatchView(activity, donationsByIdMap.get(activity.donationId))
  );

  return {
    matches,
    total: matches.length,
  };
};

/**
 * Computes summary statistics for the donor's Matches and Pickups page
 * dynamically from existing donation, matching, and pickup records.
 */
export const getDonorMatchesSummary = async (donorId) => {
  const [donations, activities, rawPickups] = await Promise.all([
    findDonationsByDonorId(donorId),
    findMatchingActivitiesByDonorId(donorId),
    findPickupsByDonorId(donorId, { upcomingOnly: false }),
  ]);

  const donationsByIdMap = new Map(donations.map((d) => [d.donationId, d]));
  const deliveryStatus = {
    [DONATION_STATUSES.PENDING]: 0,
    [DONATION_STATUSES.RECEIVED]: 0,
    [DONATION_STATUSES.MATCHED]: 0,
    [DONATION_STATUSES.IN_TRANSIT]: 0,
    [DONATION_STATUSES.COMPLETED]: 0,
    [DONATION_STATUSES.CANCELLED]: 0,
  };

  let pendingMatches = 0;
  for (const donation of donations) {
    if (deliveryStatus[donation.status] !== undefined) {
      deliveryStatus[donation.status] += 1;
    }
    if (
      !donation.isMatched &&
      (donation.status === DONATION_STATUSES.PENDING ||
        donation.status === DONATION_STATUSES.RECEIVED)
    ) {
      pendingMatches += 1;
    }
  }

  const matchedDonationIds = new Set(
    activities
      .filter((a) => a.status === MATCH_STATUSES.MATCHED)
      .map((a) => a.donationId)
  );

  let completedMatches = 0;
  for (const donationId of matchedDonationIds) {
    const linked = donationsByIdMap.get(donationId);
    if (linked && linked.status === DONATION_STATUSES.COMPLETED) {
      completedMatches += 1;
    }
  }

  const syncedPickups = synchronizePickupsWithDonations(rawPickups, donationsByIdMap, {
    upcomingOnly: false,
  });

  const scheduledPickups = syncedPickups.filter(
    (p) => p.status === PICKUP_STATUSES.SCHEDULED
  ).length;

  return {
    totalMatchedDonations: matchedDonationIds.size,
    completedMatches,
    pendingMatches,
    inTransitDeliveries: deliveryStatus[DONATION_STATUSES.IN_TRANSIT],
    scheduledPickups,
    deliveryStatus,
  };
};

/**
 * Lists upcoming collection-point-to-shelter pickups for the authenticated donor's matched donations.
 */
export const getDonorUpcomingPickups = async (
  donorId,
  { status, includeAll = false } = {}
) => {
  const [rawPickups, donations] = await Promise.all([
    findPickupsByDonorId(donorId, { upcomingOnly: false }),
    findDonationsByDonorId(donorId),
  ]);

  const donationsByIdMap = new Map(donations.map((d) => [d.donationId, d]));
  const syncedPickups = synchronizePickupsWithDonations(rawPickups, donationsByIdMap, {
    upcomingOnly: !status && !includeAll,
  });

  const filteredPickups = status
    ? syncedPickups.filter((p) => p.status === status)
    : syncedPickups;

  return {
    pickups: filteredPickups,
    total: filteredPickups.length,
  };
};

/**
 * Retrieves a single pickup record owned by the authenticated donor.
 */
export const getDonorPickupById = async (donorId, pickupId) => {
  const pickup = await findPickupById(pickupId, { donorId });
  if (!pickup) {
    throw new ApiError(404, 'Pickup record not found');
  }

  if (pickup.donorId !== donorId) {
    throw new ApiError(403, 'Access denied: you do not own this pickup record');
  }

  const linkedDonation = await findDonationById(pickup.donationId);
  const donationsByIdMap = linkedDonation
    ? new Map([[linkedDonation.donationId, linkedDonation]])
    : new Map();

  return synchronizePickupsWithDonations([pickup], donationsByIdMap, {
    upcomingOnly: false,
  })[0];
};

/**
 * Computes the donor dashboard dynamically from donation, matching, and pickup records.
 */
export const getDonorDashboard = async (donorId, { limit = 5 } = {}) => {
  const [donations, matchingActivities, allPickups] = await Promise.all([
    findDonationsByDonorId(donorId),
    findMatchingActivitiesByDonorId(donorId),
    findPickupsByDonorId(donorId, { upcomingOnly: false }),
  ]);

  const statusBreakdown = {
    [DONATION_STATUSES.PENDING]: 0,
    [DONATION_STATUSES.RECEIVED]: 0,
    [DONATION_STATUSES.MATCHED]: 0,
    [DONATION_STATUSES.IN_TRANSIT]: 0,
    [DONATION_STATUSES.COMPLETED]: 0,
    [DONATION_STATUSES.CANCELLED]: 0,
  };

  const donationsByIdMap = new Map();
  for (const donation of donations) {
    donationsByIdMap.set(donation.donationId, donation);
    if (statusBreakdown[donation.status] !== undefined) {
      statusBreakdown[donation.status] += 1;
    }
  }

  const upcomingPickups = synchronizePickupsWithDonations(
    allPickups,
    donationsByIdMap,
    { upcomingOnly: true }
  );

  const activePickupDonationIds = new Set(upcomingPickups.map((p) => p.donationId));

  // Also count donations already in IN_TRANSIT even if no separate pickup record exists
  for (const donation of donations) {
    if (donation.status === DONATION_STATUSES.IN_TRANSIT) {
      activePickupDonationIds.add(donation.donationId);
    }
  }

  return {
    stats: {
      totalDonations: donations.length,
      pendingRequests: statusBreakdown[DONATION_STATUSES.PENDING],
      activePickups: activePickupDonationIds.size,
      completedHandovers: statusBreakdown[DONATION_STATUSES.COMPLETED],
      statusBreakdown,
    },
    recentDonations: donations.slice(0, limit),
    recentMatchingActivity: matchingActivities.slice(0, limit),
    upcomingPickups: upcomingPickups.slice(0, limit),
  };
};

/**
 * Lists shelters with optional active, verified, category, and nearby coordinate filters.
 */
export const getDonorShelters = async ({
  activeOnly = false,
  verifiedOnly = false,
  category,
  latitude,
  longitude,
  maxDistanceKm,
} = {}) => {
  const [shelters, requirements, liveCompletedCounts] = await Promise.all([
    findAllShelters(),
    findAllShelterRequirements(category ? { category } : {}),
    findCompletedDonationsCountByShelter(),
  ]);

  const originCoords =
    latitude !== undefined && longitude !== undefined
      ? { latitude, longitude }
      : null;

  let results = shelters.map((shelter) =>
    buildShelterDetails(shelter, requirements, liveCompletedCounts, originCoords)
  );

  if (activeOnly) {
    results = results.filter((s) => s.isActive);
  }
  if (verifiedOnly) {
    results = results.filter((s) => s.isVerified);
  }
  if (category) {
    results = results.filter((s) =>
      s.requirements.some(
        (req) => req.category === category && req.status === 'OPEN'
      )
    );
  }
  if (originCoords && maxDistanceKm !== undefined) {
    results = results.filter(
      (s) => s.distanceKm !== undefined && s.distanceKm <= maxDistanceKm
    );
  }

  results.sort((a, b) => {
    if (originCoords && a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    if (a.previousCompletedDonations !== b.previousCompletedDonations) {
      return a.previousCompletedDonations - b.previousCompletedDonations;
    }
    return a.shelterId.localeCompare(b.shelterId);
  });

  return {
    shelters: results,
    total: results.length,
    priorityRule:
      'Fewer previous completed donations = higher priority. Ties are broken by shelterId ascending.',
  };
};

/**
 * Returns full details for a single shelter including requirements and priority info.
 */
export const getDonorShelterById = async (shelterId) => {
  const shelter = await findShelterById(shelterId);
  if (!shelter) {
    throw new ApiError(404, 'Shelter not found');
  }

  const [requirements, liveCompletedCounts] = await Promise.all([
    findAllShelterRequirements({ shelterId }),
    findCompletedDonationsCountByShelter(),
  ]);

  return buildShelterDetails(shelter, requirements, liveCompletedCounts);
};

/**
 * Returns shelters ranked deterministically by donation priority
 * (fewer previous completed donations = higher priority).
 */
export const getDonorShelterPriorities = async ({
  category,
  eligibleOnly = true,
} = {}) => {
  const [shelters, requirements, liveCompletedCounts] = await Promise.all([
    findAllShelters(),
    findAllShelterRequirements({ category }),
    findCompletedDonationsCountByShelter(),
  ]);

  let ranked = shelters.map((shelter) =>
    buildShelterDetails(shelter, requirements, liveCompletedCounts)
  );

  if (eligibleOnly) {
    ranked = ranked.filter((s) => s.isEligibleForMatching);
  }
  if (category) {
    ranked = ranked.filter((s) =>
      s.requirements.some(
        (req) => req.category === category && req.status === 'OPEN'
      )
    );
  }

  ranked.sort((a, b) => {
    if (a.previousCompletedDonations !== b.previousCompletedDonations) {
      return a.previousCompletedDonations - b.previousCompletedDonations;
    }
    return a.shelterId.localeCompare(b.shelterId);
  });

  const priorities = ranked.map((shelter, index) => ({
    rank: index + 1,
    shelterId: shelter.shelterId,
    name: shelter.name,
    address: shelter.address,
    isActive: shelter.isActive,
    isVerified: shelter.isVerified,
    previousCompletedDonations: shelter.previousCompletedDonations,
    priorityLevel: shelter.priority.priorityLevel,
    priorityLabel: shelter.priority.priorityLabel,
    priorityScore: shelter.priority.priorityScore,
    requiredCategories: shelter.requiredCategories,
  }));

  return {
    priorities,
    total: priorities.length,
    tieBreaker:
      'Shelters are ordered by previousCompletedDonations ascending; ties break by remaining requirement capacity (during matching) and shelterId ascending.',
  };
};

/**
 * Returns active collection points with coordinates for map pin display.
 */
export const getCollectionPoints = async () => {
  const collectionPoints = await findAllCollectionPoints();
  return {
    collectionPoints,
    total: collectionPoints.length,
  };
};

/**
 * Lists all saved addresses belonging to the authenticated donor.
 */
export const getDonorAddresses = async (donorId) => {
  const addresses = await findSavedAddressesByDonorId(donorId);
  return {
    addresses,
    total: addresses.length,
  };
};

/**
 * Creates a new saved address for the authenticated donor.
 */
export const createDonorAddress = async (donorId, payload) => {
  return createSavedAddress({
    donorId,
    label: payload.label,
    addressLine: payload.addressLine,
    city: payload.city ?? null,
    postalCode: payload.postalCode ?? null,
    latitude: payload.latitude,
    longitude: payload.longitude,
    isDefault: payload.isDefault ?? false,
  });
};

/**
 * Updates an existing saved address owned by the authenticated donor.
 */
export const updateDonorAddress = async (donorId, addressId, updates) => {
  await getOwnedSavedAddressOrThrow(donorId, addressId);

  const cleanUpdates = {};
  if (updates.label !== undefined) cleanUpdates.label = updates.label;
  if (updates.addressLine !== undefined) cleanUpdates.addressLine = updates.addressLine;
  if (updates.city !== undefined) cleanUpdates.city = updates.city;
  if (updates.postalCode !== undefined) cleanUpdates.postalCode = updates.postalCode;
  if (updates.latitude !== undefined) cleanUpdates.latitude = updates.latitude;
  if (updates.longitude !== undefined) cleanUpdates.longitude = updates.longitude;
  if (updates.isDefault !== undefined) cleanUpdates.isDefault = updates.isDefault;

  return updateSavedAddressById(addressId, cleanUpdates, { donorId });
};

/**
 * Deletes an existing saved address owned by the authenticated donor.
 */
export const deleteDonorAddress = async (donorId, addressId) => {
  await getOwnedSavedAddressOrThrow(donorId, addressId);
  await deleteSavedAddressById(addressId, { donorId });
  return { deletedAddressId: addressId };
};

const buildDonorProfileResponse = async (user) => {
  const safeUser = sanitizeUser(user);
  const savedAddresses = await findSavedAddressesByDonorId(user.userId);
  const defaultAddress = savedAddresses.find((addr) => addr.isDefault) || null;

  return {
    ...safeUser,
    accountStatus: safeUser.accountStatus || 'ACTIVE',
    verificationDocument: safeUser.verificationDocument
      ? sanitizeDocumentMetadata(safeUser.verificationDocument)
      : null,
    defaultAddress,
    savedAddresses,
  };
};

/**
 * Returns the authenticated donor's profile without sensitive fields.
 */
export const getDonorProfile = async (donorId) => {
  const user = await findUserById(donorId);
  if (!user) {
    throw new ApiError(404, 'Donor profile not found');
  }
  return buildDonorProfileResponse(user);
};

/**
 * Updates editable profile fields (fullName, phone, address) for the authenticated donor.
 */
export const updateDonorProfile = async (donorId, updates) => {
  const cleanUpdates = {};
  if (updates.fullName !== undefined) cleanUpdates.fullName = updates.fullName;
  if (updates.phone !== undefined) cleanUpdates.phone = updates.phone;
  if (updates.address !== undefined) cleanUpdates.address = updates.address;
  if (updates.details !== undefined) cleanUpdates.details = updates.details;

  const updatedUser = await updateUserById(donorId, cleanUpdates);
  if (!updatedUser) {
    throw new ApiError(404, 'Donor profile not found');
  }

  return buildDonorProfileResponse(updatedUser);
};

/**
 * Stores or replaces the authenticated donor's own private verification document.
 */
export const uploadDonorVerificationDocument = async (
  donorId,
  { fileName, contentBase64 }
) => {
  const user = await findUserById(donorId);
  if (!user) {
    throw new ApiError(404, 'Donor profile not found');
  }

  const storedDocument = await storePrivateDocument({
    userId: donorId,
    originalFileName: fileName,
    contentBase64,
  });

  if (user.verificationDocument?.storageKey) {
    await deletePrivateDocument(user.verificationDocument.storageKey);
  }

  await updateUserById(donorId, {
    verificationDocument: storedDocument,
  });

  return sanitizeDocumentMetadata(storedDocument);
};

/**
 * Retrieves the authenticated donor's own private verification document.
 */
export const getDonorVerificationDocument = async (donorId) => {
  const user = await findUserById(donorId);
  if (!user) {
    throw new ApiError(404, 'Donor profile not found');
  }

  if (!user.verificationDocument?.storageKey) {
    throw new ApiError(404, 'No verification document has been uploaded for this account');
  }

  const stored = await retrievePrivateDocument(user.verificationDocument.storageKey);
  if (!stored) {
    throw new ApiError(404, 'Stored verification document could not be retrieved');
  }

  return {
    userId: user.userId,
    document: sanitizeDocumentMetadata(user.verificationDocument),
    contentBase64: stored.buffer.toString('base64'),
  };
};

/**
 * Lists notifications belonging to the authenticated donor.
 */
export const listDonorNotifications = async (donorId, { category, unreadOnly } = {}) => {
  const notifications = await findNotificationsByDonorId(donorId, {
    category,
    unreadOnly,
  });
  return {
    notifications,
    total: notifications.length,
    unreadCount: notifications.filter((n) => !n.isRead).length,
  };
};

/**
 * Marks a single donor notification as read after verifying ownership.
 */
export const markDonorNotificationAsRead = async (donorId, notificationId) => {
  const notification = await findDonorNotificationById(notificationId);
  if (!notification) {
    throw new ApiError(404, 'Notification not found');
  }
  if (notification.donorId !== donorId) {
    throw new ApiError(403, 'Access denied: you do not own this notification');
  }
  return markDonorNotificationRead(notificationId);
};

/**
 * Marks all unread notifications belonging to the authenticated donor as read.
 */
export const markAllDonorNotificationsAsRead = async (donorId) => {
  const updatedCount = await markAllNotificationsReadForDonor(donorId);
  return { updatedCount };
};
