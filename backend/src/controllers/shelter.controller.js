import {
  getShelterProfile,
  updateShelterProfile,
  listShelterNotifications,
  markShelterNotificationRead,
  markAllShelterNotificationsRead,
  listShelterLocations,
  addShelterLocation,
  editShelterLocation,
  setDefaultShelterLocation,
  createShelterRequest,
  listShelterRequests,
  getShelterRequestById,
  updateShelterRequest,
  publishShelterRequest,
  cancelShelterRequest,
  closeShelterRequest,
  discoverDonations,
  getDiscoverableDonationById,
  claimDonationStock,
  listShelterClaims,
  getShelterClaimById,
  cancelShelterClaim,
  listShelterDeliveries,
  getShelterDeliveryById,
  cancelShelterDelivery,
  reduceShelterDeliveryQuantity,
  requestPartialReplacement,
  acceptDeliveryTask,
  updateDeliveryTaskStatus,
  submitDeliveryLiveLocation,
  initiateDeliveryRemapping,
  respondToDeliveryRemapping,
  initiateDeliveryReturn,
  confirmDeliveryReturn,
  confirmShelterDeliveryReceipt,
  getShelterDashboard,
} from '../services/shelter.service.js';
import {
  createShelterRequestSchema,
  updateShelterRequestSchema,
  listShelterRequestsQuerySchema,
  requestActionReasonSchema,
  discoverDonationsQuerySchema,
  claimDonationSchema,
  listClaimsQuerySchema,
  updateDeliveryStatusSchema,
  liveLocationUpdateSchema,
  initiateRemappingSchema,
  respondRemappingSchema,
  initiateReturnSchema,
  confirmReceiptSchema,
  notificationsQuerySchema,
  createReceivingLocationSchema,
  updateReceivingLocationSchema,
  updateShelterProfileSchema,
  cancelDeliveryOrderSchema,
  reduceDeliveryQuantitySchema,
  partialReplacementSchema,
} from '../validators/shelter.validator.js';
import { sendSuccess } from '../utils/apiResponse.js';

export const getDashboard = async (req, res, next) => {
  try {
    const dashboard = await getShelterDashboard(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter dashboard retrieved successfully',
      data: dashboard,
    });
  } catch (error) {
    return next(error);
  }
};

export const getProfile = async (req, res, next) => {
  try {
    const profile = await getShelterProfile(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter profile retrieved successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

export const createRequest = async (req, res, next) => {
  try {
    const validated = createShelterRequestSchema.parse(req.body ?? {});
    const request = await createShelterRequest(req.user.userId, validated);
    return sendSuccess(res, {
      statusCode: 201,
      message:
        request.status === 'DRAFT'
          ? 'Shelter request saved as draft'
          : 'Shelter request created successfully',
      data: { request },
    });
  } catch (error) {
    return next(error);
  }
};

export const listRequests = async (req, res, next) => {
  try {
    const query = listShelterRequestsQuerySchema.parse(req.query);
    const result = await listShelterRequests(req.user.userId, query);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter requests retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getRequestById = async (req, res, next) => {
  try {
    const request = await getShelterRequestById(
      req.user.userId,
      req.params.requestId
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter request retrieved successfully',
      data: { request },
    });
  } catch (error) {
    return next(error);
  }
};

export const updateRequest = async (req, res, next) => {
  try {
    const validated = updateShelterRequestSchema.parse(req.body ?? {});
    const request = await updateShelterRequest(
      req.user.userId,
      req.params.requestId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter request updated successfully',
      data: { request },
    });
  } catch (error) {
    return next(error);
  }
};

export const publishRequest = async (req, res, next) => {
  try {
    const request = await publishShelterRequest(
      req.user.userId,
      req.params.requestId
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter request published successfully',
      data: { request },
    });
  } catch (error) {
    return next(error);
  }
};

export const cancelRequest = async (req, res, next) => {
  try {
    const validated = requestActionReasonSchema.parse(req.body ?? {});
    const request = await cancelShelterRequest(
      req.user.userId,
      req.params.requestId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter request cancelled successfully',
      data: { request },
    });
  } catch (error) {
    return next(error);
  }
};

export const closeRequest = async (req, res, next) => {
  try {
    const validated = requestActionReasonSchema.parse(req.body ?? {});
    const request = await closeShelterRequest(
      req.user.userId,
      req.params.requestId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter request closed successfully',
      data: { request },
    });
  } catch (error) {
    return next(error);
  }
};

export const listAvailableDonations = async (req, res, next) => {
  try {
    const filters = discoverDonationsQuerySchema.parse(req.query);
    const result = await discoverDonations(filters);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Available donations retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getAvailableDonationById = async (req, res, next) => {
  try {
    const donation = await getDiscoverableDonationById(req.params.donationId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donation details retrieved successfully',
      data: { donation },
    });
  } catch (error) {
    return next(error);
  }
};

export const claimDonation = async (req, res, next) => {
  try {
    const validated = claimDonationSchema.parse(req.body ?? {});
    const result = await claimDonationStock(
      req.user.userId,
      req.params.donationId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Donation quantity claimed successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const listClaims = async (req, res, next) => {
  try {
    const filters = listClaimsQuerySchema.parse(req.query);
    const result = await listShelterClaims(req.user.userId, filters);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter claims retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getClaimById = async (req, res, next) => {
  try {
    const claim = await getShelterClaimById(req.user.userId, req.params.claimId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Claim details retrieved successfully',
      data: { claim },
    });
  } catch (error) {
    return next(error);
  }
};

export const cancelClaim = async (req, res, next) => {
  try {
    const validated = requestActionReasonSchema.parse(req.body ?? {});
    const result = await cancelShelterClaim(
      req.user.userId,
      req.params.claimId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Claim cancelled and reserved stock released successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const listDeliveries = async (req, res, next) => {
  try {
    const result = await listShelterDeliveries(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter deliveries retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getDeliveryById = async (req, res, next) => {
  try {
    const delivery = await getShelterDeliveryById(
      req.user.userId,
      req.params.deliveryId
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery details retrieved successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const acceptDelivery = async (req, res, next) => {
  try {
    const delivery = await acceptDeliveryTask(req.user, req.params.deliveryId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery task accepted successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const updateDeliveryStatus = async (req, res, next) => {
  try {
    const validated = updateDeliveryStatusSchema.parse(req.body ?? {});
    const delivery = await updateDeliveryTaskStatus(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery status updated successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const updateDeliveryLocation = async (req, res, next) => {
  try {
    const validated = liveLocationUpdateSchema.parse(req.body ?? {});
    const delivery = await submitDeliveryLiveLocation(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Live location updated successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const initiateRemapping = async (req, res, next) => {
  try {
    const validated = initiateRemappingSchema.parse(req.body ?? {});
    const result = await initiateDeliveryRemapping(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Remapping request initiated; awaiting destination shelter confirmation',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const respondRemapping = async (req, res, next) => {
  try {
    const validated = respondRemappingSchema.parse(req.body ?? {});
    const result = await respondToDeliveryRemapping(
      req.user.userId,
      req.params.deliveryId,
      req.params.remapId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: `Remapping request ${validated.decision.toLowerCase()}ed`,
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const initiateReturn = async (req, res, next) => {
  try {
    const validated = initiateReturnSchema.parse(req.body ?? {});
    const delivery = await initiateDeliveryReturn(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Return to collection point initiated',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const confirmReturn = async (req, res, next) => {
  try {
    const delivery = await confirmDeliveryReturn(
      req.user.userId,
      req.params.deliveryId
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Return confirmed at collection point and stock released',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const confirmReceipt = async (req, res, next) => {
  try {
    const validated = confirmReceiptSchema.parse(req.body ?? {});
    const result = await confirmShelterDeliveryReceipt(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery receipt confirmed successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const updateProfile = async (req, res, next) => {
  try {
    const validated = updateShelterProfileSchema.parse(req.body ?? {});
    const profile = await updateShelterProfile(req.user.userId, validated);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter profile updated successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

export const getNotifications = async (req, res, next) => {
  try {
    const filters = notificationsQuerySchema.parse(req.query);
    const result = await listShelterNotifications(req.user.userId, filters);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter notifications retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const readNotification = async (req, res, next) => {
  try {
    const notification = await markShelterNotificationRead(
      req.user.userId,
      req.params.notificationId
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Notification marked as read',
      data: { notification },
    });
  } catch (error) {
    return next(error);
  }
};

export const readAllNotifications = async (req, res, next) => {
  try {
    const result = await markAllShelterNotificationsRead(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'All notifications marked as read',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getLocations = async (req, res, next) => {
  try {
    const result = await listShelterLocations(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Receiving locations retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const createLocation = async (req, res, next) => {
  try {
    const validated = createReceivingLocationSchema.parse(req.body ?? {});
    const location = await addShelterLocation(req.user.userId, validated);
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Receiving location added successfully',
      data: { location },
    });
  } catch (error) {
    return next(error);
  }
};

export const updateLocation = async (req, res, next) => {
  try {
    const validated = updateReceivingLocationSchema.parse(req.body ?? {});
    const location = await editShelterLocation(
      req.user.userId,
      req.params.locationId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Receiving location updated successfully',
      data: { location },
    });
  } catch (error) {
    return next(error);
  }
};

export const makeDefaultLocation = async (req, res, next) => {
  try {
    const location = await setDefaultShelterLocation(
      req.user.userId,
      req.params.locationId
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Default receiving location updated',
      data: { location },
    });
  } catch (error) {
    return next(error);
  }
};

export const cancelDeliveryOrder = async (req, res, next) => {
  try {
    const validated = cancelDeliveryOrderSchema.parse(req.body ?? {});
    const result = await cancelShelterDelivery(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery order cancelled successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const reduceDeliveryOrderQuantity = async (req, res, next) => {
  try {
    const validated = reduceDeliveryQuantitySchema.parse(req.body ?? {});
    const result = await reduceShelterDeliveryQuantity(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery quantity reduced successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const requestDeliveryReplacement = async (req, res, next) => {
  try {
    const validated = partialReplacementSchema.parse(req.body ?? {});
    const result = await requestPartialReplacement(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Partial replacement requested successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};
