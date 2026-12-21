import { z } from 'zod';

const normalizePhoneInput = (value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.replace(/^\+91\s+/, '+91');
};

const isValidRegistrationPhone = (value) =>
  /^(?:\+91)?[6-9]\d{9}$/.test(value) || /^\+[1-8]\d{9,14}$/.test(value);

export const registerSchema = z.object({
  fullName: z
    .string({ required_error: 'Full name is required' })
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(100, 'Full name must not exceed 100 characters'),
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address'),
  password: z
    .string({ required_error: 'Password is required' })
    .min(8, 'Password must be at least 8 characters long')
    .max(128, 'Password must not exceed 128 characters'),
  phone: z.preprocess(
    normalizePhoneInput,
    z
      .string()
      .refine(isValidRegistrationPhone, {
        message:
          'Phone number must be a valid 10-digit Indian mobile number starting with 6-9 (optional +91 prefix)',
      })
      .optional()
  ),
  address: z
    .string()
    .trim()
    .min(5, 'Address must be at least 5 characters')
    .max(255, 'Address must not exceed 255 characters')
    .optional(),
  role: z
    .string()
    .optional()
    .refine((value) => value === undefined || value.toUpperCase() === 'DONOR', {
      message: 'Public registration is restricted to Donor accounts only',
    }),
});

export const loginSchema = z.object({
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address'),
  password: z
    .string({ required_error: 'Password is required' })
    .min(1, 'Password is required'),
});

const parseNumericCoord = (val) => {
  if (typeof val === 'string' && val.trim() !== '') {
    return Number(val);
  }
  return val;
};

const verificationDocumentInputSchema = z.object({
  fileName: z
    .string({ required_error: 'Verification document fileName is required' })
    .trim()
    .min(1, 'fileName cannot be empty')
    .max(255),
  contentBase64: z
    .string({ required_error: 'Verification document contentBase64 is required' })
    .trim()
    .min(1, 'contentBase64 cannot be empty'),
});

export const registerShelterSchema = z
  .object({
    shelterName: z
      .string({ required_error: 'Shelter name is required' })
      .trim()
      .min(2, 'Shelter name must be at least 2 characters')
      .max(120, 'Shelter name must not exceed 120 characters'),
    contactPerson: z
      .string({ required_error: 'Contact person name is required' })
      .trim()
      .min(2, 'Contact person name must be at least 2 characters')
      .max(100, 'Contact person name must not exceed 100 characters'),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Please provide a valid email address'),
    phone: z
      .string({ required_error: 'Phone number is required' })
      .trim()
      .min(7, 'Phone number must be at least 7 characters')
      .max(20, 'Phone number must not exceed 20 characters'),
    password: z
      .string({ required_error: 'Password is required' })
      .min(8, 'Password must be at least 8 characters long')
      .max(128, 'Password must not exceed 128 characters'),
    address: z
      .string({ required_error: 'Shelter address is required' })
      .trim()
      .min(5, 'Shelter address must be at least 5 characters')
      .max(255, 'Shelter address must not exceed 255 characters'),
    city: z
      .string({ required_error: 'City is required' })
      .trim()
      .min(2, 'City must be at least 2 characters')
      .max(100),
    state: z
      .string({ required_error: 'State is required' })
      .trim()
      .min(2, 'State must be at least 2 characters')
      .max(100),
    latitude: z
      .preprocess(parseNumericCoord, z.number().finite().min(-90).max(90))
      .optional(),
    longitude: z
      .preprocess(parseNumericCoord, z.number().finite().min(-180).max(180))
      .optional(),
    description: z.string().trim().max(500).optional(),
    verificationDocument: verificationDocumentInputSchema,
  })
  .refine(
    (data) =>
      (data.latitude === undefined && data.longitude === undefined) ||
      (data.latitude !== undefined && data.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together',
    }
  );

export const registerVolunteerSchema = z.object({
  fullName: z
    .string({ required_error: 'Full name is required' })
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(100, 'Full name must not exceed 100 characters'),
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address'),
  phone: z.preprocess(
    normalizePhoneInput,
    z
      .string({ required_error: 'Phone number is required' })
      .refine(isValidRegistrationPhone, {
        message:
          'Phone number must be a valid 10-digit Indian mobile number starting with 6-9 (optional +91 prefix)',
      })
  ),
  password: z
    .string({ required_error: 'Password is required' })
    .min(8, 'Password must be at least 8 characters long')
    .max(128, 'Password must not exceed 128 characters'),
  address: z
    .string({ required_error: 'Address is required' })
    .trim()
    .min(5, 'Address must be at least 5 characters')
    .max(255, 'Address must not exceed 255 characters'),
  preferredServiceAreas: z
    .array(z.string().trim().min(1).max(100))
    .max(20)
    .optional()
    .default([]),
  maxTravelDistanceKm: z.coerce.number().positive().max(500).optional().default(25),
  transportNotes: z.string().trim().max(300).optional().default(''),
  verificationDocument: verificationDocumentInputSchema.optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string({ required_error: 'Current password is required' })
    .min(1, 'Current password is required'),
  newPassword: z
    .string({ required_error: 'New password is required' })
    .min(8, 'New password must be at least 8 characters long')
    .max(128, 'New password must not exceed 128 characters')
    .refine(
      (val) =>
        /[a-z]/.test(val) &&
        /[A-Z]/.test(val) &&
        /\d/.test(val) &&
        /[^A-Za-z0-9]/.test(val),
      {
        message:
          'New password must include uppercase, lowercase, a number, and a symbol',
      }
    ),
});
