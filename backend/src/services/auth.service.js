import bcrypt from 'bcryptjs';
import {
  createUser,
  findUserByEmail,
  findUserById,
  updateUserById,
  recordSignInEvent,
} from '../repositories/user.repository.js';
import { upsertVolunteerSettings } from '../repositories/volunteer.repository.js';
import {
  storePrivateDocument,
  sanitizeDocumentMetadata,
} from '../utils/documentStorage.js';
import { env } from '../config/env.js';
import { generateToken } from '../utils/generateToken.js';
import { ApiError } from '../utils/apiResponse.js';

const SALT_ROUNDS = 10;

/**
 * Strips sensitive fields such as passwordHash before sending user data to clients.
 */
export const sanitizeUser = (user) => {
  if (!user) return null;
  const { passwordHash: _removed, ...safeUser } = user;
  return safeUser;
};

/**
 * Registers a new donor account. Public registration is strictly limited to DONOR role.
 */
export const registerDonor = async ({ fullName, email, password, phone, address }) => {
  const existingUser = await findUserByEmail(email);
  if (existingUser) {
    throw new ApiError(409, 'An account with this email already exists');
  }

  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  const passwordHash = await bcrypt.hash(password, salt);

  const createdUser = await createUser({
    fullName,
    email,
    passwordHash,
    role: 'DONOR',
    phone: phone ?? null,
    address: address ?? null,
  });

  const token = generateToken({
    sub: createdUser.userId,
    email: createdUser.email,
    role: createdUser.role,
  });

  return {
    user: sanitizeUser(createdUser),
    token,
  };
};

/**
 * Authenticates an existing donor and returns a signed JWT.
 */
export const loginDonor = async ({ email, password }) => {
  const user = await findUserByEmail(email);
  if (!user) {
    await recordSignInEvent({
      email,
      accountType: null,
      loginStatus: 'FAILED',
    });
    throw new ApiError(401, 'Invalid email or password');
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    await recordSignInEvent({
      email: user.email,
      accountType: user.role,
      loginStatus: 'FAILED',
    });
    throw new ApiError(401, 'Invalid email or password');
  }

  if (user.accountStatus === 'DEACTIVATED') {
    await recordSignInEvent({
      email: user.email,
      accountType: user.role,
      loginStatus: 'FAILED',
    });
    throw new ApiError(403, 'Account is deactivated. Please contact an administrator.');
  }

  const allowedLoginRoles = new Set(['DONOR', 'ADMIN', 'SHELTER', 'VOLUNTEER']);
  if (!allowedLoginRoles.has(user.role)) {
    await recordSignInEvent({
      email: user.email,
      accountType: user.role,
      loginStatus: 'FAILED',
    });
    throw new ApiError(403, 'Access denied. Login is not enabled for this role.');
  }

  // Require Admin approval before Shelter or Volunteer accounts can log in.
  // Existing DONOR and ADMIN login behavior is preserved unchanged.
  if (
    (user.role === 'SHELTER' || user.role === 'VOLUNTEER') &&
    user.approvalStatus !== 'APPROVED'
  ) {
    await recordSignInEvent({
      email: user.email,
      accountType: user.role,
      loginStatus: 'FAILED',
    });
    throw new ApiError(
      403,
      `Account is not approved for login (current status: ${user.approvalStatus || 'PENDING'}).`
    );
  }

  const token = generateToken({
    sub: user.userId,
    email: user.email,
    role: user.role,
  });

  await recordSignInEvent({
    email: user.email,
    accountType: user.role,
    loginStatus: 'SUCCESS',
  });

  return {
    user: sanitizeUser(user),
    token,
  };
};

/**
 * Fetches the authenticated user's safe profile details.
 */
export const getAuthenticatedUser = async (userId) => {
  const user = await findUserById(userId);
  if (!user) {
    throw new ApiError(404, 'Authenticated user not found');
  }
  return sanitizeUser(user);
};

/**
 * Registers a new Shelter account in PENDING approval status.
 * Validates and stores the verification document using the shared storage abstraction.
 */
export const registerShelter = async ({
  shelterName,
  contactPerson,
  email,
  phone,
  password,
  address,
  city,
  state,
  latitude,
  longitude,
  description,
  verificationDocument,
}) => {
  const existingUser = await findUserByEmail(email);
  if (existingUser) {
    throw new ApiError(409, 'An account with this email already exists');
  }

  // Validate and store document before creating the user record
  const storedDocument = await storePrivateDocument({
    userId: `pending-shelter-${email.toLowerCase()}`,
    originalFileName: verificationDocument.fileName,
    contentBase64: verificationDocument.contentBase64,
  });

  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  const passwordHash = await bcrypt.hash(password, salt);

  const createdUser = await createUser({
    fullName: shelterName,
    email,
    passwordHash,
    role: 'SHELTER',
    phone,
    address,
    approvalStatus: 'PENDING',
    accountStatus: 'ACTIVE',
    verificationDocument: storedDocument,
  });

  const enrichedUser = await updateUserById(createdUser.userId, {
    contactPerson,
    city,
    state,
    ...(latitude !== undefined ? { latitude, longitude } : {}),
    ...(description !== undefined ? { description } : {}),
  });

  const safeUser = sanitizeUser(enrichedUser || createdUser);
  return {
    user: {
      ...safeUser,
      verificationDocument: sanitizeDocumentMetadata(safeUser.verificationDocument),
    },
  };
};

/**
 * Registers a new Volunteer account in PENDING approval status with UNAVAILABLE initial availability.
 */
export const registerVolunteer = async ({
  fullName,
  email,
  phone,
  password,
  address,
  preferredServiceAreas = [],
  maxTravelDistanceKm = 25,
  transportNotes = '',
  verificationDocument,
}) => {
  const existingUser = await findUserByEmail(email);
  if (existingUser) {
    throw new ApiError(409, 'An account with this email already exists');
  }

  let storedDocument = null;
  if (verificationDocument) {
    storedDocument = await storePrivateDocument({
      userId: `pending-volunteer-${email.toLowerCase()}`,
      originalFileName: verificationDocument.fileName,
      contentBase64: verificationDocument.contentBase64,
    });
  }

  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  const passwordHash = await bcrypt.hash(password, salt);

  const createdUser = await createUser({
    fullName,
    email,
    passwordHash,
    role: 'VOLUNTEER',
    phone,
    address,
    approvalStatus: 'PENDING',
    accountStatus: 'ACTIVE',
    verificationDocument: storedDocument,
  });

  // Initial availability is strictly UNAVAILABLE until Admin approves the account
  await upsertVolunteerSettings(createdUser.userId, {
    availability: 'UNAVAILABLE',
    preferredServiceAreas,
    maxTravelDistanceKm,
    transportNotes,
  });

  const safeUser = sanitizeUser(createdUser);
  return {
    user: {
      ...safeUser,
      verificationDocument: sanitizeDocumentMetadata(safeUser.verificationDocument),
    },
    availability: 'UNAVAILABLE',
  };
};

/**
 * Optional development-only Admin seed using environment variables.
 * Never runs in production and never overwrites an existing Admin account.
 */
export const seedDevAdmin = async (overrides = {}) => {
  const nodeEnv = overrides.nodeEnv ?? env.nodeEnv;
  const email = (overrides.email ?? env.devAdminEmail ?? '').trim().toLowerCase();
  const password = overrides.password ?? env.devAdminPassword ?? '';
  const name = (overrides.name ?? env.devAdminName ?? '').trim();

  if (nodeEnv !== 'development') {
    return { status: 'SKIPPED', reason: `Disabled when NODE_ENV=${nodeEnv}` };
  }

  if (!email || !password || !name) {
    return {
      status: 'SKIPPED',
      reason: 'DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD, and DEV_ADMIN_NAME must all be configured',
    };
  }

  if (password.length < 8) {
    return {
      status: 'FAILED',
      reason: 'DEV_ADMIN_PASSWORD must be at least 8 characters long',
    };
  }

  const existing = await findUserByEmail(email);
  if (existing) {
    return {
      status: 'SKIPPED',
      reason: 'An account with DEV_ADMIN_EMAIL already exists',
      email,
    };
  }

  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  const passwordHash = await bcrypt.hash(password, salt);

  await createUser({
    fullName: name,
    email,
    passwordHash,
    role: 'ADMIN',
    approvalStatus: 'APPROVED',
    accountStatus: 'ACTIVE',
  });

  return {
    status: 'CREATED',
    reason: 'Development Admin account created successfully',
    email,
  };
};

/**
 * Changes the password for an authenticated user after verifying currentPassword.
 */
export const changeUserPassword = async (userId, { currentPassword, newPassword }) => {
  const user = await findUserById(userId);
  if (!user) {
    throw new ApiError(404, 'User not found');
  }

  const isCurrentValid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!isCurrentValid) {
    throw new ApiError(401, 'Current password is incorrect');
  }

  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  const passwordHash = await bcrypt.hash(newPassword, salt);

  const updated = await updateUserById(userId, { passwordHash });
  if (!updated) {
    throw new ApiError(404, 'User not found');
  }

  return { changed: true };
};
