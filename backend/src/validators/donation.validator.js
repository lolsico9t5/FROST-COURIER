import { z } from 'zod';

export const DONOR_DONATION_CATEGORIES = ['BLANKETS', 'JACKETS'];

const ALL_DONATION_CATEGORIES = [
  'BLANKETS',
  'JACKETS',
  'CLOTHING',
  'FOOD',
  'HYGIENE',
  'MEDICAL',
  'BEDDING',
  'BABY_SUPPLIES',
  'OTHER',
];

const dropOffMethodValidator = z
  .string()
  .optional()
  .refine((val) => val === undefined || val.toUpperCase() === 'DROP_OFF', {
    message: 'Only DROP_OFF donation method is supported. Donors do not request home pickups.',
  });

const unitValidator = z
  .string()
  .trim()
  .min(1, 'Unit cannot be empty')
  .max(40, 'Unit must not exceed 40 characters')
  .regex(
    /^[a-zA-Z][a-zA-Z0-9\s-]*$/,
    'Unit must start with a letter and contain only letters, numbers, spaces, or hyphens'
  );

const parseNumericCoordinate = (val) => {
  if (typeof val === 'string' && val.trim() !== '') {
    return Number(val);
  }
  return val;
};

const latitudeValidator = z.preprocess(
  parseNumericCoordinate,
  z
    .number({
      required_error: 'Latitude is required',
      invalid_type_error: 'Latitude must be a valid number',
    })
    .finite('Latitude must be a finite number')
    .min(-90, 'Latitude must be between -90 and 90')
    .max(90, 'Latitude must be between -90 and 90')
);

const longitudeValidator = z.preprocess(
  parseNumericCoordinate,
  z
    .number({
      required_error: 'Longitude is required',
      invalid_type_error: 'Longitude must be a valid number',
    })
    .finite('Longitude must be a finite number')
    .min(-180, 'Longitude must be between -180 and 180')
    .max(180, 'Longitude must be between -180 and 180')
);

const collectionPointSchema = z
  .object({
    id: z.string().trim().min(1).max(60).optional(),
    name: z.string().trim().min(2, 'Collection point name is required').max(120),
    address: z.string().trim().min(5, 'Collection point address is required').max(255),
    latitude: latitudeValidator.optional(),
    longitude: longitudeValidator.optional(),
  })
  .optional();

const pickupLocationSchema = z
  .object({
    addressText: z
      .string({ required_error: 'Pickup address is required' })
      .trim()
      .min(5, 'Pickup address must be at least 5 characters')
      .max(255, 'Pickup address must not exceed 255 characters'),
    latitude: latitudeValidator.nullable().optional(),
    longitude: longitudeValidator.nullable().optional(),
  })
  .refine(
    (loc) =>
      (loc.latitude == null && loc.longitude == null) ||
      (loc.latitude != null && loc.longitude != null),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  )
  .optional();

export const createDonationSchema = z.object({
  title: z
    .string({ required_error: 'Donation title is required' })
    .trim()
    .min(3, 'Title must be at least 3 characters')
    .max(120, 'Title must not exceed 120 characters'),
  category: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z.enum(DONOR_DONATION_CATEGORIES, {
      errorMap: () => ({
        message: `Category must be one of: ${DONOR_DONATION_CATEGORIES.join(', ')}`,
      }),
    })
  ),
  quantity: z
    .coerce
    .number({ invalid_type_error: 'Quantity must be a number' })
    .int('Quantity must be a whole number')
    .positive('Quantity must be greater than 0')
    .max(10000, 'Quantity cannot exceed 10000'),
  unit: unitValidator.default('items'),
  description: z
    .string()
    .trim()
    .max(500, 'Description must not exceed 500 characters')
    .optional()
    .default(''),
  collectionPointId: z
    .string()
    .trim()
    .min(1, 'Collection point ID cannot be empty')
    .max(60)
    .optional(),
  collectionPoint: collectionPointSchema,
  savedAddressId: z
    .string()
    .trim()
    .min(1, 'Saved address ID cannot be empty')
    .max(80)
    .optional(),
  preferredDropOffDate: z
    .string()
    .trim()
    .datetime({ message: 'preferredDropOffDate must be a valid ISO 8601 date-time string' })
    .optional(),
  condition: z
    .string()
    .trim()
    .min(1, 'Condition cannot be empty')
    .max(60, 'Condition must not exceed 60 characters')
    .optional(),
  pickupLocation: pickupLocationSchema,
  shelterNeedId: z
    .string()
    .trim()
    .min(1, 'Shelter need ID cannot be empty')
    .max(120)
    .optional(),
  shelterId: z
    .string()
    .trim()
    .min(1, 'Shelter ID cannot be empty')
    .max(120)
    .optional(),
  donationMethod: dropOffMethodValidator,
});

export const updateDonationSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, 'Title must be at least 3 characters')
      .max(120, 'Title must not exceed 120 characters')
      .optional(),
    category: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
        z.enum(DONOR_DONATION_CATEGORIES, {
          errorMap: () => ({
            message: `Category must be one of: ${DONOR_DONATION_CATEGORIES.join(', ')}`,
          }),
        })
      )
      .optional(),
    quantity: z
      .coerce
      .number({ invalid_type_error: 'Quantity must be a number' })
      .int('Quantity must be a whole number')
      .positive('Quantity must be greater than 0')
      .max(10000, 'Quantity cannot exceed 10000')
      .optional(),
    unit: unitValidator.optional(),
    description: z
      .string()
      .trim()
      .max(500, 'Description must not exceed 500 characters')
      .optional(),
    collectionPointId: z
      .string()
      .trim()
      .min(1, 'Collection point ID cannot be empty')
      .max(60)
      .optional(),
    collectionPoint: collectionPointSchema,
    savedAddressId: z
      .string()
      .trim()
      .min(1, 'Saved address ID cannot be empty')
      .max(80)
      .nullable()
      .optional(),
    preferredDropOffDate: z
      .string()
      .trim()
      .datetime({ message: 'preferredDropOffDate must be a valid ISO 8601 date-time string' })
      .nullable()
      .optional(),
    condition: z
      .string()
      .trim()
      .min(1, 'Condition cannot be empty')
      .max(60, 'Condition must not exceed 60 characters')
      .optional(),
    pickupLocation: pickupLocationSchema,
    donationMethod: dropOffMethodValidator,
  })
  .refine(
    (data) => Object.keys(data).some((key) => key !== 'donationMethod' && data[key] !== undefined),
    {
      message: 'At least one editable donation field must be provided',
    }
  );

export const cancelDonationSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(300, 'Cancellation reason must not exceed 300 characters')
      .optional(),
  })
  .optional()
  .default({});

export const createSavedAddressSchema = z.object({
  label: z
    .string({ required_error: 'Address label is required' })
    .trim()
    .min(1, 'Address label is required')
    .max(60, 'Address label must not exceed 60 characters'),
  addressLine: z
    .string({ required_error: 'Address line is required' })
    .trim()
    .min(5, 'Address line must be at least 5 characters')
    .max(255, 'Address line must not exceed 255 characters'),
  city: z
    .string()
    .trim()
    .min(2, 'City must be at least 2 characters')
    .max(100, 'City must not exceed 100 characters')
    .optional(),
  postalCode: z
    .string()
    .trim()
    .min(3, 'Postal code must be at least 3 characters')
    .max(20, 'Postal code must not exceed 20 characters')
    .optional(),
  latitude: latitudeValidator,
  longitude: longitudeValidator,
  isDefault: z.boolean().optional().default(false),
});

export const updateSavedAddressSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, 'Address label cannot be empty')
      .max(60, 'Address label must not exceed 60 characters')
      .optional(),
    addressLine: z
      .string()
      .trim()
      .min(5, 'Address line must be at least 5 characters')
      .max(255, 'Address line must not exceed 255 characters')
      .optional(),
    city: z
      .string()
      .trim()
      .min(2, 'City must be at least 2 characters')
      .max(100, 'City must not exceed 100 characters')
      .nullable()
      .optional(),
    postalCode: z
      .string()
      .trim()
      .min(3, 'Postal code must be at least 3 characters')
      .max(20, 'Postal code must not exceed 20 characters')
      .nullable()
      .optional(),
    latitude: latitudeValidator.optional(),
    longitude: longitudeValidator.optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one address field must be provided for update',
  });

const normalizeDonorProfilePhone = (value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^\+91\s+/, '+91');
};

const isValidDonorProfilePhone = (value) =>
  /^(?:\+91)?[6-9]\d{9}$/.test(value) || /^\+[1-8]\d{9,14}$/.test(value);

export const updateDonorProfileSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(100, 'Full name must not exceed 100 characters')
      .optional(),
    phone: z.preprocess(
      normalizeDonorProfilePhone,
      z
        .string()
        .refine(isValidDonorProfilePhone, {
          message:
            'Phone number must be a valid 10-digit Indian mobile number starting with 6-9 (optional +91 prefix)',
        })
        .nullable()
        .optional()
    ),
    address: z
      .string()
      .trim()
      .min(5, 'Address must be at least 5 characters')
      .max(255, 'Address must not exceed 255 characters')
      .nullable()
      .optional(),
    details: z
      .string()
      .trim()
      .max(500, 'Details must not exceed 500 characters')
      .nullable()
      .optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one profile field (fullName, phone, address, or details) must be provided',
  });

export const uploadDonorDocumentSchema = z.object({
  fileName: z
    .string({ required_error: 'Document fileName is required' })
    .trim()
    .min(1, 'fileName cannot be empty')
    .max(255),
  contentBase64: z
    .string({ required_error: 'Document contentBase64 is required' })
    .trim()
    .min(1, 'contentBase64 cannot be empty'),
});

export const dropOffDonationSchema = z
  .object({
    dropOffNotes: z
      .string()
      .trim()
      .max(300, 'Drop-off notes must not exceed 300 characters')
      .optional(),
    receivedAt: z
      .string()
      .trim()
      .datetime({ message: 'receivedAt must be a valid ISO 8601 date-time string' })
      .optional(),
  })
  .optional()
  .default({});

const MATCH_STATUS_VALUES = ['MATCHED', 'UNMATCHED'];
const PICKUP_STATUS_VALUES = ['SCHEDULED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'];

export const matchingActivityQuerySchema = z.object({
  status: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(MATCH_STATUS_VALUES, {
          errorMap: () => ({
            message: `Match status must be one of: ${MATCH_STATUS_VALUES.join(', ')}`,
          }),
        })
        .optional()
    ),
  category: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(ALL_DONATION_CATEGORIES, {
          errorMap: () => ({
            message: `Category must be one of: ${ALL_DONATION_CATEGORIES.join(', ')}`,
          }),
        })
        .optional()
    ),
});

export const pickupQuerySchema = z.object({
  status: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(PICKUP_STATUS_VALUES, {
          errorMap: () => ({
            message: `Pickup status must be one of: ${PICKUP_STATUS_VALUES.join(', ')}`,
          }),
        })
        .optional()
    ),
  includeAll: z
    .preprocess((val) => {
      if (val === undefined || val === '') return false;
      if (val === 'true' || val === true) return true;
      if (val === 'false' || val === false) return false;
      return val;
    }, z.boolean({ invalid_type_error: 'includeAll must be true or false' }))
    .optional()
    .default(false),
});

export const dashboardQuerySchema = z.object({
  limit: z
    .coerce
    .number({ invalid_type_error: 'limit must be a number' })
    .int('limit must be a whole number')
    .min(1, 'limit must be at least 1')
    .max(20, 'limit cannot exceed 20')
    .optional()
    .default(5),
});

const optionalBooleanQuery = (defaultValue = false) =>
  z
    .preprocess((val) => {
      if (val === undefined || val === '') return defaultValue;
      if (val === 'true' || val === true) return true;
      if (val === 'false' || val === false) return false;
      return val;
    }, z.boolean({ invalid_type_error: 'Boolean filter must be true or false' }))
    .optional()
    .default(defaultValue);

export const shelterQuerySchema = z
  .object({
    activeOnly: optionalBooleanQuery(false),
    verifiedOnly: optionalBooleanQuery(false),
    category: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
      z
        .enum(ALL_DONATION_CATEGORIES, {
          errorMap: () => ({
            message: `Category must be one of: ${ALL_DONATION_CATEGORIES.join(', ')}`,
          }),
        })
        .optional()
    ),
    latitude: latitudeValidator.optional(),
    longitude: longitudeValidator.optional(),
    maxDistanceKm: z
      .preprocess(
        parseNumericCoordinate,
        z
          .number({ invalid_type_error: 'maxDistanceKm must be a valid number' })
          .finite('maxDistanceKm must be a finite number')
          .positive('maxDistanceKm must be greater than 0')
          .max(5000, 'maxDistanceKm cannot exceed 5000')
      )
      .optional(),
  })
  .refine(
    (data) =>
      (data.latitude === undefined && data.longitude === undefined) ||
      (data.latitude !== undefined && data.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together for nearby filtering',
    }
  );

export const shelterPriorityQuerySchema = z.object({
  category: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toUpperCase() : undefined),
    z
      .enum(ALL_DONATION_CATEGORIES, {
        errorMap: () => ({
          message: `Category must be one of: ${ALL_DONATION_CATEGORIES.join(', ')}`,
        }),
      })
      .optional()
  ),
  eligibleOnly: optionalBooleanQuery(true),
});
