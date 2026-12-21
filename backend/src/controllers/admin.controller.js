import {
  getAdminDashboardStats,
  getRecentRegistrations,
  getRecentSignIns,
  listManagedUsers,
  getManagedUserById,
  uploadUserVerificationDocument,
  getUserVerificationDocument,
  approveUserAccount,
  rejectUserAccount,
  deactivateUserAccount,
  getAdminAuditLogs,
  listAllShelterNeeds,
  adminUpdateShelterNeed,
  adminCancelShelterNeed,
} from '../services/admin.service.js';
import {
  adminUsersQuerySchema,
  adminListLimitSchema,
  adminRejectSchema,
  adminDeactivateSchema,
  uploadVerificationDocumentSchema,
} from '../validators/admin.validator.js';
import { sendSuccess } from '../utils/apiResponse.js';

export const getDashboard = async (_req, res, next) => {
  try {
    const stats = await getAdminDashboardStats();
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Admin dashboard statistics retrieved successfully',
      data: { stats },
    });
  } catch (error) {
    return next(error);
  }
};

export const getRecentUserRegistrations = async (req, res, next) => {
  try {
    const { limit } = adminListLimitSchema.parse(req.query);
    const result = await getRecentRegistrations({ limit });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Recent registrations retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getRecentSignInEvents = async (req, res, next) => {
  try {
    const { limit } = adminListLimitSchema.parse(req.query);
    const result = await getRecentSignIns({ limit });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Recent sign-in events retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const listUsers = async (req, res, next) => {
  try {
    const filters = adminUsersQuerySchema.parse(req.query);
    const result = await listManagedUsers(filters);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Users retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getUserById = async (req, res, next) => {
  try {
    const user = await getManagedUserById(req.params.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'User account retrieved successfully',
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
};

export const uploadVerificationDocument = async (req, res, next) => {
  try {
    const validated = uploadVerificationDocumentSchema.parse(req.body ?? {});
    const document = await uploadUserVerificationDocument(
      req.user.userId,
      req.params.userId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Verification document uploaded successfully',
      data: { document },
    });
  } catch (error) {
    return next(error);
  }
};

export const getVerificationDocument = async (req, res, next) => {
  try {
    const result = await getUserVerificationDocument(req.params.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Verification document retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const approveUser = async (req, res, next) => {
  try {
    const result = await approveUserAccount(req.user.userId, req.params.userId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'User account approved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const rejectUser = async (req, res, next) => {
  try {
    const validated = adminRejectSchema.parse(req.body ?? {});
    const result = await rejectUserAccount(
      req.user.userId,
      req.params.userId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'User account rejected successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const deactivateUser = async (req, res, next) => {
  try {
    const validated = adminDeactivateSchema.parse(req.body ?? {});
    const result = await deactivateUserAccount(
      req.user.userId,
      req.params.userId,
      validated
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'User account deactivated successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const listAuditLogs = async (req, res, next) => {
  try {
    const { limit } = adminListLimitSchema.parse(req.query);
    const result = await getAdminAuditLogs({
      targetUserId: req.query.targetUserId,
      limit,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Audit logs retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const listNeeds = async (req, res, next) => {
  try {
    const result = await listAllShelterNeeds({
      status: req.query.status,
      priority: req.query.priority,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter needs retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const updateNeed = async (req, res, next) => {
  try {
    const need = await adminUpdateShelterNeed(
      req.user.userId,
      req.params.requestId,
      req.body ?? {}
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter need updated successfully',
      data: { need },
    });
  } catch (error) {
    return next(error);
  }
};

export const cancelNeed = async (req, res, next) => {
  try {
    const need = await adminCancelShelterNeed(
      req.user.userId,
      req.params.requestId,
      req.body ?? {}
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Shelter need cancelled successfully',
      data: { need },
    });
  } catch (error) {
    return next(error);
  }
};
