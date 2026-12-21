import {
  DELIVERY_TASK_STATUSES,
  SHELTER_REQUEST_STATUSES,
  findAllDeliveryTasks,
  findAllShelterRequests,
  findDeliveryTaskById,
  acceptDeliveryTaskAtomically,
  updateDeliveryTaskRecord,
  createShelterNotification,
} from '../repositories/shelter.repository.js';
import {
  findVolunteerSettings,
  upsertVolunteerSettings,
  createVolunteerEvent,
  findVolunteerEventsByVolunteerId,
  createVolunteerNotification,
  findVolunteerNotificationsById,
  findVolunteerNotificationById,
  markVolunteerNotificationReadById,
  markAllVolunteerNotificationsReadById,
} from '../repositories/volunteer.repository.js';
import { findUserById, findAllUsers, updateUserById, createAuditLog } from '../repositories/user.repository.js';
import {
  findDonationById,
  createDonorNotification,
} from '../repositories/donation.repository.js';
import { sanitizeUser } from './auth.service.js';
import {
  planRoadRoute,
  calculateRouteProgressPercent,
  broadcastDeliveryLocation,
} from '../utils/routeService.js';
import { ApiError } from '../utils/apiResponse.js';

const ALREADY_ACCEPTED_MESSAGE =
  'Sorry, this task has already been accepted. Refresh to see other available deliveries.';

const ACTIVE_TASK_STATUSES = new Set([
  'VOLUNTEER_ASSIGNED',
  'EN_ROUTE_TO_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'REROUTE_PENDING',
  'REROUTED',
  'RETURN_PENDING',
  'RETURNING_TO_COLLECTION_POINT',
  DELIVERY_TASK_STATUSES.ACCEPTED,
  DELIVERY_TASK_STATUSES.TRAVELLING_TO_PICKUP,
  DELIVERY_TASK_STATUSES.PICKUP_CONFIRMED,
  DELIVERY_TASK_STATUSES.RETURN_INITIATED,
]);

const PICKUP_ELIGIBLE_STATUSES = new Set([
  'VOLUNTEER_ASSIGNED',
  'EN_ROUTE_TO_PICKUP',
  DELIVERY_TASK_STATUSES.ACCEPTED,
  DELIVERY_TASK_STATUSES.TRAVELLING_TO_PICKUP,
]);

const VALID_TRANSITIONS = Object.freeze({
  PENDING_VOLUNTEER: ['VOLUNTEER_ASSIGNED', 'CANCELLED'],
  WAITING_VOLUNTEER: ['VOLUNTEER_ASSIGNED', 'CANCELLED'],
  VOLUNTEER_ASSIGNED: ['EN_ROUTE_TO_PICKUP', 'PICKED_UP', 'CANCELLED'],
  ACCEPTED: ['EN_ROUTE_TO_PICKUP', 'PICKED_UP', 'CANCELLED'],
  EN_ROUTE_TO_PICKUP: ['PICKED_UP', 'CANCELLED'],
  TRAVELLING_TO_PICKUP: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['IN_TRANSIT', 'RETURN_PENDING'],
  PICKUP_CONFIRMED: ['IN_TRANSIT', 'RETURN_PENDING'],
  IN_TRANSIT: ['DELIVERED', 'REROUTE_PENDING', 'RETURN_PENDING'],
  REROUTE_PENDING: ['REROUTED', 'IN_TRANSIT', 'RETURN_PENDING'],
  REROUTED: ['IN_TRANSIT', 'DELIVERED', 'RETURN_PENDING'],
  RETURN_PENDING: ['RETURNING_TO_COLLECTION_POINT', 'IN_TRANSIT'],
  RETURN_INITIATED: ['RETURNING_TO_COLLECTION_POINT', 'RETURNED_TO_COLLECTION_POINT'],
  RETURNING_TO_COLLECTION_POINT: ['RETURNED_TO_COLLECTION_POINT'],
});

const UNASSIGNED_STATUSES = new Set([
  'PENDING_VOLUNTEER',
  DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER,
]);

const normalizeToVolunteerStatus = (status) => {
  switch (status) {
    case DELIVERY_TASK_STATUSES.WAITING_VOLUNTEER:
      return 'PENDING_VOLUNTEER';
    case DELIVERY_TASK_STATUSES.ACCEPTED:
      return 'VOLUNTEER_ASSIGNED';
    case DELIVERY_TASK_STATUSES.TRAVELLING_TO_PICKUP:
      return 'EN_ROUTE_TO_PICKUP';
    case DELIVERY_TASK_STATUSES.PICKUP_CONFIRMED:
      return 'PICKED_UP';
    case DELIVERY_TASK_STATUSES.RECEIPT_CONFIRMED:
      return 'DELIVERED';
    case DELIVERY_TASK_STATUSES.RETURN_INITIATED:
      return 'RETURN_PENDING';
    case DELIVERY_TASK_STATUSES.RETURNED:
      return 'RETURNED_TO_COLLECTION_POINT';
    default:
      return status;
  }
};

const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
};

/**
 * Verifies caller is an active and Admin-approved Volunteer account.
 */
export const verifyApprovedActiveVolunteer = async (volunteerId) => {
  const user = await findUserById(volunteerId);
  if (!user || user.role !== 'VOLUNTEER') {
    throw new ApiError(403, 'Access denied: Volunteer account required');
  }
  if (user.accountStatus === 'DEACTIVATED') {
    throw new ApiError(403, 'Account is deactivated. Please contact an administrator.');
  }
  if (user.approvalStatus !== 'APPROVED') {
    throw new ApiError(
      403,
      `Volunteer account is not approved (current status: ${user.approvalStatus || 'PENDING'})`
    );
  }
  return user;
};

const formatTaskView = async (task, { includeContacts = false, originCoords = null } = {}) => {
  const shelterUser = task.shelterId ? await findUserById(task.shelterId) : null;
  const donation = task.donationId ? await findDonationById(task.donationId) : null;
  const donorUser = donation?.donorId ? await findUserById(donation.donorId) : null;
  const normalizedStatus = normalizeToVolunteerStatus(task.status);

  const route =
    task.route ||
    (task.pickupLocation && task.receivingLocation
      ? await planRoadRoute(task.pickupLocation, task.receivingLocation, 1)
      : null);

  const pickupDistanceKm =
    originCoords &&
    task.pickupLocation?.latitude != null &&
    task.pickupLocation?.longitude != null
      ? calculateDistanceKm(
          originCoords.latitude,
          originCoords.longitude,
          task.pickupLocation.latitude,
          task.pickupLocation.longitude
        )
      : null;

  return {
    deliveryId: task.deliveryId,
    donationId: task.donationId,
    requestId: task.requestId,
    donorId: donation?.donorId ?? null,
    donorName:
      task.donorName ||
      donorUser?.fullName ||
      task.pickupLocation?.name ||
      'Donor',
    itemName: task.itemName,
    itemCategory: task.itemCategory,
    allocatedQuantity: task.quantity,
    originalQuantity: task.originalQuantity ?? null,
    affectedQuantity: task.affectedQuantity ?? null,
    collectedQuantity: task.collectedQuantity ?? null,
    unit: task.unit,
    collectionPoint: task.pickupLocation
      ? {
          name: task.pickupLocation.name || 'Collection Point',
          address: task.pickupLocation.address || '',
          latitude: task.pickupLocation.latitude ?? null,
          longitude: task.pickupLocation.longitude ?? null,
          ...(includeContacts
            ? { contactDetails: task.pickupLocation.contactNumber || donorUser?.phone || null }
            : {}),
        }
      : null,
    destinationShelter: {
      shelterId: task.shelterId,
      name: shelterUser ? shelterUser.fullName : 'Shelter',
      address: task.receivingLocation?.address || '',
      latitude: task.receivingLocation?.latitude ?? null,
      longitude: task.receivingLocation?.longitude ?? null,
      ...(includeContacts && shelterUser ? { contactNumber: shelterUser.phone || null } : {}),
    },
    routeDistanceKm: route?.distanceKm ?? null,
    estimatedDurationMinutes: route?.estimatedMinutes ?? null,
    routeProvider: route?.provider ?? null,
    isLiveRoute: route?.isLiveRoute ?? false,
    ...(pickupDistanceKm !== null ? { pickupDistanceKm } : {}),
    pickupInstructions: task.pickupInstructions || 'Verify quantity and seal before pickup.',
    deliveryInstructions:
      task.deliveryInstructions || task.receivingLocation?.additionalInstructions || '',
    deliveryStatus: normalizedStatus,
    rawStatus: task.status,
    volunteerId: task.volunteerId,
    scheduledPickupAt: task.scheduledPickupAt ?? null,
    acceptedAt: task.acceptedAt ?? null,
    pickedUpAt: task.pickedUpAt ?? null,
    deliveredAt: task.deliveredAt ?? null,
    cancelledAt: task.cancelledAt ?? null,
    cancellationReason: task.cancellationReason ?? null,
    routeProgressPercent: task.routeProgressPercent ?? 0,
    halfwayReached: Boolean(task.halfwayReached),
    halfwayReachedAt: task.halfwayReachedAt ?? null,
    requiresVolunteerResolution: Boolean(task.requiresVolunteerResolution),
    volunteerAcknowledgedChange: Boolean(task.volunteerAcknowledgedChange),
    shelterCancelledAfterPickup: Boolean(task.shelterCancelledAfterPickup),
    modificationHistory: task.modificationHistory || [],
    alternativeProposals: task.alternativeProposals || [],
    returnWorkflow: task.returnWorkflow ?? null,
    returnRoute: task.returnRoute ?? null,
    liveLocation: task.liveLocation ?? null,
    lastLocationUpdatedAt: task.lastLocationUpdatedAt ?? null,
    estimatedArrival: task.estimatedArrival ?? route?.eta ?? null,
    remainingMinutes: task.remainingMinutes ?? route?.estimatedMinutes ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    timeline: task.timeline || [],
  };
};

/**
 * Computes all 8 required Volunteer statistics dynamically from real records.
 */
export const getVolunteerStatistics = async (volunteerId) => {
  const allTasks = await findAllDeliveryTasks();
  const mine = allTasks.filter((t) => t.volunteerId === volunteerId);
  const available = allTasks.filter(
    (t) => !t.volunteerId && UNASSIGNED_STATUSES.has(t.status)
  );

  let activeDeliveries = 0;
  let completedDeliveries = 0;
  let totalBlanketsDelivered = 0;
  let totalReroutedDeliveries = 0;
  let totalReturnedDeliveries = 0;
  let cancelledOrUnsuccessfulDeliveries = 0;

  const statusDistribution = {};
  const activityByDate = {};

  for (const task of mine) {
    const status = normalizeToVolunteerStatus(task.status);
    statusDistribution[status] = (statusDistribution[status] || 0) + 1;

    const dateKey = String(task.updatedAt || task.createdAt).slice(0, 10);
    activityByDate[dateKey] = (activityByDate[dateKey] || 0) + 1;

    if (ACTIVE_TASK_STATUSES.has(task.status) || ACTIVE_TASK_STATUSES.has(status)) {
      activeDeliveries += 1;
    }
    if (
      status === 'DELIVERED' ||
      task.status === DELIVERY_TASK_STATUSES.DELIVERED ||
      task.status === DELIVERY_TASK_STATUSES.RECEIPT_CONFIRMED
    ) {
      completedDeliveries += 1;
      totalBlanketsDelivered +=
        task.deliveredQuantity ?? task.collectedQuantity ?? task.quantity ?? 0;
    }
    if (
      status === 'REROUTED' ||
      (Array.isArray(task.remappingRequests) &&
        task.remappingRequests.some((r) => r.status === 'CONFIRMED'))
    ) {
      totalReroutedDeliveries += 1;
    }
    if (
      status === 'RETURNED_TO_COLLECTION_POINT' ||
      task.status === DELIVERY_TASK_STATUSES.RETURNED
    ) {
      totalReturnedDeliveries += 1;
    }
    if (status === 'CANCELLED') {
      cancelledOrUnsuccessfulDeliveries += 1;
    }
  }

  return {
    totalDeliveriesAssigned: mine.length,
    availableDeliveryTasks: available.length,
    activeDeliveries,
    completedDeliveries,
    totalBlanketsDelivered,
    totalReroutedDeliveries,
    totalReturnedDeliveries,
    cancelledOrUnsuccessfulDeliveries,
    statusDistribution,
    deliveryActivityOverTime: Object.entries(activityByDate)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count })),
  };
};

export const getAvailableTasks = async (filters = {}) => {
  const allTasks = await findAllDeliveryTasks();
  const originCoords =
    filters.latitude !== undefined && filters.longitude !== undefined
      ? { latitude: filters.latitude, longitude: filters.longitude }
      : null;

  const unassigned = allTasks.filter(
    (t) => !t.volunteerId && UNASSIGNED_STATUSES.has(t.status)
  );

  let tasks = await Promise.all(
    unassigned.map((task) => formatTaskView(task, { includeContacts: false, originCoords }))
  );

  if (filters.search) {
    const q = filters.search.toLowerCase();
    tasks = tasks.filter(
      (t) =>
        t.deliveryId.toLowerCase().includes(q) ||
        t.destinationShelter.name.toLowerCase().includes(q) ||
        t.destinationShelter.address.toLowerCase().includes(q) ||
        (t.collectionPoint?.address || '').toLowerCase().includes(q)
    );
  }
  if (filters.pickupArea) {
    const area = filters.pickupArea.toLowerCase();
    tasks = tasks.filter(
      (t) =>
        (t.collectionPoint?.name || '').toLowerCase().includes(area) ||
        (t.collectionPoint?.address || '').toLowerCase().includes(area)
    );
  }
  if (filters.destinationArea) {
    const area = filters.destinationArea.toLowerCase();
    tasks = tasks.filter(
      (t) =>
        t.destinationShelter.name.toLowerCase().includes(area) ||
        t.destinationShelter.address.toLowerCase().includes(area)
    );
  }
  if (filters.minQuantity !== undefined) {
    tasks = tasks.filter((t) => t.allocatedQuantity >= filters.minQuantity);
  }
  if (filters.maxQuantity !== undefined) {
    tasks = tasks.filter((t) => t.allocatedQuantity <= filters.maxQuantity);
  }
  if (filters.maxDistanceKm !== undefined && originCoords) {
    tasks = tasks.filter(
      (t) => t.pickupDistanceKm !== undefined && t.pickupDistanceKm <= filters.maxDistanceKm
    );
  }

  if (filters.sortBy === 'nearest_pickup' && originCoords) {
    tasks.sort((a, b) => (a.pickupDistanceKm ?? Infinity) - (b.pickupDistanceKm ?? Infinity));
  } else if (filters.sortBy === 'shortest_route') {
    tasks.sort((a, b) => (a.routeDistanceKm ?? Infinity) - (b.routeDistanceKm ?? Infinity));
  } else {
    tasks.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  return { tasks, total: tasks.length };
};

export const searchDeliveryTasks = async (filters) => getAvailableTasks(filters);
export const filterDeliveryTasks = async (filters) => getAvailableTasks(filters);

export const getRecommendedTasks = async (volunteerId, limit = 5) => {
  const settings = await findVolunteerSettings(volunteerId);
  const { tasks } = await getAvailableTasks({ sortBy: 'shortest_route' });
  const preferredAreas = (settings.preferredServiceAreas || []).map((a) => a.toLowerCase());

  const filtered =
    preferredAreas.length > 0
      ? tasks.filter((t) =>
          preferredAreas.some(
            (area) =>
              (t.collectionPoint?.address || '').toLowerCase().includes(area) ||
              t.destinationShelter.address.toLowerCase().includes(area)
          )
        )
      : tasks;

  return (filtered.length > 0 ? filtered : tasks).slice(0, limit);
};

export const getRecentVolunteerActivity = async (volunteerId, limit = 10) => {
  return findVolunteerEventsByVolunteerId(volunteerId, { limit });
};

export const getVolunteerDashboard = async (volunteerId) => {
  const [statistics, settings, activeDeliveriesResult, recommendedTasks, recentActivity] =
    await Promise.all([
      getVolunteerStatistics(volunteerId),
      findVolunteerSettings(volunteerId),
      getMyActiveDeliveries(volunteerId),
      getRecommendedTasks(volunteerId, 5),
      getRecentVolunteerActivity(volunteerId, 10),
    ]);

  return {
    statistics,
    availability: settings.availability,
    currentActiveDelivery: activeDeliveriesResult.deliveries[0] || null,
    recommendedTasks,
    recentActivity,
  };
};

export const getDeliveryDetails = async (volunteerId, deliveryId) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }

  const isAssignedToCaller = task.volunteerId === volunteerId;
  const isAvailable = !task.volunteerId && UNASSIGNED_STATUSES.has(task.status);

  if (!isAssignedToCaller && !isAvailable) {
    throw new ApiError(403, 'Access denied: this delivery is assigned to another volunteer');
  }

  return formatTaskView(task, { includeContacts: isAssignedToCaller });
};

const COMPLETED_PRIORITY_STATUSES = new Set([
  'COMPLETED',
  DELIVERY_TASK_STATUSES.RECEIPT_CONFIRMED,
]);

const pendingAcceptanceBatches = new Map();
const PRIORITY_CONTENTION_WINDOW_MS = 150;

/**
 * Computes verified Volunteer priority from actual historical delivery records.
 * Excludes cancelled, rejected, failed, returned, or incomplete deliveries.
 */
export const evaluateVolunteerPriority = async (volunteerId, itemCategory, requestedAtMs = Date.now()) => {
  const allTasks = await findAllDeliveryTasks();
  const completed = allTasks.filter(
    (t) =>
      t.volunteerId === volunteerId &&
      COMPLETED_PRIORITY_STATUSES.has(t.status) &&
      !t.cancelledAt &&
      !t.returnedQuantity
  );
  const targetCategory = (itemCategory || '').toUpperCase();
  const sameCategoryCompletedCount = completed.filter(
    (t) => (t.itemCategory || '').toUpperCase() === targetCategory
  ).length;
  const totalCompletedCount = completed.length;

  return {
    volunteerId,
    sameCategoryCompletedCount,
    totalCompletedCount,
    requestedAtMs,
    requestedAt: new Date(requestedAtMs).toISOString(),
  };
};

const comparePriorityCandidates = (a, b) => {
  if (b.priority.sameCategoryCompletedCount !== a.priority.sameCategoryCompletedCount) {
    return b.priority.sameCategoryCompletedCount - a.priority.sameCategoryCompletedCount;
  }
  if (b.priority.totalCompletedCount !== a.priority.totalCompletedCount) {
    return b.priority.totalCompletedCount - a.priority.totalCompletedCount;
  }
  if (a.priority.requestedAtMs !== b.priority.requestedAtMs) {
    return a.priority.requestedAtMs - b.priority.requestedAtMs;
  }
  return a.volunteer.userId.localeCompare(b.volunteer.userId);
};

export const getVolunteerShelters = async ({ latitude, longitude } = {}) => {
  const [sheltersRaw, allRequests] = await Promise.all([
    findAllUsers({ role: 'SHELTER', approvalStatus: 'APPROVED', accountStatus: 'ACTIVE' }),
    findAllShelterRequests(),
  ]);
  const shelters = Array.isArray(sheltersRaw) ? sheltersRaw : sheltersRaw?.users || [];

  const activeStatuses = new Set([
    SHELTER_REQUEST_STATUSES.OPEN,
    SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED,
  ]);
  const hasOrigin = typeof latitude === 'number' && Number.isFinite(latitude) && typeof longitude === 'number' && Number.isFinite(longitude);

  const requestsByShelter = new Map();
  for (const req of allRequests) {
    if (!activeStatuses.has(req.status)) continue;
    const remainingQuantity = Math.max(0, (req.quantityRequired ?? 0) - (req.receivedQuantity ?? 0) - (req.committedQuantity ?? 0));
    if (remainingQuantity <= 0) continue;
    if (!requestsByShelter.has(req.shelterId)) {
      requestsByShelter.set(req.shelterId, []);
    }
    requestsByShelter.get(req.shelterId).push({
      requestId: req.requestId,
      itemCategory: req.itemCategory,
      itemName: req.itemName,
      quantityRequired: req.quantityRequired,
      receivedQuantity: req.receivedQuantity ?? 0,
      committedQuantity: req.committedQuantity ?? 0,
      remainingQuantity,
      priority: req.priority || 'NORMAL',
      status: req.status,
      requiredByDate: req.requiredByDate ?? null,
      receivingLocation: req.receivingLocation ? { ...req.receivingLocation } : null,
      createdAt: req.createdAt,
    });
  }

  const result = shelters
    .filter((s) => requestsByShelter.has(s.userId))
    .map((s) => {
      const requirements = requestsByShelter.get(s.userId) || [];
      const firstLoc = requirements.find((r) => r.receivingLocation?.latitude != null)?.receivingLocation;
      const lat = s.latitude ?? firstLoc?.latitude ?? null;
      const lng = s.longitude ?? firstLoc?.longitude ?? null;
      const distanceKm =
        hasOrigin && lat != null && lng != null
          ? calculateDistanceKm(latitude, longitude, lat, lng)
          : null;
      const totalRemainingNeed = requirements.reduce((sum, r) => sum + r.remainingQuantity, 0);

      return {
        shelterId: s.userId,
        shelterName: s.fullName,
        isVerifiedNGO: Boolean(s.isVerifiedNGO ?? s.approvalStatus === 'APPROVED'),
        address: s.address || firstLoc?.address || '',
        city: s.city || '',
        state: s.state || '',
        latitude: lat,
        longitude: lng,
        distanceKm,
        activeNeedsCount: requirements.length,
        totalRemainingNeed,
        requirements,
      };
    });

  result.sort((a, b) => {
    if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
    return b.totalRemainingNeed - a.totalRemainingNeed;
  });

  return { shelters: result, total: result.length };
};

export const acceptDelivery = async (volunteer, deliveryId, { scheduledPickupAt = null } = {}) => {
  const requestedAtMs = Date.now();

  const assignmentOutcome = await new Promise((resolve, reject) => {
    let batch = pendingAcceptanceBatches.get(deliveryId);
    if (!batch) {
      batch = { candidates: [] };
      pendingAcceptanceBatches.set(deliveryId, batch);
      setTimeout(async () => {
        pendingAcceptanceBatches.delete(deliveryId);

        const existing = await findDeliveryTaskById(deliveryId);
        if (!existing) {
          for (const c of batch.candidates) {
            c.reject(new ApiError(404, 'Delivery task not found'));
          }
          return;
        }
        if (existing.volunteerId || !UNASSIGNED_STATUSES.has(existing.status)) {
          for (const c of batch.candidates) {
            c.reject(new ApiError(409, ALREADY_ACCEPTED_MESSAGE));
          }
          return;
        }

        const evaluated = await Promise.all(
          batch.candidates.map(async (c) => {
            try {
              const settings = await findVolunteerSettings(c.volunteer.userId);
              if (settings.availability !== 'AVAILABLE') {
                c.reject(
                  new ApiError(
                    409,
                    'You are currently marked UNAVAILABLE. Switch availability to AVAILABLE to accept tasks.'
                  )
                );
                return null;
              }
              const priority = await evaluateVolunteerPriority(
                c.volunteer.userId,
                existing.itemCategory,
                c.requestedAtMs
              );
              return { ...c, priority };
            } catch (err) {
              c.reject(err);
              return null;
            }
          })
        );

        const sorted = evaluated.filter(Boolean).sort(comparePriorityCandidates);
        let winnerResult = null;
        let winnerCandidate = null;

        for (const candidate of sorted) {
          if (winnerResult) {
            candidate.reject(new ApiError(409, ALREADY_ACCEPTED_MESSAGE));
            continue;
          }
          try {
            const route = await planRoadRoute(existing.pickupLocation, existing.receivingLocation, 1);
            const atomicRes = await acceptDeliveryTaskAtomically({
              deliveryId,
              volunteerId: candidate.volunteer.userId,
              volunteerName: candidate.volunteer.fullName,
              route,
              nextStatus: 'VOLUNTEER_ASSIGNED',
              note: `Volunteer ${candidate.volunteer.fullName} accepted delivery task (priority: ${candidate.priority.sameCategoryCompletedCount} same-category, ${candidate.priority.totalCompletedCount} total)`,
              scheduledPickupAt: candidate.scheduledPickupAt,
              assignmentPriority: {
                sameCategoryCompletedCount: candidate.priority.sameCategoryCompletedCount,
                totalCompletedCount: candidate.priority.totalCompletedCount,
                requestedAt: candidate.priority.requestedAt,
                candidateCount: sorted.length,
              },
            });

            if (atomicRes.errorCode === 'ALREADY_ACCEPTED') {
              candidate.reject(new ApiError(409, ALREADY_ACCEPTED_MESSAGE));
            } else if (atomicRes.errorCode === 'NOT_FOUND') {
              candidate.reject(new ApiError(404, 'Delivery task not found'));
            } else {
              winnerResult = atomicRes;
              winnerCandidate = candidate;
            }
          } catch (err) {
            candidate.reject(err);
          }
        }

        if (winnerCandidate && winnerResult) {
          try {
            await createAuditLog({
              adminId: 'SYSTEM_PRIORITY_ARBITER',
              targetUserId: winnerCandidate.volunteer.userId,
              action: 'VOLUNTEER_PRIORITY_ASSIGNMENT',
              previousStatus: 'WAITING_VOLUNTEER',
              newStatus: 'VOLUNTEER_ASSIGNED',
              details: {
                deliveryId,
                itemCategory: existing.itemCategory,
                candidateCount: sorted.length,
                criteria: [
                  'sameCategoryCompletedCount',
                  'totalCompletedCount',
                  'earliestAcceptedRequestAt',
                ],
                winnerPriority: {
                  sameCategoryCompletedCount: winnerCandidate.priority.sameCategoryCompletedCount,
                  totalCompletedCount: winnerCandidate.priority.totalCompletedCount,
                  requestedAt: winnerCandidate.priority.requestedAt,
                },
              },
            });
          } catch {
            // Non-blocking audit log
          }
          winnerCandidate.resolve(winnerResult);
        }
      }, PRIORITY_CONTENTION_WINDOW_MS);
    }
    batch.candidates.push({ volunteer, scheduledPickupAt, requestedAtMs, resolve, reject });
  });

  const result = assignmentOutcome;

  await createVolunteerEvent({
    volunteerId: volunteer.userId,
    deliveryId,
    eventType: 'TASK_ACCEPTED',
    message: `Accepted delivery task for ${result.deliveryTask.quantity} ${result.deliveryTask.unit} of ${result.deliveryTask.itemName}.`,
  });

  await createVolunteerNotification({
    volunteerId: volunteer.userId,
    category: 'TASK_ACCEPTED',
    message: `You accepted delivery ${deliveryId}. Head to the Collection Point for pickup.`,
    relatedDeliveryId: deliveryId,
    eventKey: `TASK_ACCEPTED:${deliveryId}:${volunteer.userId}`,
  });

  if (result.deliveryTask?.shelterId) {
    await createShelterNotification({
      shelterId: result.deliveryTask.shelterId,
      category: 'VOLUNTEER_ASSIGNED',
      message: `Volunteer ${volunteer.fullName} accepted delivery ${deliveryId} (${result.deliveryTask.quantity} ${result.deliveryTask.unit} of ${result.deliveryTask.itemName}).`,
      relatedDeliveryId: deliveryId,
      relatedDonationId: result.deliveryTask.donationId ?? null,
      relatedRequestId: result.deliveryTask.requestId ?? null,
    });
  }

  if (result.deliveryTask?.donationId) {
    const donation = await findDonationById(result.deliveryTask.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'PICKUP',
        title: 'Volunteer assigned to your donation',
        message: `${volunteer.fullName} has been assigned to deliver your ${donation.title}.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `VOLUNTEER_ASSIGNED:${deliveryId}:${volunteer.userId}`,
      });
    }
  }

  return formatTaskView(result.deliveryTask, { includeContacts: true });
};

export const getPickupDetails = async (volunteerId, deliveryId) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }
  if (task.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can view pickup details');
  }

  return {
    deliveryId: task.deliveryId,
    donationId: task.donationId,
    itemName: task.itemName,
    allocatedQuantity: task.quantity,
    collectedQuantity: task.collectedQuantity ?? null,
    unit: task.unit,
    collectionPoint: task.pickupLocation,
    deliveryStatus: normalizeToVolunteerStatus(task.status),
    pickupConfirmed: Boolean(task.pickedUpAt),
    pickedUpAt: task.pickedUpAt ?? null,
  };
};

export const confirmPickup = async (
  volunteerId,
  deliveryId,
  { collectedQuantity, note }
) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }
  if (task.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can confirm pickup');
  }
  if (!PICKUP_ELIGIBLE_STATUSES.has(task.status)) {
    throw new ApiError(
      409,
      `Pickup cannot be confirmed when delivery status is ${normalizeToVolunteerStatus(task.status)}`
    );
  }
  if (collectedQuantity > task.quantity) {
    throw new ApiError(
      400,
      `collectedQuantity (${collectedQuantity}) cannot exceed allocatedQuantity (${task.quantity})`
    );
  }

  const now = new Date().toISOString();
  const updated = await updateDeliveryTaskRecord(deliveryId, {
    status: 'PICKED_UP',
    collectedQuantity,
    pickedUpAt: now,
    timeline: [
      ...task.timeline,
      {
        status: 'PICKED_UP',
        actorId: volunteerId,
        note: note || `Confirmed pickup of ${collectedQuantity} ${task.unit}`,
        timestamp: now,
      },
    ],
  });

  await createVolunteerEvent({
    volunteerId,
    deliveryId,
    eventType: 'PICKUP_CONFIRMED',
    message: `Collected ${collectedQuantity} ${task.unit} of ${task.itemName} from Collection Point.`,
  });

  await createVolunteerNotification({
    volunteerId,
    category: 'PICKUP_CONFIRMED',
    message: `Pickup confirmed for ${collectedQuantity} ${task.unit}. Proceed to destination shelter.`,
    relatedDeliveryId: deliveryId,
    eventKey: `PICKUP_CONFIRMED:${deliveryId}`,
  });

  if (updated?.shelterId) {
    await createShelterNotification({
      shelterId: updated.shelterId,
      category: 'PICKUP_CONFIRMED',
      message: `Volunteer collected ${collectedQuantity} ${task.unit} of ${task.itemName} and is preparing for delivery.`,
      relatedDeliveryId: deliveryId,
      relatedDonationId: updated.donationId ?? null,
      relatedRequestId: updated.requestId ?? null,
    });
  }

  if (updated?.donationId) {
    const donation = await findDonationById(updated.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'PICKUP',
        title: 'Items collected by volunteer',
        message: `Your donation (${collectedQuantity} ${task.unit} of ${task.itemName}) has been collected and is on its way to the shelter.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `PICKUP_CONFIRMED:${deliveryId}`,
      });
    }
  }

  return formatTaskView(updated, { includeContacts: true });
};

export const getMyDeliveries = async (volunteerId) => {
  const allTasks = await findAllDeliveryTasks();
  const mine = allTasks.filter((t) => t.volunteerId === volunteerId);
  const deliveries = await Promise.all(
    mine.map((t) => formatTaskView(t, { includeContacts: true }))
  );
  return { deliveries, total: deliveries.length };
};

export const getMyActiveDeliveries = async (volunteerId) => {
  const { deliveries } = await getMyDeliveries(volunteerId);
  const active = deliveries.filter((d) => ACTIVE_TASK_STATUSES.has(d.deliveryStatus));
  return { deliveries: active, total: active.length };
};

export const getVolunteerDeliveryHistory = async (volunteerId) => {
  const { deliveries } = await getMyDeliveries(volunteerId);
  const history = deliveries.filter((d) => !ACTIVE_TASK_STATUSES.has(d.deliveryStatus));
  return { deliveries: history, total: history.length };
};

export const updateDeliveryStatus = async (
  volunteerId,
  deliveryId,
  { status, note }
) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }
  if (task.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can update status');
  }

  if (task.status === 'CANCELLED') {
    throw new ApiError(
      409,
      'Cannot update or complete a delivery that was cancelled by the shelter'
    );
  }

  if (status === 'DELIVERED' && !task.pickedUpAt) {
    throw new ApiError(
      409,
      'Cannot mark delivery as DELIVERED before pickup confirmation'
    );
  }

  const allowedNext = VALID_TRANSITIONS[task.status] || [];
  if (!allowedNext.includes(status)) {
    throw new ApiError(
      409,
      `Invalid delivery status transition from ${normalizeToVolunteerStatus(task.status)} to ${status}`
    );
  }

  const now = new Date().toISOString();
  const updated = await updateDeliveryTaskRecord(
    deliveryId,
    {
      status,
      ...(status === 'DELIVERED' ? { deliveredAt: now } : {}),
      timeline: [
        ...task.timeline,
        {
          status,
          actorId: volunteerId,
          note: note ?? null,
          timestamp: now,
        },
      ],
    },
    { expectedNotStatuses: ['CANCELLED', 'DELIVERED', 'COMPLETED'] }
  );

  if (!updated) {
    throw new ApiError(409, 'Delivery status changed concurrently and can no longer be updated');
  }

  await createVolunteerEvent({
    volunteerId,
    deliveryId,
    eventType: 'STATUS_UPDATED',
    message: `Delivery status updated to ${status}.`,
  });

  if (status === 'EN_ROUTE_TO_PICKUP' && updated?.donationId) {
    const donation = await findDonationById(updated.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'PICKUP',
        title: 'Volunteer is on the way to collect',
        message: `Volunteer is heading to your pickup location for ${updated.itemName}.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `COLLECTION_STARTED:${deliveryId}`,
      });
    }
  }

  if (status === 'IN_TRANSIT') {
    if (updated?.shelterId) {
      await createShelterNotification({
        shelterId: updated.shelterId,
        category: 'DELIVERY_STARTED',
        message: `Delivery ${deliveryId} (${updated.quantity} ${updated.unit} of ${updated.itemName}) is now in transit to your shelter.`,
        relatedDeliveryId: deliveryId,
        relatedDonationId: updated.donationId ?? null,
        relatedRequestId: updated.requestId ?? null,
      });
    }
    if (updated?.donationId) {
      const donation = await findDonationById(updated.donationId);
      if (donation?.donorId) {
        await createDonorNotification({
          donorId: donation.donorId,
          category: 'DELIVERY',
          title: 'Delivery in transit to shelter',
          message: `Your donation (${updated.quantity} ${updated.unit} of ${updated.itemName}) is in transit to the shelter.`,
          relatedDonationId: donation.donationId,
          relatedMatchId: deliveryId,
          eventKey: `DELIVERY_STARTED:${deliveryId}`,
        });
      }
    }
  }

  if (status === 'DELIVERED' && updated?.donationId) {
    const donation = await findDonationById(updated.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'DELIVERY',
        title: 'Donation delivered to shelter',
        message: `Your donation (${updated.quantity} ${updated.unit} of ${updated.itemName}) has been delivered to the shelter.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `DELIVERY_COMPLETED:${deliveryId}`,
      });
    }
  }

  return formatTaskView(updated, { includeContacts: true });
};

export const getVolunteerProfile = async (volunteerId) => {
  const user = await findUserById(volunteerId);
  if (!user) {
    throw new ApiError(404, 'Volunteer profile not found');
  }
  const settings = await findVolunteerSettings(volunteerId);
  const { verificationDocument: _hidden, ...safeUser } = sanitizeUser(user);

  return {
    ...safeUser,
    ...settings,
    verificationStatus: safeUser.approvalStatus || 'PENDING',
  };
};

export const updateVolunteerProfile = async (volunteerId, updates) => {
  const userUpdates = {};
  if (updates.fullName !== undefined) userUpdates.fullName = updates.fullName;
  if (updates.phone !== undefined) userUpdates.phone = updates.phone;
  if (Object.keys(userUpdates).length > 0) {
    await updateUserById(volunteerId, userUpdates);
  }
  if (updates.profileImageUrl !== undefined) {
    await upsertVolunteerSettings(volunteerId, {
      profileImageUrl: updates.profileImageUrl,
    });
  }
  return getVolunteerProfile(volunteerId);
};

export const updateVolunteerAvailability = async (volunteerId, { availability }) => {
  // Becoming UNAVAILABLE never cancels already accepted deliveries.
  await upsertVolunteerSettings(volunteerId, { availability });
  await createVolunteerEvent({
    volunteerId,
    eventType: 'AVAILABILITY_CHANGED',
    message: `Availability changed to ${availability}.`,
  });
  return getVolunteerProfile(volunteerId);
};

export const updateVolunteerPreferences = async (volunteerId, updates) => {
  await upsertVolunteerSettings(volunteerId, updates);
  return getVolunteerProfile(volunteerId);
};

export const getVolunteerNotifications = async (volunteerId, filters = {}) => {
  const notifications = await findVolunteerNotificationsById(volunteerId, filters);
  return {
    notifications,
    total: notifications.length,
    unreadCount: notifications.filter((n) => !n.isRead).length,
  };
};

export const markVolunteerNotificationRead = async (volunteerId, notificationId) => {
  const n = await findVolunteerNotificationById(notificationId);
  if (!n) {
    throw new ApiError(404, 'Notification not found');
  }
  if (n.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: you do not own this notification');
  }
  return markVolunteerNotificationReadById(notificationId);
};

export const markAllVolunteerNotificationsRead = async (volunteerId) => {
  const updatedCount = await markAllVolunteerNotificationsReadById(volunteerId);
  return { updatedCount };
};

const STALE_LOCATION_MS = 5 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export const calculateRouteProgress = (originalRoute, currentCoords) => {
  return calculateRouteProgressPercent(originalRoute, currentCoords);
};

export const calculateETA = (route, routeProgressPercent = 0) => {
  if (!route || typeof route.estimatedMinutes !== 'number') {
    return null;
  }
  const remainingFraction = Math.max(0, 1 - routeProgressPercent / 100);
  const remainingMinutes = Math.max(1, Math.round(route.estimatedMinutes * remainingFraction));
  return {
    remainingMinutes,
    eta: new Date(Date.now() + remainingMinutes * 60 * 1000).toISOString(),
  };
};

const getAuthorizedTrackingDelivery = async (user, deliveryId) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }
  if (user.role === 'VOLUNTEER' && task.volunteerId !== user.userId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can access tracking');
  }
  if (user.role === 'SHELTER' && task.shelterId !== user.userId) {
    throw new ApiError(403, 'Access denied: delivery belongs to another shelter');
  }
  return task;
};

/**
 * STAGE 3: Validates and records live volunteer coordinates, computes progress against
 * the original planned road route, updates ETA, and broadcasts via WebSocket emitter.
 */
export const updateVolunteerLocation = async (
  volunteerId,
  deliveryId,
  { latitude, longitude, timestamp, routeProgressPercent }
) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }
  if (task.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can publish location updates');
  }

  const normalizedStatus = normalizeToVolunteerStatus(task.status);
  if (!ACTIVE_TASK_STATUSES.has(task.status) && !ACTIVE_TASK_STATUSES.has(normalizedStatus)) {
    throw new ApiError(
      409,
      `Live tracking is only active for active deliveries (current status: ${normalizedStatus})`
    );
  }

  const settings = await findVolunteerSettings(volunteerId);
  if (!settings.locationSharingEnabled) {
    throw new ApiError(
      403,
      'Location sharing is disabled in volunteer preferences. Enable it before sending location updates.'
    );
  }

  const updateTimeMs = timestamp ? Date.parse(timestamp) : Date.now();
  if (updateTimeMs > Date.now() + MAX_FUTURE_SKEW_MS) {
    throw new ApiError(400, 'Location timestamp cannot be far in the future');
  }
  if (task.lastLocationUpdatedAt && updateTimeMs < Date.parse(task.lastLocationUpdatedAt)) {
    throw new ApiError(409, 'Stale location update rejected: timestamp is older than latest update');
  }

  const isoTimestamp = new Date(updateTimeMs).toISOString();
  const baseRoute = task.originalRoute || task.route;
  const computedProgress =
    routeProgressPercent !== undefined
      ? routeProgressPercent
      : calculateRouteProgress(baseRoute, { latitude, longitude });

  // Preserve original route progress (never reset below previous value)
  const nextProgress =
    computedProgress !== null
      ? Math.max(task.routeProgressPercent || 0, computedProgress)
      : task.routeProgressPercent || 0;

  // Sticky halfway lock: once route progress reaches >= 50%, never unlock
  const halfwayReached = Boolean(task.halfwayReached) || nextProgress >= 50;
  const halfwayReachedAt =
    task.halfwayReachedAt || (halfwayReached ? isoTimestamp : null);

  const etaInfo = calculateETA(task.route || baseRoute, nextProgress);
  const liveLocation = {
    latitude,
    longitude,
    updatedAt: isoTimestamp,
    volunteerId,
  };

  const history = Array.isArray(task.locationHistory) ? task.locationHistory : [];
  const nextHistory = [...history, { latitude, longitude, updatedAt: isoTimestamp }].slice(-100);

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    liveLocation,
    lastLocationUpdatedAt: isoTimestamp,
    routeProgressPercent: nextProgress,
    halfwayReached,
    halfwayReachedAt,
    estimatedArrival: etaInfo?.eta ?? task.route?.eta ?? null,
    remainingMinutes: etaInfo?.remainingMinutes ?? null,
    locationHistory: nextHistory,
  });

  broadcastDeliveryLocation({
    deliveryId,
    shelterId: updated.shelterId,
    location: liveLocation,
  });

  return {
    deliveryId: updated.deliveryId,
    deliveryStatus: normalizeToVolunteerStatus(updated.status),
    liveLocation: {
      latitude: liveLocation.latitude,
      longitude: liveLocation.longitude,
      updatedAt: liveLocation.updatedAt,
    },
    routeProgressPercent: updated.routeProgressPercent,
    remainingMinutes: updated.remainingMinutes,
    eta: updated.estimatedArrival,
  };
};

export const getDeliveryTracking = async (user, deliveryId) => {
  const task = await getAuthorizedTrackingDelivery(user, deliveryId);
  const isStale = task.lastLocationUpdatedAt
    ? Date.now() - Date.parse(task.lastLocationUpdatedAt) > STALE_LOCATION_MS
    : true;
  const etaInfo = calculateETA(
    task.route || task.originalRoute,
    task.routeProgressPercent || 0
  );

  return {
    deliveryId: task.deliveryId,
    deliveryStatus: normalizeToVolunteerStatus(task.status),
    liveLocation: task.liveLocation
      ? {
          latitude: task.liveLocation.latitude,
          longitude: task.liveLocation.longitude,
          updatedAt: task.liveLocation.updatedAt,
        }
      : null,
    lastLocationUpdatedAt: task.lastLocationUpdatedAt ?? null,
    isStale,
    routeProgressPercent: task.routeProgressPercent || 0,
    remainingMinutes: etaInfo?.remainingMinutes ?? null,
    eta: etaInfo?.eta ?? task.route?.eta ?? null,
    route: task.route ?? null,
    originalRoute: task.originalRoute ?? null,
    locationHistory: task.locationHistory || [],
  };
};

export const getLatestVolunteerLocation = async (user, deliveryId) => {
  const task = await getAuthorizedTrackingDelivery(user, deliveryId);
  const isStale = task.lastLocationUpdatedAt
    ? Date.now() - Date.parse(task.lastLocationUpdatedAt) > STALE_LOCATION_MS
    : true;

  return {
    deliveryId: task.deliveryId,
    location: task.liveLocation
      ? {
          latitude: task.liveLocation.latitude,
          longitude: task.liveLocation.longitude,
          updatedAt: task.liveLocation.updatedAt,
        }
      : null,
    isStale,
    routeProgressPercent: task.routeProgressPercent || 0,
  };
};

export const acknowledgeDeliveryChange = async (volunteerId, deliveryId, { note } = {}) => {
  const task = await findDeliveryTaskById(deliveryId);
  if (!task) {
    throw new ApiError(404, 'Delivery task not found');
  }
  if (task.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can acknowledge changes');
  }

  const now = new Date().toISOString();
  const updated = await updateDeliveryTaskRecord(deliveryId, {
    volunteerAcknowledgedChange: true,
    volunteerAcknowledgedAt: now,
    ...(!task.pickedUpAt ? { requiresVolunteerResolution: false } : {}),
    timeline: [
      ...(task.timeline || []),
      {
        status: task.status,
        actorId: volunteerId,
        note: note || 'Volunteer acknowledged shelter requirement change',
        timestamp: now,
      },
    ],
  });

  await createVolunteerEvent({
    volunteerId,
    deliveryId,
    eventType: 'CHANGE_ACKNOWLEDGED',
    message: 'Acknowledged shelter delivery requirement change.',
  });

  return formatTaskView(updated, { includeContacts: true });
};

export const getRouteDetails = async (user, deliveryId, volunteerCoords = null) => {
  const task = await getAuthorizedTrackingDelivery(user, deliveryId);
  const currentOrigin =
    volunteerCoords &&
    typeof volunteerCoords.latitude === 'number' &&
    typeof volunteerCoords.longitude === 'number'
      ? volunteerCoords
      : task.liveLocation || null;

  const isReturnStage =
    task.status === 'RETURN_PENDING' || task.status === 'RETURNING_TO_COLLECTION_POINT';
  const isStageA = !task.pickedUpAt && !isReturnStage;

  let stage = 'TO_SHELTER';
  let activeRoute = null;

  if (isReturnStage) {
    stage = 'RETURN';
    activeRoute =
      task.returnRoute ||
      (await planRoadRoute(
        currentOrigin || task.receivingLocation,
        task.pickupLocation,
        ((task.route && task.route.version) || 1) + 1
      ));
  } else if (isStageA) {
    stage = 'TO_PICKUP';
    if (currentOrigin && task.pickupLocation) {
      activeRoute = await planRoadRoute(currentOrigin, task.pickupLocation, 1);
    } else {
      activeRoute =
        task.route ||
        (task.pickupLocation && task.receivingLocation
          ? await planRoadRoute(task.pickupLocation, task.receivingLocation, 1)
          : null);
    }
  } else {
    stage = 'TO_SHELTER';
    if (currentOrigin && task.receivingLocation) {
      activeRoute = await planRoadRoute(
        currentOrigin,
        task.receivingLocation,
        ((task.route && task.route.version) || 1)
      );
    } else {
      activeRoute =
        task.route ||
        (task.pickupLocation && task.receivingLocation
          ? await planRoadRoute(task.pickupLocation, task.receivingLocation, 1)
          : null);
    }
  }

  return {
    deliveryId: task.deliveryId,
    stage,
    route: activeRoute,
    originalRoute: task.originalRoute ?? task.route ?? activeRoute,
    routeProgressPercent: task.routeProgressPercent || 0,
    provider: activeRoute?.provider ?? null,
    isLiveRoute: activeRoute?.isLiveRoute ?? false,
    fallbackReason: activeRoute?.fallbackReason ?? null,
  };
};
