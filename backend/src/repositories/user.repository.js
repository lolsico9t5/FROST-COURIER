import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { userDynamoDbRepository } from './dynamodb/user.dynamodb.repository.js';

/**
 * Temporary in-memory user repository with thin STORAGE_BACKEND dispatch.
 * Defaults to STORAGE_BACKEND=memory; routes to DynamoDB when STORAGE_BACKEND=dynamodb.
 */
const usersById = new Map();
const userIdByEmail = new Map();
const signInEvents = [];
const auditLogs = [];

const cloneUser = (user) => {
  if (!user) return null;
  return {
    ...user,
    verificationDocument: user.verificationDocument
      ? { ...user.verificationDocument }
      : null,
  };
};

export const createUser = async ({
  fullName,
  email,
  passwordHash,
  role,
  phone = null,
  address = null,
  approvalStatus = role === 'ADMIN' ? 'APPROVED' : 'PENDING',
  accountStatus = 'ACTIVE',
  verificationDocument = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.createUser({
      fullName,
      email,
      passwordHash,
      role,
      phone,
      address,
      approvalStatus,
      accountStatus,
      verificationDocument,
    });
  }
  const normalizedEmail = email.toLowerCase();
  const now = new Date().toISOString();
  const user = {
    userId: randomUUID(),
    fullName,
    email: normalizedEmail,
    passwordHash,
    role,
    accountStatus,
    approvalStatus,
    approvedBy: null,
    approvedAt: null,
    rejectionReason: null,
    verificationDocument: verificationDocument
      ? { ...verificationDocument }
      : null,
    phone,
    address,
    createdAt: now,
    updatedAt: now,
  };

  usersById.set(user.userId, user);
  userIdByEmail.set(normalizedEmail, user.userId);

  return cloneUser(user);
};

export const findUserByEmail = async (email) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.findUserByEmail(email);
  }
  if (!email) return null;
  const userId = userIdByEmail.get(email.toLowerCase());
  if (!userId) return null;
  return cloneUser(usersById.get(userId));
};

export const findUserById = async (userId) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.findUserById(userId);
  }
  if (!userId) return null;
  return cloneUser(usersById.get(userId));
};

export const findAllUsers = async ({
  role,
  roles,
  accountStatus,
  approvalStatus,
  search,
} = {}) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.findAllUsers({
      role,
      roles,
      accountStatus,
      approvalStatus,
      search,
    });
  }
  const results = [];
  const normalizedSearch = search ? search.trim().toLowerCase() : null;

  for (const user of usersById.values()) {
    if (role && user.role !== role) continue;
    if (Array.isArray(roles) && !roles.includes(user.role)) continue;
    if (accountStatus && user.accountStatus !== accountStatus) continue;
    if (approvalStatus && user.approvalStatus !== approvalStatus) continue;
    if (normalizedSearch) {
      const matchesName = user.fullName.toLowerCase().includes(normalizedSearch);
      const matchesEmail = user.email.toLowerCase().includes(normalizedSearch);
      if (!matchesName && !matchesEmail) continue;
    }
    results.push(cloneUser(user));
  }

  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const updateUserById = async (userId, updates) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.updateUserById(userId, updates);
  }
  const existing = usersById.get(userId);
  if (!existing) return null;

  const updatedUser = {
    ...existing,
    ...updates,
    userId: existing.userId,
    role: existing.role,
    accountStatus: existing.accountStatus || 'ACTIVE',
    approvalStatus: existing.approvalStatus || 'PENDING',
    updatedAt: new Date().toISOString(),
  };

  usersById.set(userId, updatedUser);
  return cloneUser(updatedUser);
};

/**
 * Admin-scoped update helper for approval status, account status, and verification document metadata.
 */
export const updateUserAdminFields = async (userId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.updateUserAdminFields(userId, updates, options);
  }
  const existing = usersById.get(userId);
  if (!existing) return null;

  const allowedKeys = [
    'approvalStatus',
    'accountStatus',
    'approvedBy',
    'approvedAt',
    'rejectionReason',
    'verificationDocument',
  ];

  const safeUpdates = {};
  for (const key of allowedKeys) {
    if (updates[key] !== undefined) {
      safeUpdates[key] =
        key === 'verificationDocument' && updates[key] !== null
          ? { ...updates[key] }
          : updates[key];
    }
  }

  const updatedUser = {
    ...existing,
    ...safeUpdates,
    userId: existing.userId,
    role: existing.role,
    updatedAt: new Date().toISOString(),
  };

  usersById.set(userId, updatedUser);
  return cloneUser(updatedUser);
};

/**
 * Records a login attempt event without storing passwords, hashes, or JWT tokens.
 */
export const recordSignInEvent = async ({ email, accountType = null, loginStatus }) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.recordSignInEvent({ email, accountType, loginStatus });
  }
  const event = {
    eventId: randomUUID(),
    email: email ? String(email).trim().toLowerCase() : 'unknown',
    accountType,
    loginStatus, // 'SUCCESS' | 'FAILED'
    timestamp: new Date().toISOString(),
  };

  signInEvents.unshift(event);
  return { ...event };
};

export const findRecentSignInEvents = async ({ limit = 20 } = {}) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.findRecentSignInEvents({ limit });
  }
  return signInEvents.slice(0, limit).map((event) => ({ ...event }));
};

/**
 * Records an administrative action audit entry.
 */
export const createAuditLog = async ({
  adminId,
  targetUserId,
  action,
  previousStatus,
  newStatus,
  details = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.createAuditLog({
      adminId,
      targetUserId,
      action,
      previousStatus,
      newStatus,
      details,
    });
  }
  const entry = {
    auditId: randomUUID(),
    adminId,
    targetUserId,
    action,
    previousStatus,
    newStatus,
    details,
    timestamp: new Date().toISOString(),
  };

  auditLogs.unshift(entry);
  return { ...entry };
};

export const findAuditLogs = async ({ targetUserId, limit = 50 } = {}) => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.findAuditLogs({ targetUserId, limit });
  }
  const filtered = targetUserId
    ? auditLogs.filter((entry) => entry.targetUserId === targetUserId)
    : auditLogs;

  return filtered.slice(0, limit).map((entry) => ({ ...entry }));
};

export const clearUsers = async () => {
  if (env.isDynamoDbEnabled) {
    return userDynamoDbRepository.clearUsers();
  }
  usersById.clear();
  userIdByEmail.clear();
  signInEvents.length = 0;
  auditLogs.length = 0;
};
