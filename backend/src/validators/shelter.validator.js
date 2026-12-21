import { z } from 'zod';

const PRIORITY_VALUES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const STATUS_VALUES = [
  'DRAFT',
  'OPEN',
  'PARTIALLY_FULFILLED',
  'FULFILLED',
  'CANCELLED',
];

const parseNumericCoordinate = (val) => {
  if (typeof val === 'string' && val.trim() !== '') {
    return Number(val);
  }
  return val;
};

const optionalLatitude = z
  .preprocess(
    parseNumericCoordinate,
    z
      .number({ invalid_type_error: 'Latitude must be a valid number' })
      .finite('Latitude must be a finite number')
      .min(-90, 'Latitude must be between -90 and 90')
      .max(90, 'Latitude must be between -90 and 90')
  )
  .optional();

const optionalLongitude = z
  .preprocess(
    parseNumericCoordinate,
    z
      .number({ invalid_type_error: 'Longitude must be a valid number' })
      .finite('Longitude must be a finite number')
      .min(-180, 'Longitude must be between -180 and 180')
      .max(180, 'Longitude must be between -180 and 180')
  )
  .optional();

const receivingLocationSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    address: z
      .string({ required_error: 'Receiving address is required' })
      .trim()
      .min(5, 'Receiving address must be at least 5 characters')
      .max(255, 'Receiving address must not exceed 255 characters'),
    city: z.string().trim().min(2).max(100).optional(),
    district: z.string().trim().min(2).max(100).optional(),
    state: z.string().trim().min(2).max(100).optional(),
    pinCode: z.string().trim().min(3).max(20).optional(),
    latitude: optionalLatitude,
    longitude: optionalLongitude,
  })
  .refine(
    (loc) =>
      (loc.latitude === undefined && loc.longitude === undefined) ||
      (loc.latitude !== undefined && loc.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  );

const dateOrDateTimeString = z
  .string({ required_error: 'requiredByDate is required' })
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: 'requiredByDate must be a valid ISO date or date-time string',
  });

export const createShelterRequestSchema = z.object({
  itemCategory: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z
      .string({ required_error: 'itemCategory is required' })
      .min(2, 'itemCategory must be at least 2 characters')
      .max(60, 'itemCategory must not exceed 60 characters')
  ),
  itemName: z
    .string({ required_error: 'itemName is required' })
    .trim()
    .min(2, 'itemName must be at least 2 characters')
    .max(120, 'itemName must not exceed 120 characters'),
  quantityRequired: z
    .coerce
    .number({ invalid_type_error: 'quantityRequired must be a number' })
    .int('quantityRequired must be a whole number')
    .positive('quantityRequired must be greater than 0')
    .max(100000, 'quantityRequired cannot exceed 100000'),
  unit: z
    .string()
    .trim()
    .min(1, 'unit cannot be empty')
    .max(40, 'unit must not exceed 40 characters')
    .regex(
      /^[a-zA-Z][a-zA-Z0-9\s-]*$/,
      'unit must start with a letter and contain only letters, numbers, spaces, or hyphens'
    )
    .default('items'),
  priority: z
    .preprocess(
      (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
      z.enum(PRIORITY_VALUES, {
        errorMap: () => ({
          message: `priority must be one of: ${PRIORITY_VALUES.join(', ')}`,
        }),
      })
    )
    .optional()
    .default('NORMAL'),
  requiredByDate: dateOrDateTimeString,
  receivingLocation: receivingLocationSchema,
  contactPerson: z
    .string({ required_error: 'contactPerson is required' })
    .trim()
    .min(2, 'contactPerson must be at least 2 characters')
    .max(100, 'contactPerson must not exceed 100 characters'),
  contactNumber: z
    .string({ required_error: 'contactNumber is required' })
    .trim()
    .min(7, 'contactNumber must be at least 7 characters')
    .max(20, 'contactNumber must not exceed 20 characters'),
  additionalInstructions: z
    .string()
    .trim()
    .max(500, 'additionalInstructions must not exceed 500 characters')
    .optional()
    .default(''),
  saveAsDraft: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
});

export const updateShelterRequestSchema = z
  .object({
    itemCategory: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
        z.string().min(2).max(60)
      )
      .optional(),
    itemName: z.string().trim().min(2).max(120).optional(),
    quantityRequired: z
      .coerce
      .number({ invalid_type_error: 'quantityRequired must be a number' })
      .int('quantityRequired must be a whole number')
      .positive('quantityRequired must be greater than 0')
      .max(100000, 'quantityRequired cannot exceed 100000')
      .optional(),
    unit: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[a-zA-Z][a-zA-Z0-9\s-]*$/)
      .optional(),
    priority: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
        z.enum(PRIORITY_VALUES)
      )
      .optional(),
    requiredByDate: dateOrDateTimeString.optional(),
    receivingLocation: receivingLocationSchema.optional(),
    contactPerson: z.string().trim().min(2).max(100).optional(),
    contactNumber: z.string().trim().min(7).max(20).optional(),
    additionalInstructions: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one editable request field must be provided',
  });

export const listShelterRequestsQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
    z.enum(STATUS_VALUES).optional()
  ),
  priority: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
    z.enum(PRIORITY_VALUES).optional()
  ),
  requiredByDate: z.string().trim().optional(),
  sortBy: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toLowerCase() : undefined),
      z.enum(['newest', 'oldest', 'priority']).optional()
    )
    .default('newest'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(10),
});

export const requestActionReasonSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .optional()
  .default({});

export const cancelDeliveryOrderSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .optional()
  .default({});

export const reduceDeliveryQuantitySchema = z.object({
  newQuantity: z.coerce
    .number({ invalid_type_error: 'newQuantity must be a number' })
    .int('newQuantity must be a whole number')
    .positive('newQuantity must be greater than 0'),
  reason: z.string().trim().max(300).optional(),
});

export const partialReplacementSchema = z.object({
  affectedQuantity: z.coerce
    .number({ invalid_type_error: 'affectedQuantity must be a number' })
    .int('affectedQuantity must be a whole number')
    .positive('affectedQuantity must be greater than 0'),
  replacementCategory: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z.string().min(2).max(60).optional()
    ),
  reason: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
});

export const discoverDonationsQuerySchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    category: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z.string().min(1).max(60).optional()
    ),
    pickupLocation: z.string().trim().max(120).optional(),
    minAvailableQuantity: z.coerce.number().int().positive().optional(),
    status: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z.enum(['PENDING', 'RECEIVED', 'MATCHED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED']).optional()
    ),
    latitude: optionalLatitude,
    longitude: optionalLongitude,
    maxDistanceKm: z
      .preprocess(
        parseNumericCoordinate,
        z.number().finite().positive().max(5000)
      )
      .optional(),
  })
  .refine(
    (q) =>
      (q.latitude === undefined && q.longitude === undefined) ||
      (q.latitude !== undefined && q.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  );

export const claimDonationSchema = z.object({
  requestId: z
    .string({ required_error: 'requestId is required' })
    .trim()
    .min(1, 'requestId cannot be empty'),
  quantity: z
    .coerce
    .number({ invalid_type_error: 'quantity must be a number' })
    .int('quantity must be a whole number')
    .positive('quantity must be greater than 0')
    .max(100000, 'quantity cannot exceed 100000'),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
});

export const listClaimsQuerySchema = z.object({
  status: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
    z.enum(['CONFIRMED', 'CANCELLED', 'COMPLETED']).optional()
  ),
});

export const updateDeliveryStatusSchema = z.object({
  status: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z.enum(['TRAVELLING_TO_PICKUP', 'PICKUP_CONFIRMED', 'IN_TRANSIT', 'DELIVERED'])
  ),
  note: z.string().trim().max(300).optional(),
});

export const liveLocationUpdateSchema = z.object({
  latitude: z
    .preprocess(parseNumericCoordinate, z.number().finite().min(-90).max(90)),
  longitude: z
    .preprocess(parseNumericCoordinate, z.number().finite().min(-180).max(180)),
  routeProgressPercent: z
    .preprocess(parseNumericCoordinate, z.number().finite().min(0).max(100))
    .optional(),
});

export const initiateRemappingSchema = z.object({
  reason: z.string().trim().min(3, 'Reason is required').max(300),
  allocations: z
    .array(
      z.object({
        targetShelterId: z.string().trim().min(1),
        targetRequestId: z.string().trim().min(1),
        quantity: z.coerce.number().int().positive(),
      })
    )
    .min(1, 'At least one destination allocation is required'),
});

export const respondRemappingSchema = z.object({
  decision: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z.enum(['CONFIRM', 'REJECT'])
  ),
  reason: z.string().trim().max(300).optional(),
});

export const initiateReturnSchema = z.object({
  reason: z.string().trim().min(3, 'Return reason is required').max(300),
  returnQuantity: z.coerce.number().int().positive(),
});

export const confirmReceiptSchema = z
  .object({
    deliveredQuantity: z.coerce.number().int().positive().optional(),
    note: z.string().trim().max(300).optional(),
  })
  .optional()
  .default({});

export const notificationsQuerySchema = z.object({
  category: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
    z.string().min(1).max(60).optional()
  ),
  unreadOnly: z
    .preprocess((val) => {
      if (val === undefined || val === '') return false;
      if (val === 'true' || val === true) return true;
      if (val === 'false' || val === false) return false;
      return val;
    }, z.boolean())
    .optional()
    .default(false),
});

export const createReceivingLocationSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    address: z.string().trim().min(5).max(255),
    city: z.string().trim().min(2).max(100).optional(),
    district: z.string().trim().min(2).max(100).optional(),
    state: z.string().trim().min(2).max(100).optional(),
    pinCode: z.string().trim().min(3).max(20).optional(),
    latitude: optionalLatitude,
    longitude: optionalLongitude,
    isDefault: z.boolean().optional().default(false),
  })
  .refine(
    (loc) =>
      (loc.latitude === undefined && loc.longitude === undefined) ||
      (loc.latitude !== undefined && loc.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  );

export const updateReceivingLocationSchema = z
  .object({
    label: z.string().trim().min(1).max(60).optional(),
    address: z.string().trim().min(5).max(255).optional(),
    city: z.string().trim().min(2).max(100).nullable().optional(),
    district: z.string().trim().min(2).max(100).nullable().optional(),
    state: z.string().trim().min(2).max(100).nullable().optional(),
    pinCode: z.string().trim().min(3).max(20).nullable().optional(),
    latitude: optionalLatitude,
    longitude: optionalLongitude,
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one location field must be provided',
  })
  .refine(
    (loc) =>
      (loc.latitude === undefined && loc.longitude === undefined) ||
      (loc.latitude !== undefined && loc.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  );

export const updateShelterProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100).optional(),
    phone: z.string().trim().min(7).max(20).nullable().optional(),
    address: z.string().trim().min(5).max(255).nullable().optional(),
    notificationPreferences: z
      .object({
        email: z.boolean().optional(),
        inApp: z.boolean().optional(),
        deliveryAlerts: z.boolean().optional(),
      })
      .strict()
      .optional(),
    language: z.string().trim().min(2).max(10).optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one profile field must be provided',
  });
