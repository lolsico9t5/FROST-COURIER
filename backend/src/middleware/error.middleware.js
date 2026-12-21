import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { ApiError, sendError } from '../utils/apiResponse.js';

/**
 * Handles requests to undefined routes.
 */
export const notFoundHandler = (req, _res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

/**
 * Centralized Express error-handling middleware.
 */
export const errorHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    const formattedErrors = err.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));

    return sendError(res, {
      statusCode: 400,
      message: 'Validation failed',
      errors: formattedErrors,
    });
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return sendError(res, {
      statusCode: 400,
      message: 'Invalid JSON request body',
    });
  }

  if (err instanceof ApiError) {
    return sendError(res, {
      statusCode: err.statusCode,
      message: err.message,
      errors: err.errors,
    });
  }

  if (
    Number.isInteger(err?.statusCode) &&
    err.statusCode >= 400 &&
    err.statusCode < 600 &&
    err.statusCode !== 500
  ) {
    return sendError(res, {
      statusCode: err.statusCode,
      message: err.message,
    });
  }

  if (!env.isProduction) {
    console.error('Unhandled error:', err);
  }

  return sendError(res, {
    statusCode: 500,
    message: 'Internal server error',
  });
};
