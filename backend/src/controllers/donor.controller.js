import {
  createDonorDonation,
  getDonorDonations,
  getDonorDonationById,
  updateDonorDonation,
  cancelDonorDonation,
  recordDonationDropOff,
  runAutoMatchingForDonor,
  getDonorMatchingActivity,
  getDonorMatchingActivityById,
  getDonorMatches,
  getDonorMatchesSummary,
  getDonorUpcomingPickups,
  getDonorPickupById,
  getDonorDashboard,
  getDonorShelters,
  getDonorShelterById,
  getDonorShelterPriorities,
  getCollectionPoints,
  getDonorAddresses,
  createDonorAddress,
  updateDonorAddress,
  deleteDonorAddress,
  getDonorProfile,
  updateDonorProfile,
  uploadDonorVerificationDocument,
  getDonorVerificationDocument,
  listDonorNotifications,
  markDonorNotificationAsRead,
  markAllDonorNotificationsAsRead,
} from '../services/donor.service.js';
import {
  createDonationSchema,
  updateDonationSchema,
  cancelDonationSchema,
  createSavedAddressSchema,
  updateSavedAddressSchema,
  updateDonorProfileSchema,
  uploadDonorDocumentSchema,
  dropOffDonationSchema,
  matchingActivityQuerySchema,
  pickupQuerySchema,
  dashboardQuerySchema,
  shelterQuerySchema,
  shelterPriorityQuerySchema,
} from '../validators/donation.validator.js';
import { sendSuccess } from '../utils/apiResponse.js';

/**
 * POST /api/donor/donations
 * Creates a new drop-off donation in PENDING status.
 */
export const createDonation = async (req, res, next) => {
  try {
    const validatedData = createDonationSchema.parse(req.body ?? {});
    const donation = await createDonorDonation(req.user.userId, validatedData);

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Donation created successfully',
      data: { donation },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/donations
 * Returns all donations belonging to the authenticated donor.
 */
export const listDonations = async (req, res, next) => {
  try {
    const result = await getDonorDonations(req.user.userId, {
      status: req.query.status,
    });

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor donations retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/donations/:id
 * Returns details for a single donation belonging to the authenticated donor.
 */
export const getDonationById = async (req, res, next) => {
  try {
    const donation = await getDonorDonationById(req.user.userId, req.params.id);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donation details retrieved successfully',
      data: { donation },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/donor/donations/:id
 * Edits a donation while it is PENDING and unmatched.
 */
export const updateDonation = async (req, res, next) => {
  try {
    const validatedData = updateDonationSchema.parse(req.body ?? {});
    const donation = await updateDonorDonation(
      req.user.userId,
      req.params.id,
      validatedData
    );

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donation updated successfully',
      data: { donation },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/donor/donations/:id/cancel
 * Cancels an eligible donation.
 */
export const cancelDonation = async (req, res, next) => {
  try {
    const validatedData = cancelDonationSchema.parse(req.body ?? {});
    const donation = await cancelDonorDonation(
      req.user.userId,
      req.params.id,
      validatedData
    );

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donation cancelled successfully',
      data: { donation },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/donor/donations/:id/drop-off
 * Records collection-point receipt (PENDING -> RECEIVED) and runs automatic shelter matching.
 */
export const dropOffDonation = async (req, res, next) => {
  try {
    const validatedData = dropOffDonationSchema.parse(req.body ?? {});
    const result = await recordDonationDropOff(
      req.user.userId,
      req.params.id,
      validatedData
    );

    return sendSuccess(res, {
      statusCode: 200,
      message: result.matched
        ? 'Donation dropped off and automatically matched with a shelter'
        : 'Donation dropped off at collection point; awaiting shelter requirement capacity',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/donor/matching/run
 * Runs automatic matching for all RECEIVED and unmatched donations owned by the donor.
 */
export const runAutoMatching = async (req, res, next) => {
  try {
    const result = await runAutoMatchingForDonor(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Automatic matching run completed',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/matching-activity
 * Returns automatic matching activity for the authenticated donor.
 */
export const getMatchingActivity = async (req, res, next) => {
  try {
    const filters = matchingActivityQuerySchema.parse(req.query);
    const result = await getDonorMatchingActivity(req.user.userId, filters);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor matching activity retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/matching-activity/:id
 * Returns a single matching activity record owned by the authenticated donor.
 */
export const getMatchingActivityById = async (req, res, next) => {
  try {
    const activity = await getDonorMatchingActivityById(
      req.user.userId,
      req.params.id
    );

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Matching activity record retrieved successfully',
      data: { activity },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/matches
 * Returns formatted match records for the authenticated donor.
 */
export const listMatches = async (req, res, next) => {
  try {
    const filters = matchingActivityQuerySchema.parse(req.query);
    const result = await getDonorMatches(req.user.userId, filters);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor matches retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/matches/summary
 * Returns dynamic match and pickup summary metrics for the donor.
 */
export const getMatchesSummary = async (req, res, next) => {
  try {
    const summary = await getDonorMatchesSummary(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor match summary retrieved successfully',
      data: { summary },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/pickups
 * Returns upcoming collection-point-to-shelter pickups for the authenticated donor.
 */
export const getUpcomingPickups = async (req, res, next) => {
  try {
    const filters = pickupQuerySchema.parse(req.query);
    const result = await getDonorUpcomingPickups(req.user.userId, filters);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Upcoming pickups retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/pickups/:id
 * Returns details for a single pickup record owned by the authenticated donor.
 */
export const getPickupById = async (req, res, next) => {
  try {
    const pickup = await getDonorPickupById(req.user.userId, req.params.id);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Pickup record retrieved successfully',
      data: { pickup },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/dashboard
 * Returns dynamically calculated donor statistics, recent donations,
 * recent matching activity, and upcoming pickups.
 */
export const getDashboard = async (req, res, next) => {
  try {
    const { limit } = dashboardQuerySchema.parse(req.query);
    const dashboard = await getDonorDashboard(req.user.userId, { limit });

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor dashboard retrieved successfully',
      data: dashboard,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/shelters
 * Lists shelters with optional active, verified, category, and nearby filtering.
 */
export const listShelters = async (req, res, next) => {
  try {
    const filters = shelterQuerySchema.parse(req.query);
    const result = await getDonorShelters(filters);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelters retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/shelters/priority
 * Returns shelters ranked deterministically by donation priority.
 */
export const listShelterPriorities = async (req, res, next) => {
  try {
    const filters = shelterPriorityQuerySchema.parse(req.query);
    const result = await getDonorShelterPriorities(filters);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter priorities retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/shelters/:shelterId
 * Returns details for a single shelter including requirements and priority info.
 */
export const getShelterById = async (req, res, next) => {
  try {
    const shelter = await getDonorShelterById(req.params.shelterId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter details retrieved successfully',
      data: { shelter },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/collection-points
 * Returns available drop-off collection points with coordinates.
 */
export const listCollectionPoints = async (_req, res, next) => {
  try {
    const result = await getCollectionPoints();

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Collection points retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/addresses
 * Lists all saved addresses belonging to the authenticated donor.
 */
export const listAddresses = async (req, res, next) => {
  try {
    const result = await getDonorAddresses(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Saved addresses retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/donor/addresses
 * Creates a new saved address for the authenticated donor.
 */
export const createAddress = async (req, res, next) => {
  try {
    const validatedData = createSavedAddressSchema.parse(req.body ?? {});
    const address = await createDonorAddress(req.user.userId, validatedData);

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Saved address created successfully',
      data: { address },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/donor/addresses/:addressId
 * Updates a saved address belonging to the authenticated donor.
 */
export const updateAddress = async (req, res, next) => {
  try {
    const validatedData = updateSavedAddressSchema.parse(req.body ?? {});
    const address = await updateDonorAddress(
      req.user.userId,
      req.params.addressId,
      validatedData
    );

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Saved address updated successfully',
      data: { address },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * DELETE /api/donor/addresses/:addressId
 * Deletes a saved address belonging to the authenticated donor.
 */
export const deleteAddress = async (req, res, next) => {
  try {
    const result = await deleteDonorAddress(
      req.user.userId,
      req.params.addressId
    );

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Saved address deleted successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/profile
 * Returns the authenticated donor's profile.
 */
export const getProfile = async (req, res, next) => {
  try {
    const profile = await getDonorProfile(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor profile retrieved successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/donor/profile
 * Updates the authenticated donor's profile.
 */
export const updateProfile = async (req, res, next) => {
  try {
    const validatedData = updateDonorProfileSchema.parse(req.body ?? {});
    const profile = await updateDonorProfile(req.user.userId, validatedData);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor profile updated successfully',
      data: { profile },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/donor/profile/document
 * Uploads or replaces the authenticated donor's verification document.
 */
export const uploadProfileDocument = async (req, res, next) => {
  try {
    const validated = uploadDonorDocumentSchema.parse(req.body ?? {});
    const document = await uploadDonorVerificationDocument(req.user.userId, validated);

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Verification document uploaded successfully',
      data: { document },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/profile/document
 * Retrieves the authenticated donor's own verification document.
 */
export const getProfileDocument = async (req, res, next) => {
  try {
    const result = await getDonorVerificationDocument(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Verification document retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/donor/notifications
 */
export const getNotifications = async (req, res, next) => {
  try {
    const unreadOnly = String(req.query.unreadOnly || '').toLowerCase() === 'true';
    const category = typeof req.query.category === 'string' && req.query.category.trim()
      ? req.query.category.trim().toUpperCase()
      : undefined;
    const result = await listDonorNotifications(req.user.userId, { category, unreadOnly });

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Donor notifications retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/donor/notifications/:notificationId/read
 */
export const readNotification = async (req, res, next) => {
  try {
    const notification = await markDonorNotificationAsRead(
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

/**
 * PATCH /api/donor/notifications/read-all
 */
export const readAllNotifications = async (req, res, next) => {
  try {
    const result = await markAllDonorNotificationsAsRead(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'All notifications marked as read',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};
