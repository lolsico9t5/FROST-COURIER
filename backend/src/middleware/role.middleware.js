import { ApiError } from '../utils/apiResponse.js';

/**
 * Restricts route access to users whose role is in allowedRoles.
 *
 * @param {...string} allowedRoles - Permitted role keys (e.g., 'DONOR')
 */
export const authorizeRoles = (...allowedRoles) => {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, 'Access denied: insufficient role permissions'));
    }

    return next();
  };
};
