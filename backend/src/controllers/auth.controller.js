import {
  registerDonor,
  registerShelter,
  registerVolunteer,
  loginDonor,
  getAuthenticatedUser,
  changeUserPassword,
} from '../services/auth.service.js';
import {
  registerSchema,
  registerShelterSchema,
  registerVolunteerSchema,
  loginSchema,
  changePasswordSchema,
} from '../validators/auth.validator.js';
import { sendSuccess } from '../utils/apiResponse.js';

/**
 * POST /api/auth/register
 * Registers a new Donor account.
 */
export const register = async (req, res, next) => {
  try {
    const validatedData = registerSchema.parse(req.body ?? {});
    const result = await registerDonor(validatedData);

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Donor registered successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/auth/register/shelter
 * Registers a new Shelter account in PENDING approval status.
 */
export const registerShelterController = async (req, res, next) => {
  try {
    const validatedData = registerShelterSchema.parse(req.body ?? {});
    const result = await registerShelter(validatedData);

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Shelter registration submitted and pending admin approval',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/auth/register/volunteer
 * Registers a new Volunteer account in PENDING approval status (UNAVAILABLE).
 */
export const registerVolunteerController = async (req, res, next) => {
  try {
    const validatedData = registerVolunteerSchema.parse(req.body ?? {});
    const result = await registerVolunteer(validatedData);

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Volunteer registration submitted and pending admin approval',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/auth/login
 * Authenticates an existing Donor account.
 */
export const login = async (req, res, next) => {
  try {
    const validatedData = loginSchema.parse(req.body ?? {});
    const result = await loginDonor(validatedData);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Login successful',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/auth/me
 * Returns the currently authenticated Donor's profile.
 */
export const getCurrentUser = async (req, res, next) => {
  try {
    const user = await getAuthenticatedUser(req.user.userId);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Authenticated user retrieved successfully',
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/auth/change-password
 * Changes the authenticated user's password.
 */
export const changePassword = async (req, res, next) => {
  try {
    const validatedData = changePasswordSchema.parse(req.body ?? {});
    const result = await changeUserPassword(req.user.userId, validatedData);

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Password changed successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};
