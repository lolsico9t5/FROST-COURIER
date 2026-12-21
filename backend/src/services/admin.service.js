import {
  findAllUsers,
  findUserById,
  updateUserAdminFields,
  findRecentSignInEvents,
  createAuditLog,
  findAuditLogs,
} from '../repositories/user.repository.js';
import {
  DONATION_STATUSES,
  findAllDonations,
  findAllShelters,
  findAllMatchingActivities,
  findAllPickups,
} from '../repositories/donation.repository.js';
import {
  findAllShelterRequests,
  findShelterRequestById,
  updateShelterRequestRecord,
} from '../repositories/shelter.repository.js';
import { env } from '../config/env.js';
import { sanitizeUser } from './auth.service.js';
import {
  storePrivateDocument,
  retrievePrivateDocument,
  deletePrivateDocument,
  sanitizeDocumentMetadata,
} from '../utils/documentStorage.js';
import { ApiError } from '../utils/apiResponse.js';

const MANAGED_ROLES = ['DONOR', 'VOLUNTEER', 'SHELTER'];

const formatAdminUserRecord = (user) => {
  const safe = sanitizeUser(user);
  return {
    userId: safe.userId,
    name: safe.fullName,
    email: safe.email,
    accountType: safe.role,
    phone: safe.phone ?? null,
    address: safe.address ?? null,
    registrationDate: safe.createdAt,
    approvalStatus: safe.approvalStatus || 'PENDING',
    accountStatus: safe.accountStatus || 'ACTIVE',
    approvedBy: safe.approvedBy ?? null,
    approvedAt: safe.approvedAt ?? null,
    rejectionReason: safe.rejectionReason ?? null,
    verificationDocument: sanitizeDocumentMetadata(safe.verificationDocument),
    updatedAt: safe.updatedAt,
  };
};

const getManagedUserOrThrow = async (userId) => {
  const user = await findUserById(userId);
  if (!user || !MANAGED_ROLES.includes(user.role)) {
    throw new ApiError(404, 'User account not found');
  }
  return user;
};

/**
 * STAGE 1: Dynamically calculates Admin dashboard statistics from existing repositories.
 */
export const getAdminDashboardStats = async () => {
  const [users, donations, shelters, matchingActivities, pickups] = await Promise.all([
    findAllUsers({ roles: MANAGED_ROLES }),
    findAllDonations(),
    findAllShelters(),
    findAllMatchingActivities(),
    findAllPickups(),
  ]);

  const activeMatchDonationIds = new Set();
  for (const activity of matchingActivities) {
    if (activity.status !== 'MATCHED') continue;
    activeMatchDonationIds.add(activity.donationId);
  }

  let activeMatches = 0;
  let totalDeliveries = 0;
  for (const donation of donations) {
    if (donation.status === DONATION_STATUSES.COMPLETED) {
      totalDeliveries += 1;
    }
    if (
      donation.status === DONATION_STATUSES.MATCHED ||
      donation.status === DONATION_STATUSES.IN_TRANSIT
    ) {
      activeMatches += 1;
    }
  }

  const totalVolunteers = users.filter((u) => u.role === 'VOLUNTEER').length;
  const pendingDonorApprovals = users.filter(
    (u) => u.role === 'DONOR' && (u.approvalStatus || 'PENDING') === 'PENDING'
  ).length;
  const pendingShelterApprovals = users.filter(
    (u) => u.role === 'SHELTER' && (u.approvalStatus || 'PENDING') === 'PENDING'
  ).length;
  const deactivatedAccounts = users.filter(
    (u) => (u.accountStatus || 'ACTIVE') === 'DEACTIVATED'
  ).length;

  return {
    totalDonations: donations.length,
    totalShelters: shelters.length,
    totalDeliveries,
    totalVolunteers,
    pendingDonorApprovals,
    pendingShelterApprovals,
    activeMatches,
    deactivatedAccounts,
    totalPickups: pickups.length,
    totalMatchedRecords: activeMatchDonationIds.size,
  };
};

/**
 * STAGE 1: Lists recent Donor, Volunteer, and Shelter registrations.
 * Sensitive document contents and password hashes are never included.
 */
export const getRecentRegistrations = async ({ limit = 10 } = {}) => {
  const users = await findAllUsers({ roles: MANAGED_ROLES });
  const registrations = users.slice(0, limit).map((user) => ({
    userId: user.userId,
    name: user.fullName,
    email: user.email,
    accountType: user.role,
    approvalStatus: user.approvalStatus || 'PENDING',
    registrationDate: user.createdAt,
  }));

  return {
    registrations,
    total: registrations.length,
  };
};

/**
 * STAGE 1: Lists recent sign-in events recorded by the shared auth flow.
 */
export const getRecentSignIns = async ({ limit = 10 } = {}) => {
  const events = await findRecentSignInEvents({ limit });
  return {
    events,
    total: events.length,
  };
};

/**
 * STAGE 2: Lists Donor, Volunteer, and Shelter accounts with search, filters, and pagination.
 */
export const listManagedUsers = async ({
  search,
  accountType,
  approvalStatus,
  accountStatus,
  page = 1,
  limit = 10,
} = {}) => {
  const matched = await findAllUsers({
    role: accountType,
    roles: accountType ? undefined : MANAGED_ROLES,
    approvalStatus,
    accountStatus,
    search,
  });

  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const paginatedUsers = matched.slice(offset, offset + limit).map(formatAdminUserRecord);

  return {
    users: paginatedUsers,
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
};

/**
 * STAGE 2: Retrieves individual Donor, Volunteer, or Shelter account details.
 */
export const getManagedUserById = async (userId) => {
  const user = await getManagedUserOrThrow(userId);
  return formatAdminUserRecord(user);
};

/**
 * STAGE 2: Stores a validated verification document via the storage abstraction
 * and links safe metadata to the target user record.
 */
export const uploadUserVerificationDocument = async (
  adminId,
  userId,
  { fileName, contentBase64 }
) => {
  const user = await getManagedUserOrThrow(userId);

  const stored = await storePrivateDocument({
    userId: user.userId,
    originalFileName: fileName,
    contentBase64,
  });

  // Replace any previously stored document cleanly
  if (user.verificationDocument?.storageKey) {
    await deletePrivateDocument(user.verificationDocument.storageKey);
  }

  const updated = await updateUserAdminFields(user.userId, {
    verificationDocument: stored,
  });

  await createAuditLog({
    adminId,
    targetUserId: user.userId,
    action: 'UPLOAD_VERIFICATION_DOCUMENT',
    previousStatus: user.verificationDocument ? 'UPLOADED' : 'MISSING',
    newStatus: 'UPLOADED',
    details: { fileName: stored.originalFileName, sizeBytes: stored.sizeBytes },
  });

  return sanitizeDocumentMetadata(updated.verificationDocument);
};

/**
 * STAGE 2: Retrieves private verification document metadata/content securely for Admin review.
 * Never exposes private storage paths or public URLs.
 */
export const getUserVerificationDocument = async (userId) => {
  const user = await getManagedUserOrThrow(userId);
  if (!user.verificationDocument?.storageKey) {
    throw new ApiError(404, 'No verification document found for this user');
  }

  const stored = await retrievePrivateDocument(user.verificationDocument.storageKey);
  if (!stored) {
    throw new ApiError(404, 'Stored verification document could not be retrieved');
  }

  return {
    userId: user.userId,
    document: sanitizeDocumentMetadata(user.verificationDocument),
    contentBase64: stored.buffer.toString('base64'),
  };
};

/**
 * STAGE 2: Approves a pending registration on the original user record and writes an audit log.
 */
export const approveUserAccount = async (adminId, userId) => {
  const user = await getManagedUserOrThrow(userId);
  const previousStatus = user.approvalStatus || 'PENDING';

  if (previousStatus !== 'PENDING') {
    throw new ApiError(
      409,
      `Cannot approve user account with approvalStatus ${previousStatus}. Only PENDING accounts can be approved.`
    );
  }

  const updated = await updateUserAdminFields(user.userId, {
    approvalStatus: 'APPROVED',
    approvedBy: adminId,
    approvedAt: new Date().toISOString(),
    rejectionReason: null,
  });

  const auditLog = await createAuditLog({
    adminId,
    targetUserId: user.userId,
    action: 'APPROVE_USER',
    previousStatus,
    newStatus: 'APPROVED',
  });

  return {
    user: formatAdminUserRecord(updated),
    auditLog,
  };
};

/**
 * STAGE 2: Rejects a registration that fails verification and writes an audit log.
 */
export const rejectUserAccount = async (adminId, userId, { reason } = {}) => {
  const user = await getManagedUserOrThrow(userId);
  const previousStatus = user.approvalStatus || 'PENDING';

  if (previousStatus !== 'PENDING') {
    throw new ApiError(
      409,
      `Cannot reject user account with approvalStatus ${previousStatus}. Only PENDING accounts can be rejected.`
    );
  }

  const updated = await updateUserAdminFields(user.userId, {
    approvalStatus: 'REJECTED',
    rejectionReason: reason ?? null,
    approvedBy: null,
    approvedAt: null,
  });

  const auditLog = await createAuditLog({
    adminId,
    targetUserId: user.userId,
    action: 'REJECT_USER',
    previousStatus,
    newStatus: 'REJECTED',
    details: reason ? { reason } : null,
  });

  return {
    user: formatAdminUserRecord(updated),
    auditLog,
  };
};

/**
 * STAGE 2: Deactivates an account on the original user record and writes an audit log.
 */
export const deactivateUserAccount = async (adminId, userId, { reason } = {}) => {
  const user = await getManagedUserOrThrow(userId);
  const previousStatus = user.accountStatus || 'ACTIVE';

  if (previousStatus === 'DEACTIVATED') {
    throw new ApiError(400, 'User account is already deactivated');
  }

  const updated = await updateUserAdminFields(user.userId, {
    accountStatus: 'DEACTIVATED',
  });

  const auditLog = await createAuditLog({
    adminId,
    targetUserId: user.userId,
    action: 'DEACTIVATE_USER',
    previousStatus,
    newStatus: 'DEACTIVATED',
    details: reason ? { reason } : null,
  });

  return {
    user: formatAdminUserRecord(updated),
    auditLog,
  };
};

/**
 * Retrieves administrative audit log entries.
 */
export const getAdminAuditLogs = async ({ targetUserId, limit = 50 } = {}) => {
  if (targetUserId || !env.isDynamoDbEnabled) {
    const logs = await findAuditLogs({ targetUserId, limit });
    return {
      logs,
      total: logs.length,
    };
  }

  const users = await findAllUsers({ limit: 50 });
  const perUserLogs = await Promise.all(
    users.map((u) => findAuditLogs({ targetUserId: u.userId, limit }))
  );
  const logs = perUserLogs
    .flat()
    .sort((a, b) => new Date(b.createdAt || b.timestamp || 0) - new Date(a.createdAt || a.timestamp || 0))
    .slice(0, limit);

  return {
    logs,
    total: logs.length,
  };
};

/**
 * STAGE 3: Lists shelter needs/requests across all shelters for Admin management.
 */
export const listAllShelterNeeds = async ({ status, priority } = {}) => {
  const [requests, users] = await Promise.all([
    findAllShelterRequests(),
    findAllUsers({ role: 'SHELTER' }),
  ]);

  const sheltersById = new Map(users.map((u) => [u.userId, u]));
  let items = requests.map((r) => {
    const shelter = sheltersById.get(r.shelterId);
    return {
      ...r,
      shelterName: shelter?.fullName || 'Shelter',
      shelterEmail: shelter?.email || null,
      isVerifiedNGO: shelter?.approvalStatus === 'APPROVED',
    };
  });

  if (status) {
    const s = String(status).trim().toUpperCase();
    items = items.filter((r) => r.status === s);
  }
  if (priority) {
    const p = String(priority).trim().toUpperCase();
    items = items.filter((r) => r.priority === p);
  }

  return {
    needs: items,
    total: items.length,
  };
};

/**
 * STAGE 3: Allows Admin to update a shelter need's editable fields.
 */
export const adminUpdateShelterNeed = async (adminId, requestId, updates = {}) => {
  const existing = await findShelterRequestById(requestId);
  if (!existing) {
    throw new ApiError(404, 'Shelter need not found');
  }
  if (existing.status === 'CANCELLED' || existing.status === 'FULFILLED') {
    throw new ApiError(409, `Cannot edit shelter need with status ${existing.status}`);
  }
  if (
    updates.quantityRequired !== undefined &&
    updates.quantityRequired < (existing.receivedQuantity || 0) + (existing.committedQuantity || 0)
  ) {
    throw new ApiError(
      400,
      'quantityRequired cannot be less than already received and committed quantities'
    );
  }

  const now = new Date().toISOString();
  const nextStatus =
    updates.quantityRequired !== undefined &&
    updates.quantityRequired <= (existing.receivedQuantity || 0)
      ? 'FULFILLED'
      : existing.status;

  const updated = await updateShelterRequestRecord(requestId, {
    ...(updates.itemCategory !== undefined ? { itemCategory: updates.itemCategory } : {}),
    ...(updates.itemName !== undefined ? { itemName: updates.itemName } : {}),
    ...(updates.quantityRequired !== undefined
      ? { quantityRequired: updates.quantityRequired }
      : {}),
    ...(updates.priority !== undefined ? { priority: updates.priority } : {}),
    ...(updates.receivingLocation !== undefined
      ? { receivingLocation: { ...existing.receivingLocation, ...updates.receivingLocation } }
      : {}),
    status: nextStatus,
    timeline: [
      ...(existing.timeline || []),
      {
        action: 'ADMIN_UPDATED',
        previousStatus: existing.status,
        newStatus: nextStatus,
        actorId: adminId,
        note: 'Need updated by administrator',
        timestamp: now,
      },
    ],
  });

  await createAuditLog({
    adminId,
    action: 'ADMIN_UPDATE_NEED',
    targetUserId: existing.shelterId,
    details: { requestId },
  });

  return updated;
};

/**
 * STAGE 3: Allows Admin to cancel a shelter need when no stock is committed.
 */
export const adminCancelShelterNeed = async (adminId, requestId, { reason } = {}) => {
  const existing = await findShelterRequestById(requestId);
  if (!existing) {
    throw new ApiError(404, 'Shelter need not found');
  }
  if (existing.status === 'CANCELLED') {
    throw new ApiError(409, 'Shelter need is already cancelled');
  }
  if ((existing.committedQuantity || 0) > 0) {
    throw new ApiError(409, 'Cannot cancel a need with active committed deliveries');
  }

  const now = new Date().toISOString();
  const updated = await updateShelterRequestRecord(requestId, {
    status: 'CANCELLED',
    cancelledAt: now,
    cancellationReason: reason ?? null,
    timeline: [
      ...(existing.timeline || []),
      {
        action: 'ADMIN_CANCELLED',
        previousStatus: existing.status,
        newStatus: 'CANCELLED',
        actorId: adminId,
        note: reason || 'Cancelled by administrator',
        timestamp: now,
      },
    ],
  });

  await createAuditLog({
    adminId,
    action: 'ADMIN_CANCEL_NEED',
    targetUserId: existing.shelterId,
    details: { requestId, reason: reason ?? null },
  });

  return updated;
};
