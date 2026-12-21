import { randomUUID } from 'node:crypto';
import {
  CLAIM_STATUSES,
  SHELTER_REQUEST_STATUSES,
  findAllShelterRequests,
  findShelterRequestById,
  updateShelterRequestRecord,
  findClaimById,
  updateClaimRecord,
  cancelClaimAtomically,
  findDeliveryTaskById,
  createDeliveryTaskRecord,
  updateDeliveryTaskRecord,
  splitPartialDeliveryAtomically,
  createShelterNotification,
} from '../repositories/shelter.repository.js';
import {
  findDonationById,
  releaseDonationReservation,
  createDonorNotification,
} from '../repositories/donation.repository.js';
import { env } from '../config/env.js';
import { findUserById } from '../repositories/user.repository.js';
import {
  createVolunteerEvent,
  createVolunteerNotification,
} from '../repositories/volunteer.repository.js';
import { planRoadRoute } from '../utils/routeService.js';
import { ApiError } from '../utils/apiResponse.js';

const calculateDistanceKm = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
};

const getDeliveryOrThrow = async (deliveryId) => {
  const delivery = await findDeliveryTaskById(deliveryId);
  if (!delivery) {
    throw new ApiError(404, 'Delivery task not found');
  }
  return delivery;
};

/**
 * Shared Shelter cancellation handler.
 * - Before pickup: cancels claim & delivery and releases reserved stock.
 * - After pickup: preserves physical custody (does NOT release stock back to available pool)
 *   and flags delivery for reassignment or return to Collection Point.
 */
export const handleShelterClaimCancellation = async ({
  shelterId,
  claimId,
  reason = null,
}) => {
  const claim = await findClaimById(claimId);
  if (!claim) {
    throw new ApiError(404, 'Claim not found');
  }
  if (claim.shelterId !== shelterId) {
    throw new ApiError(403, 'Access denied: you do not own this claim');
  }

  const delivery = await getDeliveryOrThrow(claim.deliveryId);
  const hasPickedUp = Boolean(delivery.pickedUpAt);
  const physicalQtyHeld = hasPickedUp
    ? delivery.collectedQuantity ?? delivery.quantity
    : 0;
  const now = new Date().toISOString();

  if (!hasPickedUp) {
    // Allow pre-pickup cancellation whether a volunteer has accepted or not.
    await updateClaimRecord(claimId, {
      status: CLAIM_STATUSES.CANCELLED,
      cancellationReason: reason || 'Shelter cancelled claim prior to pickup',
    });

    const request = await findShelterRequestById(claim.requestId);
    if (request) {
      await updateShelterRequestRecord(request.requestId, {
        committedQuantity: Math.max(0, request.committedQuantity - claim.quantity),
        claims: request.claims.map((c) =>
          c.claimId === claimId ? { ...c, status: CLAIM_STATUSES.CANCELLED } : c
        ),
        deliveries: request.deliveries.map((d) =>
          d.deliveryId === delivery.deliveryId ? { ...d, status: 'CANCELLED' } : d
        ),
        timeline: [
          ...request.timeline,
          {
            action: 'CLAIM_CANCELLED',
            previousStatus: request.status,
            newStatus: request.status,
            actorId: shelterId,
            note: reason || `Released ${claim.quantity} ${claim.unit} back to donation stock`,
            timestamp: now,
          },
        ],
      });
    }

    const updatedDelivery = await updateDeliveryTaskRecord(delivery.deliveryId, {
      status: 'CANCELLED',
      timeline: [
        ...delivery.timeline,
        {
          status: 'CANCELLED',
          actorId: shelterId,
          note: reason || 'Shelter cancelled claim prior to pickup',
          timestamp: now,
        },
      ],
    });

  if (delivery.volunteerId) {
      await createVolunteerNotification({
        volunteerId: delivery.volunteerId,
        category: 'CLAIM_CANCELLED',
        message: `Shelter cancelled delivery ${delivery.deliveryId} before pickup.`,
        relatedDeliveryId: delivery.deliveryId,
      });
      await createVolunteerEvent({
        volunteerId: delivery.volunteerId,
        deliveryId: delivery.deliveryId,
        eventType: 'SHELTER_CANCELLED_BEFORE_PICKUP',
        message: 'Shelter cancelled claim before pickup; no physical custody held.',
      });
    }

    return {
      outcome: 'CANCELLED_AND_RELEASED',
      pickedUp: false,
      physicalQuantityHeld: 0,
      stockReleased: true,
      claim: await findClaimById(claimId),
      delivery: updatedDelivery,
    };
  }

  // Pickup already occurred -> keep claim reserved (CONFIRMED) so stock is NOT released
  // back to available donation pool until reassigned or physically returned!
  await updateClaimRecord(claimId, {
    custodyStatus: 'HELD_BY_VOLUNTEER',
    cancellationPendingDisposition: true,
    cancellationReason: reason || 'Shelter cancelled after pickup; custody retained',
  });

  const request = await findShelterRequestById(claim.requestId);
  if (request) {
    await updateShelterRequestRecord(request.requestId, {
      committedQuantity: Math.max(0, request.committedQuantity - claim.quantity),
      timeline: [
        ...request.timeline,
        {
          action: 'CLAIM_CANCELLED_POST_PICKUP',
          previousStatus: request.status,
          newStatus: request.status,
          actorId: shelterId,
          note: `Post-pickup cancellation; ${physicalQtyHeld} ${delivery.unit} held by volunteer for reassignment or return`,
          timestamp: now,
        },
      ],
    });
  }

  const updatedDelivery = await updateDeliveryTaskRecord(delivery.deliveryId, {
    status: 'REROUTE_PENDING',
    physicalCustodyStatus: 'HELD_BY_VOLUNTEER',
    physicalQuantityHeld: physicalQtyHeld,
    requiresDisposition: true,
    timeline: [
      ...delivery.timeline,
      {
        status: 'REROUTE_PENDING',
        actorId: shelterId,
        note: `Shelter cancelled after pickup. ${physicalQtyHeld} ${delivery.unit} remain in volunteer custody.`,
        timestamp: now,
      },
    ],
  });

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'REASSIGNMENT_REQUIRED',
      message: `Original shelter cancelled after pickup. Choose an alternative shelter or request return to Collection Point for ${physicalQtyHeld} ${delivery.unit}.`,
      relatedDeliveryId: delivery.deliveryId,
    });
    await createVolunteerEvent({
      volunteerId: delivery.volunteerId,
      deliveryId: delivery.deliveryId,
      eventType: 'SHELTER_CANCELLED_POST_PICKUP',
      message: `Physical custody retained for ${physicalQtyHeld} ${delivery.unit}.`,
    });
  }

  return {
    outcome: 'CUSTODY_RETAINED_REQUIRES_DISPOSITION',
    pickedUp: true,
    physicalQuantityHeld: physicalQtyHeld,
    stockReleased: false,
    delivery: updatedDelivery,
  };
};

/**
 * Splits a delivery when the original shelter's requirement drops (partial fulfillment).
 * Preserves history, avoids double allocation, and creates a child delivery for the remainder.
 */
export const splitDeliveryForPartialFulfillment = async ({
  actorId,
  deliveryId,
  keepQuantity,
  reason = 'Partial fulfillment quantity adjustment',
  idempotencyKey = null,
}) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const currentTotal = delivery.quantity;

  if (keepQuantity <= 0 || keepQuantity >= currentTotal) {
    throw new ApiError(
      400,
      `keepQuantity (${keepQuantity}) must be between 1 and ${currentTotal - 1}`
    );
  }

  const remainingQuantity = currentTotal - keepQuantity;
  const hasPickedUp = Boolean(delivery.pickedUpAt);

  if (env.isDynamoDbEnabled) {
    const result = await splitPartialDeliveryAtomically({
      claimId: delivery.claimId,
      deliveryId,
      originalQuantity: currentTotal,
      deliveredQuantity: keepQuantity,
      hasPickedUp,
      actorId,
      idempotencyKey,
      note: reason,
    });

    if (result?.errorCode === 'INVALID_SPLIT_QUANTITIES') {
      throw new ApiError(400, `keepQuantity (${keepQuantity}) must be between 1 and ${currentTotal - 1}`);
    }
    if (result?.errorCode === 'NOT_FOUND') {
      throw new ApiError(404, 'Delivery or claim not found');
    }
    if (result?.errorCode === 'MISSING_VOLUNTEER_FOR_CUSTODY') {
      throw new ApiError(409, 'Cannot split picked-up delivery without an assigned volunteer');
    }
    if (result?.errorCode === 'DUPLICATE_PARTIAL_DELIVERY') {
      throw new ApiError(409, 'Duplicate partial delivery submission');
    }
    if (result?.errorCode) {
      throw new ApiError(409, `Partial delivery conflict (${result.errorCode})`);
    }

    return {
      parentDelivery: result.parentDelivery,
      childDelivery: result.childDelivery,
      accounting: {
        originalTotal: currentTotal,
        keptForOriginalShelter: keepQuantity,
        splitRemainder: remainingQuantity,
      },
    };
  }

  const now = new Date().toISOString();

  const updatedParent = await updateDeliveryTaskRecord(deliveryId, {
    originalAllocatedQuantity: delivery.originalAllocatedQuantity ?? currentTotal,
    quantity: keepQuantity,
    remainingSplitQuantity: remainingQuantity,
    timeline: [
      ...delivery.timeline,
      {
        status: delivery.status,
        actorId,
        note: `Split delivery: ${keepQuantity} ${delivery.unit} kept for original shelter, ${remainingQuantity} ${delivery.unit} moved to child delivery. Reason: ${reason}`,
        timestamp: now,
      },
    ],
  });

  const originalRequest = await findShelterRequestById(delivery.requestId);
  if (originalRequest) {
    await updateShelterRequestRecord(originalRequest.requestId, {
      committedQuantity: Math.max(0, originalRequest.committedQuantity - remainingQuantity),
      timeline: [
        ...originalRequest.timeline,
        {
          action: 'PARTIAL_SPLIT',
          previousStatus: originalRequest.status,
          newStatus: originalRequest.status,
          actorId,
          note: `Reduced committed quantity by ${remainingQuantity} ${delivery.unit} (${keepQuantity} retained)`,
          timestamp: now,
        },
      ],
    });
  }

  const childDelivery = await createDeliveryTaskRecord({
    parentDeliveryId: deliveryId,
    claimId: delivery.claimId,
    donationId: delivery.donationId,
    requestId: null,
    shelterId: null,
    itemCategory: delivery.itemCategory,
    itemName: delivery.itemName,
    quantity: remainingQuantity,
    collectedQuantity: hasPickedUp ? remainingQuantity : null,
    deliveredQuantity: 0,
    returnedQuantity: 0,
    unit: delivery.unit,
    pickupLocation: delivery.pickupLocation ? { ...delivery.pickupLocation } : null,
    receivingLocation: null,
    volunteerId: hasPickedUp ? delivery.volunteerId : null,
    volunteerName: hasPickedUp ? delivery.volunteerName : null,
    pickedUpAt: delivery.pickedUpAt ?? null,
    physicalCustodyStatus: hasPickedUp ? 'HELD_BY_VOLUNTEER' : 'AT_COLLECTION_POINT',
    status: hasPickedUp ? 'REROUTE_PENDING' : 'PENDING_VOLUNTEER',
    route: null,
    originalRoute: null,
    routeProgressPercent: 0,
    timeline: [
      {
        status: hasPickedUp ? 'REROUTE_PENDING' : 'PENDING_VOLUNTEER',
        actorId,
        note: `Child delivery created from ${deliveryId} for remaining ${remainingQuantity} ${delivery.unit}`,
        timestamp: now,
      },
    ],
  });

  return {
    parentDelivery: updatedParent,
    childDelivery,
    accounting: {
      originalTotal: currentTotal,
      keptForOriginalShelter: keepQuantity,
      splitRemainder: remainingQuantity,
    },
  };
};

export const calculateAlternativeMatch = async (delivery, shelter, request) => {
  const remainingNeed =
    request.quantityRequired - request.receivedQuantity - request.committedQuantity;
  const origin = delivery.liveLocation || delivery.pickupLocation;
  const dest = request.receivingLocation;

  let distanceKm = null;
  let estimatedMinutes = null;
  let routeInfo = null;
  if (
    origin?.latitude != null &&
    origin?.longitude != null &&
    dest?.latitude != null &&
    dest?.longitude != null
  ) {
    const route = await planRoadRoute(origin, dest, 1);
    distanceKm = route.distanceKm;
    estimatedMinutes = route.estimatedMinutes;
    routeInfo = {
      distanceKm: route.distanceKm,
      estimatedMinutes: route.estimatedMinutes,
      eta: route.eta,
      isLiveRoute: route.isLiveRoute,
      provider: route.provider,
      fallbackReason: route.fallbackReason ?? null,
    };
  } else if (origin?.latitude != null && dest?.latitude != null) {
    distanceKm = calculateDistanceKm(
      origin.latitude,
      origin.longitude,
      dest.latitude,
      dest.longitude
    );
  }

  return {
    shelterId: shelter.userId,
    shelterName: shelter.fullName,
    requestId: request.requestId,
    itemCategory: request.itemCategory,
    itemName: request.itemName,
    remainingRequiredQuantity: remainingNeed,
    maxAssignableQuantity: Math.min(delivery.quantity, remainingNeed),
    canFullyAbsorb: remainingNeed >= delivery.quantity,
    address: request.receivingLocation?.address || shelter.address || '',
    receivingLocation: { ...request.receivingLocation },
    distanceKm,
    estimatedMinutes,
    route: routeInfo,
  };
};

/**
 * Finds eligible alternative shelters with open matching-category requirements.
 */
export const findAlternativeShelters = async (deliveryId) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const allRequests = await findAllShelterRequests();
  const matches = [];

  for (const request of allRequests) {
    if (request.shelterId === delivery.shelterId) continue;
    if (
      request.status !== SHELTER_REQUEST_STATUSES.OPEN &&
      request.status !== SHELTER_REQUEST_STATUSES.PARTIALLY_FULFILLED
    ) {
      continue;
    }
    if (request.itemCategory !== delivery.itemCategory) continue;

    const remainingNeed =
      request.quantityRequired - request.receivedQuantity - request.committedQuantity;
    if (remainingNeed <= 0) continue;

    const shelter = await findUserById(request.shelterId);
    if (
      !shelter ||
      shelter.role !== 'SHELTER' ||
      shelter.accountStatus === 'DEACTIVATED' ||
      shelter.approvalStatus !== 'APPROVED'
    ) {
      continue;
    }

    matches.push(await calculateAlternativeMatch(delivery, shelter, request));
  }

  matches.sort((a, b) => {
    if (a.canFullyAbsorb !== b.canFullyAbsorb) return a.canFullyAbsorb ? -1 : 1;
    const distDiff = (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
    if (distDiff !== 0) return distDiff;
    return b.remainingRequiredQuantity - a.remainingRequiredQuantity;
  });

  const ranked = matches.map((m, idx) => ({
    ...m,
    recommended: idx === 0,
  }));

  return {
    deliveryId,
    alternatives: ranked,
    total: ranked.length,
    returnOptionAvailable: ranked.length === 0,
  };
};

export const createAlternativeDeliveryProposal = async ({
  actorId,
  deliveryId,
  targetShelterId,
  targetRequestId,
  quantity,
  reason,
}) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const targetShelter = await findUserById(targetShelterId);
  if (
    !targetShelter ||
    targetShelter.role !== 'SHELTER' ||
    targetShelter.accountStatus === 'DEACTIVATED' ||
    targetShelter.approvalStatus !== 'APPROVED'
  ) {
    throw new ApiError(400, 'Target shelter is not active and approved');
  }

  const targetRequest = await findShelterRequestById(targetRequestId);
  if (!targetRequest || targetRequest.shelterId !== targetShelterId) {
    throw new ApiError(404, 'Target shelter request not found');
  }
  if (targetRequest.itemCategory !== delivery.itemCategory) {
    throw new ApiError(400, 'Item category mismatch');
  }

  const remainingNeed =
    targetRequest.quantityRequired -
    targetRequest.receivedQuantity -
    targetRequest.committedQuantity;
  if (quantity > remainingNeed) {
    throw new ApiError(
      409,
      `Proposed quantity (${quantity}) exceeds shelter remaining need (${remainingNeed})`
    );
  }
  if (quantity > delivery.quantity) {
    throw new ApiError(
      409,
      `Proposed quantity (${quantity}) exceeds delivery quantity (${delivery.quantity})`
    );
  }

  const nextRoute = await planRoadRoute(
    delivery.liveLocation || delivery.pickupLocation,
    targetRequest.receivingLocation,
    ((delivery.route && delivery.route.version) || 1) + 1
  );

  const proposal = {
    proposalId: randomUUID(),
    proposedBy: actorId,
    targetShelterId,
    targetShelterName: targetShelter.fullName,
    targetRequestId,
    receivingLocation: { ...targetRequest.receivingLocation },
    quantity,
    reason,
    proposedRoute: nextRoute,
    status: 'PENDING_APPROVAL',
    createdAt: new Date().toISOString(),
  };

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    alternativeProposals: [...(delivery.alternativeProposals || []), proposal],
    timeline: [
      ...delivery.timeline,
      {
        status: 'ALTERNATIVE_PROPOSED',
        actorId,
        note: `Proposed alternative shelter ${targetShelter.fullName} for ${quantity} ${delivery.unit}`,
        timestamp: proposal.createdAt,
      },
    ],
  });

  await createShelterNotification({
    shelterId: targetShelterId,
    category: 'ALTERNATIVE_PROPOSAL_RECEIVED',
    message: `Volunteer proposed rerouting ${quantity} ${delivery.unit} of ${delivery.itemName} to your shelter (delivery ${deliveryId}).`,
    relatedDeliveryId: deliveryId,
    relatedDonationId: delivery.donationId ?? null,
    relatedRequestId: targetRequestId,
  });

  if (delivery.shelterId && delivery.shelterId !== proposal.targetShelterId) {
    await createShelterNotification({
      shelterId: delivery.shelterId,
      category: 'DELIVERY_REROUTED',
      message: `Delivery ${deliveryId} was rerouted to ${proposal.targetShelterName} (${proposal.quantity} ${delivery.unit}).`,
      relatedDeliveryId: deliveryId,
      relatedDonationId: delivery.donationId ?? null,
      relatedRequestId: delivery.requestId ?? null,
    });
  }

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'ALTERNATIVE_PROPOSED',
      message: `Requested ${targetShelter.fullName} to accept ${quantity} ${delivery.unit}. Waiting for shelter acceptance.`,
      relatedDeliveryId: deliveryId,
      eventKey: `ALTERNATIVE_PROPOSED:${deliveryId}:${proposal.proposalId}`,
    });
  }

  return { proposal, delivery: updated };
};

export const approveAlternativeDelivery = async ({
  approverId,
  deliveryId,
  proposalId,
}) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const proposals = delivery.alternativeProposals || [];
  const idx = proposals.findIndex((p) => p.proposalId === proposalId);
  if (idx === -1) {
    throw new ApiError(404, 'Alternative delivery proposal not found');
  }
  const proposal = proposals[idx];
  if (proposal.status !== 'PENDING_APPROVAL') {
    throw new ApiError(409, `Proposal is already ${proposal.status}`);
  }

  const now = new Date().toISOString();
  const targetRequest = await findShelterRequestById(proposal.targetRequestId);
  if (targetRequest) {
    await updateShelterRequestRecord(targetRequest.requestId, {
      committedQuantity: targetRequest.committedQuantity + proposal.quantity,
      timeline: [
        ...targetRequest.timeline,
        {
          action: 'ALTERNATIVE_DELIVERY_ASSIGNED',
          previousStatus: targetRequest.status,
          newStatus: targetRequest.status,
          actorId: approverId,
          note: `Assigned ${proposal.quantity} ${delivery.unit} from delivery ${deliveryId}`,
          timestamp: now,
        },
      ],
    });
  }

  const updatedProposals = proposals.map((p, i) =>
    i === idx ? { ...p, status: 'APPROVED', approvedBy: approverId, approvedAt: now } : p
  );

  const updatedDelivery = await updateDeliveryTaskRecord(deliveryId, {
    shelterId: proposal.targetShelterId,
    requestId: proposal.targetRequestId,
    receivingLocation: { ...proposal.receivingLocation },
    route: proposal.proposedRoute,
    status: 'REROUTED',
    requiresVolunteerResolution: false,
    shelterCancelledAfterPickup: false,
    volunteerAcknowledgedChange: true,
    alternativeProposals: updatedProposals,
    timeline: [
      ...delivery.timeline,
      {
        status: 'REROUTED',
        actorId: approverId,
        note: `Alternative destination ${proposal.targetShelterName} approved for ${proposal.quantity} ${delivery.unit}`,
        timestamp: now,
      },
    ],
  });

  if (delivery.shelterId && delivery.shelterId !== proposal.targetShelterId) {
    await createShelterNotification({
      shelterId: delivery.shelterId,
      category: 'DELIVERY_REROUTED',
      message: `Delivery ${deliveryId} was rerouted to ${proposal.targetShelterName} (${proposal.quantity} ${delivery.unit}).`,
      relatedDeliveryId: deliveryId,
      relatedDonationId: delivery.donationId ?? null,
      relatedRequestId: delivery.requestId ?? null,
    });
  }

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'DESTINATION_CHANGED',
      message: `Delivery ${deliveryId} rerouted to ${proposal.targetShelterName}.`,
      relatedDeliveryId: deliveryId,
      eventKey: `ALTERNATIVE_APPROVED:${deliveryId}:${proposal.proposalId}`,
    });
  }

  if (delivery.donationId) {
    const donation = await findDonationById(delivery.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'DELIVERY',
        title: 'Delivery rerouted to another shelter',
        message: `Your donation (${proposal.quantity} ${delivery.unit} of ${delivery.itemName}) was rerouted to ${proposal.targetShelterName}.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `ALTERNATIVE_APPROVED:${deliveryId}:${proposal.proposalId}`,
      });
    }
  }

  return { proposal: updatedProposals[idx], delivery: updatedDelivery };
};

export const rejectAlternativeDelivery = async ({
  approverId,
  deliveryId,
  proposalId,
  reason = null,
}) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  const proposals = delivery.alternativeProposals || [];
  const idx = proposals.findIndex((p) => p.proposalId === proposalId);
  if (idx === -1) {
    throw new ApiError(404, 'Alternative delivery proposal not found');
  }
  const proposal = proposals[idx];
  if (proposal.status !== 'PENDING_APPROVAL') {
    throw new ApiError(409, `Proposal is already ${proposal.status}`);
  }

  const now = new Date().toISOString();
  const updatedProposals = proposals.map((p, i) =>
    i === idx
      ? {
          ...p,
          status: 'REJECTED',
          rejectedBy: approverId,
          rejectedAt: now,
          rejectionReason: reason,
        }
      : p
  );

  const updatedDelivery = await updateDeliveryTaskRecord(deliveryId, {
    alternativeProposals: updatedProposals,
    timeline: [
      ...delivery.timeline,
      {
        status: 'ALTERNATIVE_REJECTED',
        actorId: approverId,
        note: reason || `Alternative proposal for ${proposal.targetShelterName} rejected`,
        timestamp: now,
      },
    ],
  });

  if (delivery.shelterId && delivery.shelterId !== proposal.targetShelterId) {
    await createShelterNotification({
      shelterId: delivery.shelterId,
      category: 'DELIVERY_REROUTED',
      message: `Delivery ${deliveryId} was rerouted to ${proposal.targetShelterName} (${proposal.quantity} ${delivery.unit}).`,
      relatedDeliveryId: deliveryId,
      relatedDonationId: delivery.donationId ?? null,
      relatedRequestId: delivery.requestId ?? null,
    });
  }

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'ALTERNATIVE_REJECTED',
      message: `${proposal.targetShelterName} declined the reroute request for delivery ${deliveryId}. Select another shelter or return items.`,
      relatedDeliveryId: deliveryId,
      eventKey: `ALTERNATIVE_REJECTED:${deliveryId}:${proposal.proposalId}`,
    });
  }

  return { proposal: updatedProposals[idx], delivery: updatedDelivery };
};

export const requestReturnToCollectionPoint = async ({
  volunteerId,
  deliveryId,
  reason,
  returnQuantity,
}) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  if (delivery.volunteerId !== volunteerId) {
    throw new ApiError(403, 'Access denied: only the assigned volunteer can request return');
  }
  if (!delivery.pickedUpAt && !delivery.requiresVolunteerResolution && !delivery.shelterCancelled) {
    throw new ApiError(409, 'Return cannot be requested before pickup confirmation unless shelter cancelled');
  }
  if (
    delivery.status === 'RETURN_PENDING' ||
    delivery.status === 'RETURNING_TO_COLLECTION_POINT' ||
    delivery.status === 'RETURNED_TO_COLLECTION_POINT'
  ) {
    throw new ApiError(409, `Return workflow is already ${delivery.status}`);
  }

  const held = delivery.collectedQuantity ?? delivery.quantity;
  if (returnQuantity > held) {
    throw new ApiError(
      400,
      `returnQuantity (${returnQuantity}) cannot exceed physically held quantity (${held})`
    );
  }

  const now = new Date().toISOString();
  const returnRoute = await planRoadRoute(
    delivery.liveLocation || delivery.receivingLocation,
    delivery.pickupLocation,
    ((delivery.route && delivery.route.version) || 1) + 1
  );

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    status: 'RETURN_PENDING',
    returnRoute,
    returnWorkflow: {
      requestedBy: volunteerId,
      reason,
      returnQuantity,
      collectionPoint: delivery.pickupLocation ? { ...delivery.pickupLocation } : null,
      status: 'RETURN_PENDING',
      requestedAt: now,
      approvedAt: null,
      confirmedAt: null,
    },
    timeline: [
      ...delivery.timeline,
      {
        status: 'RETURN_PENDING',
        actorId: volunteerId,
        note: `Return requested for ${returnQuantity} ${delivery.unit} to Collection Point: ${reason}`,
        timestamp: now,
      },
    ],
  });

  if (delivery.donationId) {
    const donation = await findDonationById(delivery.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'PICKUP',
        title: 'Return to collection point requested',
        message: `Volunteer requested returning ${returnQuantity} ${delivery.unit} of ${delivery.itemName} to the collection point (${reason}).`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `RETURN_REQUESTED:${deliveryId}`,
      });
    }
  }

  return updated;
};

export const approveReturnToCollectionPoint = async ({ adminId, deliveryId }) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  if (delivery.status !== 'RETURN_PENDING') {
    throw new ApiError(409, `Only RETURN_PENDING deliveries can be approved (current: ${delivery.status})`);
  }

  const returnRoute = await planRoadRoute(
    delivery.liveLocation || delivery.receivingLocation,
    delivery.pickupLocation,
    ((delivery.route && delivery.route.version) || 1) + 1
  );
  const now = new Date().toISOString();

  return updateDeliveryTaskRecord(deliveryId, {
    status: 'RETURNING_TO_COLLECTION_POINT',
    returnRoute,
    returnWorkflow: {
      ...delivery.returnWorkflow,
      status: 'RETURNING_TO_COLLECTION_POINT',
      approvedBy: adminId,
      approvedAt: now,
    },
    timeline: [
      ...delivery.timeline,
      {
        status: 'RETURNING_TO_COLLECTION_POINT',
        actorId: adminId,
        note: 'Return to original Collection Point approved',
        timestamp: now,
      },
    ],
  });
};

export const confirmReturnToCollectionPoint = async ({
  actorId,
  deliveryId,
  returnedQuantity,
  note = null,
}) => {
  const delivery = await getDeliveryOrThrow(deliveryId);
  if (delivery.status !== 'RETURNING_TO_COLLECTION_POINT') {
    throw new ApiError(
      409,
      `Delivery must be RETURNING_TO_COLLECTION_POINT to confirm return (current: ${delivery.status})`
    );
  }

  const expected = delivery.returnWorkflow?.returnQuantity ?? delivery.quantity;
  if (returnedQuantity > expected) {
    throw new ApiError(
      400,
      `returnedQuantity (${returnedQuantity}) cannot exceed expected return quantity (${expected})`
    );
  }

  const now = new Date().toISOString();
  // Release claim stock only AFTER physical return is confirmed
  await updateClaimRecord(delivery.claimId, { status: CLAIM_STATUSES.CANCELLED });

  if (delivery.requestId) {
    const req = await findShelterRequestById(delivery.requestId);
    if (req) {
      await updateShelterRequestRecord(req.requestId, {
        committedQuantity: Math.max(0, req.committedQuantity - returnedQuantity),
        timeline: [
          ...req.timeline,
          {
            action: 'RETURN_CONFIRMED',
            previousStatus: req.status,
            newStatus: req.status,
            actorId,
            note: note || `Physical return of ${returnedQuantity} ${delivery.unit} confirmed at Collection Point`,
            timestamp: now,
          },
        ],
      });
    }
  }

  if (delivery.donationId) {
    await releaseDonationReservation(delivery.donationId, returnedQuantity);
    const donation = await findDonationById(delivery.donationId);
    if (donation?.donorId) {
      await createDonorNotification({
        donorId: donation.donorId,
        category: 'PICKUP',
        title: 'Returned items confirmed at collection point',
        message: `Return of ${returnedQuantity} ${delivery.unit} of ${delivery.itemName} has been confirmed.`,
        relatedDonationId: donation.donationId,
        relatedMatchId: deliveryId,
        eventKey: `RETURN_CONFIRMED:${deliveryId}`,
      });
    }
  }

  const updated = await updateDeliveryTaskRecord(deliveryId, {
    status: 'RETURNED_TO_COLLECTION_POINT',
    returnedQuantity,
    requiresVolunteerResolution: false,
    shelterCancelledAfterPickup: false,
    physicalCustodyStatus: 'RETURNED_TO_COLLECTION_POINT',
    returnWorkflow: {
      ...delivery.returnWorkflow,
      status: 'RETURNED_TO_COLLECTION_POINT',
      returnedQuantity,
      confirmedBy: actorId,
      confirmedAt: now,
      note,
    },
    timeline: [
      ...delivery.timeline,
      {
        status: 'RETURNED_TO_COLLECTION_POINT',
        actorId,
        note: note || `Returned ${returnedQuantity} ${delivery.unit} to Collection Point`,
        timestamp: now,
      },
    ],
  });

  if (delivery.volunteerId) {
    await createVolunteerNotification({
      volunteerId: delivery.volunteerId,
      category: 'RETURN_CONFIRMED',
      message: `Return of ${returnedQuantity} ${delivery.unit} confirmed at the collection point.`,
      relatedDeliveryId: deliveryId,
      eventKey: `RETURN_CONFIRMED:${deliveryId}`,
    });
  }

  return updated;
};
