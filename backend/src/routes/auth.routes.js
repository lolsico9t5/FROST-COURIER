import { Router } from 'express';
import {
  register,
  registerShelterController,
  registerVolunteerController,
  login,
  getCurrentUser,
  changePassword,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { authorizeRoles } from '../middleware/role.middleware.js';

const router = Router();

router.post('/register', register);
router.post('/register/shelter', registerShelterController);
router.post('/register/volunteer', registerVolunteerController);
router.post('/login', login);
router.get('/me', authenticate, authorizeRoles('DONOR'), getCurrentUser);
router.post('/change-password', authenticate, changePassword);

export default router;
