import { Router } from 'express';
import {
  getDashboard,
  getRecentUserRegistrations,
  getRecentSignInEvents,
  listUsers,
  getUserById,
  uploadVerificationDocument,
  getVerificationDocument,
  approveUser,
  rejectUser,
  deactivateUser,
  listAuditLogs,
  listNeeds,
  updateNeed,
  cancelNeed,
} from '../controllers/admin.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { authorizeRoles } from '../middleware/role.middleware.js';

const router = Router();

// All Admin routes reuse existing JWT authentication and strictly require ADMIN role
router.use(authenticate, authorizeRoles('ADMIN'));

// Stage 1: Admin Dashboard
router.get('/dashboard', getDashboard);
router.get('/registrations/recent', getRecentUserRegistrations);
router.get('/sign-in-events', getRecentSignInEvents);

// Stage 2: Users, Verification Documents & Approvals
router.get('/users', listUsers);
router.get('/users/:userId', getUserById);
router.post('/users/:userId/document', uploadVerificationDocument);
router.get('/users/:userId/document', getVerificationDocument);
router.patch('/users/:userId/approve', approveUser);
router.patch('/users/:userId/reject', rejectUser);
router.patch('/users/:userId/deactivate', deactivateUser);
router.get('/audit-logs', listAuditLogs);

// Stage 3: Shelter Needs Management
router.get('/needs', listNeeds);
router.patch('/needs/:requestId', updateNeed);
router.patch('/needs/:requestId/cancel', cancelNeed);

export default router;
