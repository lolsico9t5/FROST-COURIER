import { Router } from 'express';
import {
  getDashboard,
  getProfile,
  updateProfile,
  getNotifications,
  readNotification,
  readAllNotifications,
  getLocations,
  createLocation,
  updateLocation,
  makeDefaultLocation,
  createRequest,
  listRequests,
  getRequestById,
  updateRequest,
  publishRequest,
  cancelRequest,
  closeRequest,
  listAvailableDonations,
  getAvailableDonationById,
  claimDonation,
  listClaims,
  getClaimById,
  cancelClaim,
  listDeliveries,
  getDeliveryById,
  acceptDelivery,
  updateDeliveryStatus,
  updateDeliveryLocation,
  initiateRemapping,
  respondRemapping,
  initiateReturn,
  confirmReturn,
  confirmReceipt,
  cancelDeliveryOrder,
  reduceDeliveryOrderQuantity,
  requestDeliveryReplacement,
} from '../controllers/shelter.controller.js';
import { verifyApprovedActiveShelter } from '../services/shelter.service.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { authorizeRoles } from '../middleware/role.middleware.js';

const router = Router();

// Shelter-local authorization guard (keeps existing auth/role middleware untouched)
const requireApprovedShelter = async (req, _res, next) => {
  try {
    await verifyApprovedActiveShelter(req.user.userId);
    return next();
  } catch (error) {
    return next(error);
  }
};

// All routes require valid JWT authentication
router.use(authenticate);

// Stage 3: Volunteer-only delivery action routes
router.post('/deliveries/:deliveryId/accept', authorizeRoles('VOLUNTEER'), acceptDelivery);
router.patch('/deliveries/:deliveryId/status', authorizeRoles('VOLUNTEER'), updateDeliveryStatus);
router.post('/deliveries/:deliveryId/location', authorizeRoles('VOLUNTEER'), updateDeliveryLocation);
router.post('/deliveries/:deliveryId/remapping', authorizeRoles('VOLUNTEER'), initiateRemapping);
router.post('/deliveries/:deliveryId/return', authorizeRoles('VOLUNTEER'), initiateReturn);

// Stage 3: Collection-point return confirmation (Admin only)
router.post('/deliveries/:deliveryId/return/confirm', authorizeRoles('ADMIN'), confirmReturn);

// All remaining routes strictly require SHELTER role + APPROVED & ACTIVE status
router.use(authorizeRoles('SHELTER'), requireApprovedShelter);

// Stage 1 & 4: Shelter Dashboard, Profile Settings & Saved Receiving Locations
router.get('/dashboard', getDashboard);
router.get('/profile', getProfile);
router.patch('/profile', updateProfile);
router.get('/locations', getLocations);
router.post('/locations', createLocation);
router.patch('/locations/:locationId', updateLocation);
router.patch('/locations/:locationId/default', makeDefaultLocation);

// Stage 4: Shelter Notifications
router.get('/notifications', getNotifications);
router.patch('/notifications/read-all', readAllNotifications);
router.patch('/notifications/:notificationId/read', readNotification);

// Stage 1: Create Request & My Requests
router.post('/requests', createRequest);
router.get('/requests', listRequests);
router.get('/requests/:requestId', getRequestById);
router.patch('/requests/:requestId', updateRequest);
router.patch('/requests/:requestId/publish', publishRequest);
router.patch('/requests/:requestId/cancel', cancelRequest);
router.patch('/requests/:requestId/close', closeRequest);

// Stage 2: Discover & Matches (Donations & Atomic Claims)
router.get('/donations', listAvailableDonations);
router.get('/donations/:donationId', getAvailableDonationById);
router.post('/donations/:donationId/claim', claimDonation);
router.get('/claims', listClaims);
router.get('/claims/:claimId', getClaimById);
router.patch('/claims/:claimId/cancel', cancelClaim);

// Stage 3: Shelter delivery views, receipt confirmation & remapping response
router.get('/deliveries', listDeliveries);
router.get('/deliveries/:deliveryId', getDeliveryById);
router.post('/deliveries/:deliveryId/cancel', cancelDeliveryOrder);
router.patch('/deliveries/:deliveryId/quantity', reduceDeliveryOrderQuantity);
router.post('/deliveries/:deliveryId/replace', requestDeliveryReplacement);
router.post('/deliveries/:deliveryId/confirm-receipt', confirmReceipt);
router.post('/deliveries/:deliveryId/remapping/:remapId/respond', respondRemapping);

export default router;
