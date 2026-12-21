import { verifyToken } from '../utils/generateToken.js';
import { findUserById } from '../repositories/user.repository.js';
import { ApiError } from '../utils/apiResponse.js';

/**
 * Verifies the Bearer JWT from the Authorization header and attaches req.user.
 */
export const authenticate = async (req, _res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(401, 'Authentication token is required');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new ApiError(401, 'Authentication token is required');
    }

    let decoded;
    try {
      decoded = verifyToken(token);
    } catch {
      throw new ApiError(401, 'Invalid or expired authentication token');
    }

    const user = await findUserById(decoded.sub);
    if (!user) {
      throw new ApiError(401, 'User associated with this token no longer exists');
    }

    if (user.accountStatus === 'DEACTIVATED') {
      throw new ApiError(403, 'Account is deactivated. Please contact an administrator.');
    }

    req.user = {
      userId: user.userId,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      accountStatus: user.accountStatus || 'ACTIVE',
    };

    return next();
  } catch (error) {
    return next(error);
  }
};
