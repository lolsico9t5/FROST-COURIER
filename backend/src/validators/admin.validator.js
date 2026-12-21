import { z } from 'zod';

const MANAGED_ROLES = ['DONOR', 'VOLUNTEER', 'SHELTER'];
const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];
const ACCOUNT_STATUSES = ['ACTIVE', 'DEACTIVATED'];

export const adminUsersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  accountType: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(MANAGED_ROLES, {
          errorMap: () => ({
            message: `accountType must be one of: ${MANAGED_ROLES.join(', ')}`,
          }),
        })
        .optional()
    ),
  approvalStatus: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(APPROVAL_STATUSES, {
          errorMap: () => ({
            message: `approvalStatus must be one of: ${APPROVAL_STATUSES.join(', ')}`,
          }),
        })
        .optional()
    ),
  accountStatus: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(ACCOUNT_STATUSES, {
          errorMap: () => ({
            message: `accountStatus must be one of: ${ACCOUNT_STATUSES.join(', ')}`,
          }),
        })
        .optional()
    ),
  page: z
    .coerce
    .number({ invalid_type_error: 'page must be a number' })
    .int('page must be a whole number')
    .min(1, 'page must be at least 1')
    .optional()
    .default(1),
  limit: z
    .coerce
    .number({ invalid_type_error: 'limit must be a number' })
    .int('limit must be a whole number')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit cannot exceed 100')
    .optional()
    .default(10),
});

export const adminListLimitSchema = z.object({
  limit: z
    .coerce
    .number({ invalid_type_error: 'limit must be a number' })
    .int('limit must be a whole number')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit cannot exceed 100')
    .optional()
    .default(10),
});

export const adminRejectSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Rejection reason must be at least 3 characters')
      .max(300, 'Rejection reason must not exceed 300 characters')
      .optional(),
  })
  .optional()
  .default({});

export const adminDeactivateSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(300, 'Deactivation reason must not exceed 300 characters')
      .optional(),
  })
  .optional()
  .default({});

export const uploadVerificationDocumentSchema = z.object({
  fileName: z
    .string({ required_error: 'fileName is required' })
    .trim()
    .min(1, 'fileName cannot be empty')
    .max(255, 'fileName must not exceed 255 characters'),
  contentBase64: z
    .string({ required_error: 'contentBase64 is required' })
    .trim()
    .min(1, 'contentBase64 cannot be empty'),
});
