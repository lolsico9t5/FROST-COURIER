import { z } from 'zod';

const parseNum = (val) => {
  if (typeof val === 'string' && val.trim() !== '') {
    return Number(val);
  }
  return val;
};

export const VOLUNTEER_DELIVERY_STATUSES = [
  'PENDING_VOLUNTEER',
  'VOLUNTEER_ASSIGNED',
  'EN_ROUTE_TO_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'REROUTE_PENDING',
  'REROUTED',
  'RETURN_PENDING',
  'RETURNING_TO_COLLECTION_POINT',
  'RETURNED_TO_COLLECTION_POINT',
  'DELIVERED',
  'CANCELLED',
];

export const discoverTasksQuerySchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    pickupArea: z.string().trim().max(120).optional(),
    destinationArea: z.string().trim().max(120).optional(),
    minQuantity: z.coerce.number().int().positive().optional(),
    maxQuantity: z.coerce.number().int().positive().optional(),
    maxDistanceKm: z
      .preprocess(parseNum, z.number().finite().positive().max(5000))
      .optional(),
    latitude: z
      .preprocess(parseNum, z.number().finite().min(-90).max(90))
      .optional(),
    longitude: z
      .preprocess(parseNum, z.number().finite().min(-180).max(180))
      .optional(),
    sortBy: z
      .preprocess(
        (val) => (typeof val === 'string' && val.trim() !== '' ? val.trim().toLowerCase() : undefined),
        z.enum(['newest', 'nearest_pickup', 'shortest_route']).optional()
      )
      .default('newest'),
  })
  .refine(
    (q) =>
      (q.latitude === undefined && q.longitude === undefined) ||
      (q.latitude !== undefined && q.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  );

export const confirmPickupSchema = z.object({
  collectedQuantity: z.coerce
    .number({ invalid_type_error: 'collectedQuantity must be a number' })
    .int('collectedQuantity must be a whole number')
    .positive('collectedQuantity must be greater than 0'),
  note: z.string().trim().max(300).optional(),
});

export const updateVolunteerDeliveryStatusSchema = z.object({
  status: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z.enum(VOLUNTEER_DELIVERY_STATUSES)
  ),
  note: z.string().trim().max(300).optional(),
});

export const updateVolunteerProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100).optional(),
    phone: z.string().trim().min(7).max(20).nullable().optional(),
    profileImageUrl: z.string().trim().url().max(500).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one profile field must be provided',
  });

export const updateVolunteerAvailabilitySchema = z.object({
  availability: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
    z.enum(['AVAILABLE', 'UNAVAILABLE'])
  ),
});

export const updateVolunteerPreferencesSchema = z
  .object({
    preferredServiceAreas: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    maxTravelDistanceKm: z.coerce.number().positive().max(500).optional(),
    preferredDeliveryTimes: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    pickupPreferences: z.string().trim().max(300).optional(),
    destinationPreferences: z.string().trim().max(300).optional(),
    transportNotes: z.string().trim().max(300).optional(),
    notificationPreferences: z
      .object({
        email: z.boolean().optional(),
        inApp: z.boolean().optional(),
        taskAlerts: z.boolean().optional(),
        deliveryUpdates: z.boolean().optional(),
      })
      .strict()
      .optional(),
    locationSharingEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one preference field must be provided',
  });

export const volunteerNotificationsQuerySchema = z.object({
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

export const splitDeliverySchema = z.object({
  keepQuantity: z.coerce.number().int().positive(),
  reason: z.string().trim().max(300).optional(),
});

export const proposeAlternativeSchema = z.object({
  targetShelterId: z.string().trim().min(1),
  targetRequestId: z.string().trim().min(1),
  quantity: z.coerce.number().int().positive(),
  reason: z.string().trim().min(3).max(300),
});

export const optionalReasonSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .optional()
  .default({});

export const requestReturnSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  returnQuantity: z.coerce.number().int().positive(),
});

export const confirmReturnSchema = z.object({
  returnedQuantity: z.coerce.number().int().positive(),
  note: z.string().trim().max(300).optional(),
});

export const updateVolunteerLocationSchema = z.object({
  latitude: z.preprocess(parseNum, z.number().finite().min(-90).max(90)),
  longitude: z.preprocess(parseNum, z.number().finite().min(-180).max(180)),
  timestamp: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), {
      message: 'timestamp must be a valid ISO date-time string',
    })
    .optional(),
  routeProgressPercent: z
    .preprocess(parseNum, z.number().finite().min(0).max(100))
    .optional(),
});
