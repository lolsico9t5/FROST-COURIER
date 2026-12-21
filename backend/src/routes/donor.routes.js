import { Router } from 'express';
import {
  createDonation,
  listDonations,
  getDonationById,
  updateDonation,
  cancelDonation,
  dropOffDonation,
  runAutoMatching,
  getMatchingActivity,
  getMatchingActivityById,
  listMatches,
  getMatchesSummary,
  getUpcomingPickups,
  getPickupById,
  getDashboard,
  listShelters,
  listShelterPriorities,
  getShelterById,
  listCollectionPoints,
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  getProfile,
  updateProfile,
  uploadProfileDocument,
  getProfileDocument,
  getNotifications,
  readNotification,
  readAllNotifications,
} from '../controllers/donor.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { authorizeRoles } from '../middleware/role.middleware.js';

const router = Router();

// All donor routes require JWT authentication and DONOR role authorization
router.use(authenticate, authorizeRoles('DONOR'));

// Donor dashboard route
router.get('/dashboard', getDashboard);

// Donor profile routes
router.get('/profile', getProfile);
router.patch('/profile', updateProfile);
router.post('/profile/document', uploadProfileDocument);
router.get('/profile/document', getProfileDocument);

// Find Shelters routes (register /priority before /:shelterId)
router.get('/shelters/priority', listShelterPriorities);
router.get('/shelters', listShelters);
router.get('/shelters/:shelterId', getShelterById);

// Collection points & saved address routes (My Donations)
router.get('/collection-points', listCollectionPoints);
router.get('/addresses', listAddresses);
router.post('/addresses', createAddress);
router.patch('/addresses/:addressId', updateAddress);
router.delete('/addresses/:addressId', deleteAddress);

// Donor donation routes
router.post('/donations', createDonation);
router.get('/donations', listDonations);
router.get('/donations/:id', getDonationById);
router.patch('/donations/:id', updateDonation);
router.patch('/donations/:id/cancel', cancelDonation);
router.post('/donations/:id/drop-off', dropOffDonation);

// Automatic matching activity, matches & upcoming collection-point pickup routes
router.post('/matching/run', runAutoMatching);
router.get('/matching-activity', getMatchingActivity);
router.get('/matching-activity/:id', getMatchingActivityById);
router.get('/matches/summary', getMatchesSummary);
router.get('/matches', listMatches);
router.get('/pickups', getUpcomingPickups);
router.get('/pickups/:id', getPickupById);

// Donor notification routes
router.get('/notifications', getNotifications);
router.patch('/notifications/read-all', readAllNotifications);
router.patch('/notifications/:notificationId/read', readNotification);

export default router;
