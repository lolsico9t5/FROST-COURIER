import {
  getVolunteerDashboard,
  getVolunteerStatistics,
  getRecommendedTasks,
  getRecentVolunteerActivity,
  getAvailableTasks,
  getDeliveryDetails,
  acceptDelivery,
  getPickupDetails,
  confirmPickup,
  getMyDeliveries,
  getMyActiveDeliveries,
  getVolunteerDeliveryHistory,
  updateDeliveryStatus,
  getVolunteerProfile,
  updateVolunteerProfile,
  updateVolunteerAvailability,
  updateVolunteerPreferences,
  getVolunteerNotifications,
  markVolunteerNotificationRead,
  markAllVolunteerNotificationsRead,
  updateVolunteerLocation,
  getDeliveryTracking,
  getLatestVolunteerLocation,
  getRouteDetails,
  acknowledgeDeliveryChange,
  getVolunteerShelters,
} from '../services/volunteer.service.js';
import {
  handleShelterClaimCancellation,
  splitDeliveryForPartialFulfillment,
  findAlternativeShelters,
  createAlternativeDeliveryProposal,
  approveAlternativeDelivery,
  rejectAlternativeDelivery,
  requestReturnToCollectionPoint,
  approveReturnToCollectionPoint,
  confirmReturnToCollectionPoint,
} from '../services/deliveryManagement.service.js';
import {
  discoverTasksQuerySchema,
  confirmPickupSchema,
  updateVolunteerDeliveryStatusSchema,
  updateVolunteerProfileSchema,
  updateVolunteerAvailabilitySchema,
  updateVolunteerPreferencesSchema,
  volunteerNotificationsQuerySchema,
  splitDeliverySchema,
  proposeAlternativeSchema,
  optionalReasonSchema,
  requestReturnSchema,
  confirmReturnSchema,
  updateVolunteerLocationSchema,
} from '../validators/volunteer.validator.js';
import { sendSuccess } from '../utils/apiResponse.js';

export const dashboard = async (req, res, next) => {
  try {
    const data = await getVolunteerDashboard(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer dashboard retrieved successfully',
      data,
    });
  } catch (error) {
    return next(error);
  }
};

export const statistics = async (req, res, next) => {
  try {
    const data = await getVolunteerStatistics(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer statistics retrieved successfully',
      data: { statistics: data },
    });
  } catch (error) {
    return next(error);
  }
};

export const recommendedTasks = async (req, res, next) => {
  try {
    const tasks = await getRecommendedTasks(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Recommended tasks retrieved successfully',
      data: { tasks, total: tasks.length },
    });
  } catch (error) {
    return next(error);
  }
};

export const recentActivity = async (req, res, next) => {
  try {
    const events = await getRecentVolunteerActivity(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Recent volunteer activity retrieved successfully',
      data: { events, total: events.length },
    });
  } catch (error) {
    return next(error);
  }
};

export const listAvailableTasks = async (req, res, next) => {
  try {
    const filters = discoverTasksQuerySchema.parse(req.query);
    const result = await getAvailableTasks(filters);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Available delivery tasks retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const deliveryDetails = async (req, res, next) => {
  try {
    const delivery = await getDeliveryDetails(req.user.userId, req.params.deliveryId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery details retrieved successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const acceptTask = async (req, res, next) => {
  try {
    const scheduledPickupAt =
      typeof req.body?.scheduledPickupAt === 'string' && req.body.scheduledPickupAt.trim()
        ? req.body.scheduledPickupAt.trim()
        : null;
    const delivery = await acceptDelivery(req.user, req.params.deliveryId, {
      scheduledPickupAt,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery task accepted successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const pickupDetails = async (req, res, next) => {
  try {
    const pickup = await getPickupDetails(req.user.userId, req.params.deliveryId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Pickup details retrieved successfully',
      data: { pickup },
    });
  } catch (error) {
    return next(error);
  }
};

export const confirmTaskPickup = async (req, res, next) => {
  try {
    const validated = confirmPickupSchema.parse(req.body ?? {});
    const delivery = await confirmPickup(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Pickup confirmed successfully',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const myDeliveries = async (req, res, next) => {
  try {
    const result = await getMyDeliveries(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer deliveries retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const myActiveDeliveries = async (req, res, next) => {
  try {
    const result = await getMyActiveDeliveries(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Active volunteer deliveries retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const deliveryHistory = async (req, res, next) => {
  try {
    const result = await getVolunteerDeliveryHistory(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer delivery history retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const changeDeliveryStatus = async (req, res, next) => {
  try {
    const validated = updateVolunteerDeliveryStatusSchema.parse(req.body ?? {});
    const delivery = await updateDeliveryStatus(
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

export const getProfile = async (req, res, next) => {
  try {
    const profile = await getVolunteerProfile(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer profile retrieved successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

export const updateProfile = async (req, res, next) => {
  try {
    const validated = updateVolunteerProfileSchema.parse(req.body ?? {});
    const profile = await updateVolunteerProfile(req.user.userId, validated);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer profile updated successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

export const updateAvailability = async (req, res, next) => {
  try {
    const validated = updateVolunteerAvailabilitySchema.parse(req.body ?? {});
    const profile = await updateVolunteerAvailability(req.user.userId, validated);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer availability updated successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

export const updatePreferences = async (req, res, next) => {
  try {
    const validated = updateVolunteerPreferencesSchema.parse(req.body ?? {});
    const profile = await updateVolunteerPreferences(req.user.userId, validated);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer preferences updated successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

export const listNotifications = async (req, res, next) => {
  try {
    const filters = volunteerNotificationsQuerySchema.parse(req.query);
    const result = await getVolunteerNotifications(req.user.userId, filters);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer notifications retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const readNotification = async (req, res, next) => {
  try {
    const notification = await markVolunteerNotificationRead(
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
    const result = await markAllVolunteerNotificationsRead(req.user.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'All notifications marked as read',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const listAlternativeShelters = async (req, res, next) => {
  try {
    const result = await findAlternativeShelters(req.params.deliveryId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Alternative shelters retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const proposeAlternative = async (req, res, next) => {
  try {
    const validated = proposeAlternativeSchema.parse(req.body ?? {});
    const result = await createAlternativeDeliveryProposal({
      actorId: req.user.userId,
      deliveryId: req.params.deliveryId,
      ...validated,
    });
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Alternative shelter proposal created',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const approveAlternative = async (req, res, next) => {
  try {
    const result = await approveAlternativeDelivery({
      approverId: req.user.userId,
      deliveryId: req.params.deliveryId,
      proposalId: req.params.proposalId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Alternative delivery destination approved',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const rejectAlternative = async (req, res, next) => {
  try {
    const { reason } = optionalReasonSchema.parse(req.body ?? {});
    const result = await rejectAlternativeDelivery({
      approverId: req.user.userId,
      deliveryId: req.params.deliveryId,
      proposalId: req.params.proposalId,
      reason,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Alternative delivery proposal rejected',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const splitDelivery = async (req, res, next) => {
  try {
    const validated = splitDeliverySchema.parse(req.body ?? {});
    const result = await splitDeliveryForPartialFulfillment({
      actorId: req.user.userId,
      deliveryId: req.params.deliveryId,
      ...validated,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery split for partial fulfillment',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const cancelClaimShared = async (req, res, next) => {
  try {
    const { reason } = optionalReasonSchema.parse(req.body ?? {});
    const result = await handleShelterClaimCancellation({
      shelterId: req.user.userId,
      claimId: req.params.claimId,
      reason,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter claim cancellation processed',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const requestReturn = async (req, res, next) => {
  try {
    const validated = requestReturnSchema.parse(req.body ?? {});
    const delivery = await requestReturnToCollectionPoint({
      volunteerId: req.user.userId,
      deliveryId: req.params.deliveryId,
      ...validated,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Return to Collection Point requested',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const approveReturn = async (req, res, next) => {
  try {
    const delivery = await approveReturnToCollectionPoint({
      adminId: req.user.userId,
      deliveryId: req.params.deliveryId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Return to Collection Point approved',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const confirmReturn = async (req, res, next) => {
  try {
    const validated = confirmReturnSchema.parse(req.body ?? {});
    const delivery = await confirmReturnToCollectionPoint({
      actorId: req.user.userId,
      deliveryId: req.params.deliveryId,
      ...validated,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Physical return confirmed at Collection Point',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const postLocationUpdate = async (req, res, next) => {
  try {
    const validated = updateVolunteerLocationSchema.parse(req.body ?? {});
    const tracking = await updateVolunteerLocation(
      req.user.userId,
      req.params.deliveryId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Volunteer location updated successfully',
      data: tracking,
    });
  } catch (error) {
    return next(error);
  }
};

export const trackingDetails = async (req, res, next) => {
  try {
    const tracking = await getDeliveryTracking(req.user, req.params.deliveryId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery tracking retrieved successfully',
      data: tracking,
    });
  } catch (error) {
    return next(error);
  }
};

export const latestLocation = async (req, res, next) => {
  try {
    const latest = await getLatestVolunteerLocation(req.user, req.params.deliveryId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Latest volunteer location retrieved successfully',
      data: latest,
    });
  } catch (error) {
    return next(error);
  }
};

export const acknowledgeChange = async (req, res, next) => {
  try {
    const delivery = await acknowledgeDeliveryChange(
      req.user.userId,
      req.params.deliveryId,
      req.body ?? {}
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Delivery change acknowledged',
      data: { delivery },
    });
  } catch (error) {
    return next(error);
  }
};

export const listShelters = async (req, res, next) => {
  try {
    const lat = req.query?.lat !== undefined ? Number(req.query.lat) : undefined;
    const lng = req.query?.lng !== undefined ? Number(req.query.lng) : undefined;
    const data = await getVolunteerShelters({
      ...(Number.isFinite(lat) ? { latitude: lat } : {}),
      ...(Number.isFinite(lng) ? { longitude: lng } : {}),
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Eligible shelters retrieved successfully',
      data,
    });
  } catch (error) {
    return next(error);
  }
};

export const routeDetails = async (req, res, next) => {
  try {
    const lat = req.query?.lat !== undefined ? Number(req.query.lat) : undefined;
    const lng = req.query?.lng !== undefined ? Number(req.query.lng) : undefined;
    const coords =
      Number.isFinite(lat) && Number.isFinite(lng)
        ? { latitude: lat, longitude: lng }
        : null;
    const details = await getRouteDetails(req.user, req.params.deliveryId, coords);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Route details retrieved successfully',
      data: details,
    });
  } catch (error) {
    return next(error);
  }
};
