import { Router } from 'express';
import {
  dashboard,
  statistics,
  recommendedTasks,
  recentActivity,
  listAvailableTasks,
  deliveryDetails,
  acceptTask,
  pickupDetails,
  confirmTaskPickup,
  myDeliveries,
  myActiveDeliveries,
  deliveryHistory,
  changeDeliveryStatus,
  getProfile,
  updateProfile,
  updateAvailability,
  updatePreferences,
  listNotifications,
  readNotification,
  readAllNotifications,
  listAlternativeShelters,
  proposeAlternative,
  approveAlternative,
  rejectAlternative,
  splitDelivery,
  cancelClaimShared,
  requestReturn,
  approveReturn,
  confirmReturn,
  postLocationUpdate,
  trackingDetails,
  latestLocation,
  routeDetails,
  acknowledgeChange,
  listShelters,
} from '../controllers/volunteer.controller.js';
import { verifyApprovedActiveVolunteer } from '../services/volunteer.service.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { authorizeRoles } from '../middleware/role.middleware.js';

const router = Router();

const requireApprovedVolunteer = async (req, _res, next) => {
  try {
    await verifyApprovedActiveVolunteer(req.user.userId);
    return next();
  } catch (error) {
    return next(error);
  }
};

// All routes require valid JWT authentication
router.use(authenticate);

// Stage 2: Cross-role shared delivery management endpoints
router.post('/claims/:claimId/cancel-shared', authorizeRoles('SHELTER'), cancelClaimShared);
router.post('/deliveries/:deliveryId/split', authorizeRoles('SHELTER', 'ADMIN'), splitDelivery);
router.post('/deliveries/:deliveryId/alternatives/:proposalId/approve', authorizeRoles('SHELTER', 'ADMIN'), approveAlternative);
router.post('/deliveries/:deliveryId/alternatives/:proposalId/reject', authorizeRoles('SHELTER', 'ADMIN'), rejectAlternative);
router.post('/deliveries/:deliveryId/return/approve', authorizeRoles('DONOR', 'ADMIN'), approveReturn);
router.post('/deliveries/:deliveryId/return/confirm', authorizeRoles('VOLUNTEER', 'DONOR', 'ADMIN'), confirmReturn);

// Stage 3: Authorized tracking/route reads for assigned Volunteer, owning Shelter, or Admin
router.get('/deliveries/:deliveryId/tracking', authorizeRoles('VOLUNTEER', 'SHELTER', 'ADMIN'), trackingDetails);
router.get('/deliveries/:deliveryId/location/latest', authorizeRoles('VOLUNTEER', 'SHELTER', 'ADMIN'), latestLocation);
router.get('/deliveries/:deliveryId/route', authorizeRoles('VOLUNTEER', 'SHELTER', 'ADMIN'), routeDetails);

// All remaining Volunteer routes require VOLUNTEER role and APPROVED + ACTIVE status
router.use(authorizeRoles('VOLUNTEER'), requireApprovedVolunteer);

// Dashboard
router.get('/dashboard', dashboard);
router.get('/statistics', statistics);
router.get('/tasks/recommended', recommendedTasks);
router.get('/activity', recentActivity);

// Discover Tasks & Shelters
router.get('/tasks', listAvailableTasks);
router.get('/shelters', listShelters);
router.get('/deliveries/active', myActiveDeliveries);
router.get('/deliveries/history', deliveryHistory);
router.get('/deliveries', myDeliveries);
router.get('/deliveries/:deliveryId', deliveryDetails);
router.post('/deliveries/:deliveryId/accept', acceptTask);
router.get('/deliveries/:deliveryId/pickup', pickupDetails);
router.post('/deliveries/:deliveryId/pickup/confirm', confirmTaskPickup);
router.patch('/deliveries/:deliveryId/status', changeDeliveryStatus);

// Stage 3: Live location updates (assigned Volunteer only)
router.post('/deliveries/:deliveryId/location', postLocationUpdate);

// Stage 2: Alternative shelter matching & return request
router.get('/deliveries/:deliveryId/alternatives', listAlternativeShelters);
router.post('/deliveries/:deliveryId/alternatives/propose', proposeAlternative);
router.post('/deliveries/:deliveryId/return/request', requestReturn);
router.post('/deliveries/:deliveryId/acknowledge-change', acknowledgeChange);

// Profile, Availability & Preferences
router.get('/profile', getProfile);
router.patch('/profile', updateProfile);
router.patch('/availability', updateAvailability);
router.patch('/preferences', updatePreferences);

// Notifications
router.get('/notifications', listNotifications);
router.patch('/notifications/read-all', readAllNotifications);
router.patch('/notifications/:notificationId/read', readNotification);

export default router;
