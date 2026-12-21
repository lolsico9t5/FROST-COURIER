/**
 * Custom operational error class for predictable API error responses.
 */
export class ApiError extends Error {
  /**
   * @param {number} statusCode - HTTP status code
   * @param {string} message - Human-readable error message
   * @param {Array<object>|object|null} [errors=null] - Optional validation or field error details
   */
  constructor(statusCode, message, errors = null) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.errors = errors;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Sends a standardized JSON success response.
 */
export const sendSuccess = (
  res,
  { statusCode = 200, message = 'Success', data = null, meta = null } = {}
) => {
  const payload = {
    success: true,
    message,
  };

  if (data !== null) {
    payload.data = data;
  }

  if (meta !== null) {
    payload.meta = meta;
  }

  return res.status(statusCode).json(payload);
};

/**
 * Sends a standardized JSON error response.
 */
export const sendError = (
  res,
  { statusCode = 500, message = 'Internal server error', errors = null } = {}
) => {
  const payload = {
    success: false,
    message,
  };

  if (errors !== null) {
    payload.errors = errors;
  }

  return res.status(statusCode).json(payload);
};
