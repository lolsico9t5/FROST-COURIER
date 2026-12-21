import { randomUUID } from 'node:crypto';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { getDynamoDbDocumentClient, getTableName } from '../../config/dynamodb.js';
import {
  assertSafeForDynamoDbReset,
  isConditionalCheckFailed,
  isTransactionConditionFailed,
  queryAllPages,
  stripKeys,
} from './itemHelpers.js';

const ALL_USER_ROLES = ['DONOR', 'ADMIN', 'SHELTER', 'VOLUNTEER'];
const ADMIN_ALLOWED_FIELDS = [
  'approvalStatus',
  'accountStatus',
  'approvedBy',
  'approvedAt',
  'rejectionReason',
  'verificationDocument',
];

const cloneUserShape = (user) => {
  if (!user) return null;
  const clean = stripKeys(user);
  return {
    ...clean,
    verificationDocument: clean.verificationDocument
      ? { ...clean.verificationDocument }
      : null,
  };
};

const userPk = (userId) => `USER#${userId}`;
const emailPk = (email) => `EMAIL#${email.toLowerCase()}`;
const auditPk = (targetUserId) => `AUDIT#${targetUserId}`;
const SIGNIN_PK = 'SIGNIN#EVENTS';

const buildUpdateExpression = (updates) => {
  const names = {};
  const values = {};
  const clauses = [];

  for (const [key, value] of Object.entries(updates)) {
    const nameKey = `#${key}`;
    const valueKey = `:${key}`;
    names[nameKey] = key;
    values[valueKey] = value;
    clauses.push(`${nameKey} = ${valueKey}`);
  }

  return {
    UpdateExpression: `SET ${clauses.join(', ')}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };
};

/**
 * Factory for the DynamoDB user repository adapter so unit tests can inject
 * an isolated mock DocumentClient without touching AWS.
 *
 * Implements `frostcourier_users` from docs/dynamodb/final-schema.md Version 1.5.
 *
 * @param {() => import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient} getClient
 * @param {() => string} resolveTableName
 */
export const createUserDynamoDbRepository = (
  getClient = getDynamoDbDocumentClient,
  resolveTableName = () => getTableName('users')
) => {
  const createUser = async ({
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
    const client = getClient();
    const tableName = resolveTableName();
    const normalizedEmail = email.toLowerCase();
    const now = new Date().toISOString();
    const userId = randomUUID();

    const userItem = {
      PK: userPk(userId),
      SK: 'PROFILE',
      entityType: 'USER_PROFILE',
      userId,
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

    const emailLockItem = {
      PK: emailPk(normalizedEmail),
      SK: 'UNIQUE',
      entityType: 'EMAIL_LOCK',
      email: normalizedEmail,
      userId,
      createdAt: now,
    };

    try {
      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: tableName,
                Item: userItem,
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              Put: {
                TableName: tableName,
                Item: emailLockItem,
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        })
      );
    } catch (error) {
      if (isTransactionConditionFailed(error, 1)) {
        const err = new Error('An account with this email already exists');
        err.code = 'EMAIL_ALREADY_EXISTS';
        err.statusCode = 409;
        throw err;
      }
      throw error;
    }

    return cloneUserShape(userItem);
  };

  const findUserByEmail = async (email) => {
    if (!email) return null;
    const client = getClient();
    const tableName = resolveTableName();
    const normalizedEmail = email.toLowerCase();

    const lockResponse = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: emailPk(normalizedEmail), SK: 'UNIQUE' },
        ConsistentRead: true,
      })
    );

    const userId = lockResponse?.Item?.userId;
    if (!userId) return null;

    const userResponse = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: userPk(userId), SK: 'PROFILE' },
        ConsistentRead: true,
      })
    );

    return cloneUserShape(userResponse?.Item);
  };

  const findUserById = async (userId) => {
    if (!userId) return null;
    const client = getClient();
    const tableName = resolveTableName();

    const response = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: userPk(userId), SK: 'PROFILE' },
        ConsistentRead: true,
      })
    );

    return cloneUserShape(response?.Item);
  };

  const findAllUsers = async ({
    role,
    roles,
    accountStatus,
    approvalStatus,
    search,
  } = {}) => {
    const client = getClient();
    const tableName = resolveTableName();

    let rawItems = [];

    if (role) {
      rawItems = await queryAllPages(client, QueryCommand, {
        TableName: tableName,
        IndexName: 'GSI_RoleCreated',
        KeyConditionExpression: '#role = :role',
        ExpressionAttributeNames: { '#role': 'role' },
        ExpressionAttributeValues: { ':role': role },
        ScanIndexForward: false,
      });
    } else if (approvalStatus) {
      rawItems = await queryAllPages(client, QueryCommand, {
        TableName: tableName,
        IndexName: 'GSI_ApprovalCreated',
        KeyConditionExpression: 'approvalStatus = :approvalStatus',
        ExpressionAttributeValues: { ':approvalStatus': approvalStatus },
        ScanIndexForward: false,
      });
    } else {
      const targetRoles = Array.isArray(roles) && roles.length > 0 ? roles : ALL_USER_ROLES;
      const roleBatches = await Promise.all(
        targetRoles.map((targetRole) =>
          queryAllPages(client, QueryCommand, {
            TableName: tableName,
            IndexName: 'GSI_RoleCreated',
            KeyConditionExpression: '#role = :role',
            ExpressionAttributeNames: { '#role': 'role' },
            ExpressionAttributeValues: { ':role': targetRole },
            ScanIndexForward: false,
          })
        )
      );
      rawItems = roleBatches.flat();
    }

    const normalizedSearch = search ? search.trim().toLowerCase() : null;
    const results = [];

    for (const item of rawItems) {
      if (item.entityType && item.entityType !== 'USER_PROFILE') continue;
      if (role && item.role !== role) continue;
      if (Array.isArray(roles) && !roles.includes(item.role)) continue;
      if (accountStatus && item.accountStatus !== accountStatus) continue;
      if (approvalStatus && item.approvalStatus !== approvalStatus) continue;
      if (normalizedSearch) {
        const matchesName = String(item.fullName || '').toLowerCase().includes(normalizedSearch);
        const matchesEmail = String(item.email || '').toLowerCase().includes(normalizedSearch);
        if (!matchesName && !matchesEmail) continue;
      }
      results.push(cloneUserShape(item));
    }

    return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const updateUserById = async (userId, updates = {}) => {
    if (!userId) return null;
    const client = getClient();
    const tableName = resolveTableName();

    const safeUpdates = { ...updates };
    delete safeUpdates.userId;
    delete safeUpdates.role;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    safeUpdates.updatedAt = new Date().toISOString();

    const expr = buildUpdateExpression(safeUpdates);

    try {
      const response = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: userPk(userId), SK: 'PROFILE' },
          ...expr,
          ConditionExpression: 'attribute_exists(PK)',
          ReturnValues: 'ALL_NEW',
        })
      );
      return cloneUserShape(response?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        return null;
      }
      throw error;
    }
  };

  const updateUserAdminFields = async (userId, updates = {}, options = {}) => {
    if (!userId) return null;
    const client = getClient();
    const tableName = resolveTableName();

    const safeUpdates = {};
    for (const key of ADMIN_ALLOWED_FIELDS) {
      if (updates[key] !== undefined) {
        safeUpdates[key] =
          key === 'verificationDocument' && updates[key] !== null
            ? { ...updates[key] }
            : updates[key];
      }
    }
    safeUpdates.updatedAt = new Date().toISOString();

    const expr = buildUpdateExpression(safeUpdates);
    let conditionExpression = 'attribute_exists(PK)';

    if (options.expectedApprovalStatus) {
      conditionExpression += ' AND approvalStatus = :expectedApprovalStatus';
      expr.ExpressionAttributeValues[':expectedApprovalStatus'] =
        options.expectedApprovalStatus;
    }

    try {
      const response = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: userPk(userId), SK: 'PROFILE' },
          ...expr,
          ConditionExpression: conditionExpression,
          ReturnValues: 'ALL_NEW',
        })
      );
      return cloneUserShape(response?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        if (options.expectedApprovalStatus) {
          const conflictErr = new Error(
            `Approval status transition rejected (expected ${options.expectedApprovalStatus})`
          );
          conflictErr.code = 'INVALID_APPROVAL_STATE';
          conflictErr.statusCode = 409;
          throw conflictErr;
        }
        return null;
      }
      throw error;
    }
  };

  const recordSignInEvent = async ({ email, accountType = null, loginStatus }) => {
    const client = getClient();
    const tableName = resolveTableName();
    const eventId = randomUUID();
    const timestamp = new Date().toISOString();

    const event = {
      eventId,
      email: email ? String(email).trim().toLowerCase() : 'unknown',
      accountType,
      loginStatus,
      timestamp,
    };

    await client.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: SIGNIN_PK,
          SK: `${timestamp}#${eventId}`,
          entityType: 'SIGNIN_EVENT',
          ...event,
        },
      })
    );

    return { ...event };
  };

  const findRecentSignInEvents = async ({ limit = 20 } = {}) => {
    const client = getClient();
    const tableName = resolveTableName();

    const items = await queryAllPages(
      client,
      QueryCommand,
      {
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': SIGNIN_PK },
        ScanIndexForward: false,
        Limit: limit,
      },
      limit
    );

    return items.map((item) => stripKeys(item));
  };

  const createAuditLog = async ({
    adminId,
    targetUserId,
    action,
    previousStatus,
    newStatus,
    details = null,
  }) => {
    const client = getClient();
    const tableName = resolveTableName();
    const auditId = randomUUID();
    const timestamp = new Date().toISOString();

    const entry = {
      auditId,
      adminId,
      targetUserId,
      action,
      previousStatus,
      newStatus,
      details,
      timestamp,
    };

    await client.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: auditPk(targetUserId),
          SK: `${timestamp}#${auditId}`,
          entityType: 'AUDIT_LOG',
          ...entry,
        },
      })
    );

    return { ...entry };
  };

  const findAuditLogs = async ({ targetUserId, limit = 50 } = {}) => {
    if (!targetUserId) {
      const error = new Error(
        'AUDIT_LOG_GLOBAL_QUERY_UNSUPPORTED: Frozen DynamoDB schema v1.5 keys AUDIT_LOG items by AUDIT#<targetUserId> without a global partition or GSI. Supply targetUserId or approve a schema revision (e.g. AUDIT#ALL or GSI) for global audit queries.'
      );
      error.code = 'AUDIT_LOG_GLOBAL_QUERY_UNSUPPORTED';
      error.statusCode = 501;
      throw error;
    }

    const client = getClient();
    const tableName = resolveTableName();

    const items = await queryAllPages(
      client,
      QueryCommand,
      {
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': auditPk(targetUserId) },
        ScanIndexForward: false,
        Limit: limit,
      },
      limit
    );

    return items.map((item) => stripKeys(item));
  };

  const clearUsers = async () => {
    assertSafeForDynamoDbReset('users');
    throw new Error(
      'clearUsers() is not implemented for DynamoDB to prevent accidental table-wide deletes.'
    );
  };

  return {
    createUser,
    findUserByEmail,
    findUserById,
    findAllUsers,
    updateUserById,
    updateUserAdminFields,
    recordSignInEvent,
    findRecentSignInEvents,
    createAuditLog,
    findAuditLogs,
    clearUsers,
  };
};

export const userDynamoDbRepository = createUserDynamoDbRepository();
