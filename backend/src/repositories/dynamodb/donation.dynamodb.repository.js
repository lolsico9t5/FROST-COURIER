import { randomUUID } from 'node:crypto';
import {
  DeleteCommand,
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
  queryAllPages,
  stripKeys,
} from './itemHelpers.js';

const ALL_DONATION_STATUSES = [
  'PENDING',
  'RECEIVED',
  'MATCHED',
  'IN_TRANSIT',
  'COMPLETED',
  'CANCELLED',
];
const UPCOMING_PICKUP_STATUSES = new Set(['SCHEDULED', 'IN_TRANSIT']);
const DONATION_METHOD = 'DROP_OFF';

const donationPk = (donationId) => `DONATION#${donationId}`;
const donorPk = (donorId) => `DONOR#${donorId}`;
const addressSk = (addressId) => `ADDR#${addressId}`;
const pickupSk = (pickupId) => `PICKUP#${pickupId}`;
const collectionPointPk = (id) => `CP#${id}`;
const shelterMetaPk = (shelterId) => `SHELTER#${shelterId}`;
const requirementPk = (requirementId) => `REQ#${requirementId}`;

const cloneDonationShape = (item) => {
  if (!item) return null;
  const clean = stripKeys(item);
  return {
    ...clean,
    collectionPoint: clean.collectionPoint ? { ...clean.collectionPoint } : null,
    savedAddress: clean.savedAddress ? { ...clean.savedAddress } : null,
  };
};

const clonePickupShape = (item) => {
  if (!item) return null;
  const clean = stripKeys(item);
  return {
    ...clean,
    collectionPoint: clean.collectionPoint ? { ...clean.collectionPoint } : null,
    destinationShelter: clean.destinationShelter ? { ...clean.destinationShelter } : null,
    volunteer: clean.volunteer ? { ...clean.volunteer } : null,
  };
};

const cloneCollectionPointShape = (item) => {
  if (!item) return null;
  const clean = stripKeys(item);
  return {
    ...clean,
    acceptedCategories: Array.isArray(clean.acceptedCategories)
      ? [...clean.acceptedCategories]
      : [],
  };
};

const createUnsupportedError = (code, message) => {
  const err = new Error(`${code}: ${message}`);
  err.code = code;
  err.statusCode = 501;
  return err;
};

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
 * Factory for the DynamoDB donation & reference repository adapter.
 * Implements `frostcourier_donations` and `frostcourier_reference`
 * per docs/dynamodb/final-schema.md Version 1.5.
 *
 * Claim stock reservation/cancellation transactions intentionally live in
 * the Shelter adapter (Stage 3D).
 */
export const createDonationDynamoDbRepository = ({
  getClient = getDynamoDbDocumentClient,
  resolveDonationsTable = () => getTableName('donations'),
  resolveReferenceTable = () => getTableName('reference'),
  resolveNotificationsTable = () => getTableName('notifications'),
  knownCollectionPointIds = [],
  knownShelterIds = [],
  defaultCollectionPoint = null,
} = {}) => {
  // ---------------- Reference Catalog ----------------

  const findAllCollectionPoints = async () => {
    const client = getClient();
    const tableName = resolveReferenceTable();
    const responses = await Promise.all(
      knownCollectionPointIds.map((id) =>
        client.send(
          new GetCommand({
            TableName: tableName,
            Key: { PK: collectionPointPk(id), SK: 'META' },
          })
        )
      )
    );
    return responses
      .map((res) => cloneCollectionPointShape(res?.Item))
      .filter((cp) => cp && cp.isActive);
  };

  const findCollectionPointById = async (collectionPointId) => {
    if (!collectionPointId) return null;
    const client = getClient();
    const response = await client.send(
      new GetCommand({
        TableName: resolveReferenceTable(),
        Key: { PK: collectionPointPk(collectionPointId), SK: 'META' },
      })
    );
    const cp = cloneCollectionPointShape(response?.Item);
    return cp && cp.isActive ? cp : null;
  };

  const findAllShelters = async () => {
    const client = getClient();
    const tableName = resolveReferenceTable();
    const responses = await Promise.all(
      knownShelterIds.map((shelterId) =>
        client.send(
          new GetCommand({
            TableName: tableName,
            Key: { PK: shelterMetaPk(shelterId), SK: 'META' },
          })
        )
      )
    );
    return responses.map((res) => stripKeys(res?.Item)).filter(Boolean);
  };

  const findShelterById = async (shelterId) => {
    if (!shelterId) return null;
    const client = getClient();
    const response = await client.send(
      new GetCommand({
        TableName: resolveReferenceTable(),
        Key: { PK: shelterMetaPk(shelterId), SK: 'META' },
      })
    );
    return stripKeys(response?.Item);
  };

  const findAllShelterRequirements = async ({ shelterId, category } = {}) => {
    if (!category) {
      throw createUnsupportedError(
        'SHELTER_REQUIREMENTS_CATEGORY_REQUIRED',
        'Frozen schema v1.5 indexes SHELTER_REQUIREMENT via GSI_CategoryStatus (category, status). Supply category rather than performing a full-table scan.'
      );
    }

    const client = getClient();
    const items = await queryAllPages(client, QueryCommand, {
      TableName: resolveReferenceTable(),
      IndexName: 'GSI_CategoryStatus',
      KeyConditionExpression: 'category = :category',
      ExpressionAttributeValues: { ':category': category },
    });

    return items
      .filter((item) => (!item.entityType || item.entityType === 'SHELTER_REQUIREMENT'))
      .filter((item) => !shelterId || item.shelterId === shelterId)
      .map((item) => stripKeys(item));
  };

  const findOpenShelterRequirements = async ({ category } = {}) => {
    if (!category) {
      throw createUnsupportedError(
        'SHELTER_REQUIREMENTS_CATEGORY_REQUIRED',
        'Frozen schema v1.5 indexes SHELTER_REQUIREMENT via GSI_CategoryStatus (category, status). Supply category rather than performing a full-table scan.'
      );
    }

    const client = getClient();
    const items = await queryAllPages(client, QueryCommand, {
      TableName: resolveReferenceTable(),
      IndexName: 'GSI_CategoryStatus',
      KeyConditionExpression: 'category = :category AND #status = :status',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':category': category, ':status': 'OPEN' },
    });

    return items
      .filter((item) => !item.entityType || item.entityType === 'SHELTER_REQUIREMENT')
      .map((item) => stripKeys(item));
  };

  const updateShelterRequirementById = async (requirementId, updates = {}) => {
    if (!requirementId) return null;
    const safeUpdates = { ...updates };
    delete safeUpdates.requirementId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;

    const expr = buildUpdateExpression(safeUpdates);
    try {
      const response = await getClient().send(
        new UpdateCommand({
          TableName: resolveReferenceTable(),
          Key: { PK: requirementPk(requirementId), SK: 'META' },
          ...expr,
          ConditionExpression: 'attribute_exists(PK)',
          ReturnValues: 'ALL_NEW',
        })
      );
      return stripKeys(response?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) return null;
      throw error;
    }
  };

  // ---------------- Saved Addresses ----------------

  const findSavedAddressesByDonorId = async (donorId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveDonationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': donorPk(donorId),
        ':prefix': 'ADDR#',
      },
      ConsistentRead: true,
    });

    return items
      .map((item) => stripKeys(item))
      .sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
  };

  const createSavedAddress = async ({
    donorId,
    label,
    addressLine,
    city = null,
    postalCode = null,
    latitude,
    longitude,
    isDefault = false,
  }) => {
    const client = getClient();
    const tableName = resolveDonationsTable();
    const now = new Date().toISOString();
    const addressId = randomUUID();

    const item = {
      PK: donorPk(donorId),
      SK: addressSk(addressId),
      entityType: 'SAVED_ADDRESS',
      addressId,
      donorId,
      label,
      addressLine,
      city,
      postalCode,
      latitude,
      longitude,
      isDefault,
      createdAt: now,
      updatedAt: now,
    };

    if (isDefault) {
      const existing = await findSavedAddressesByDonorId(donorId);
      const unsetOps = existing
        .filter((addr) => addr.isDefault)
        .map((addr) => ({
          Update: {
            TableName: tableName,
            Key: { PK: donorPk(donorId), SK: addressSk(addr.addressId) },
            UpdateExpression: 'SET isDefault = :false, updatedAt = :now',
            ExpressionAttributeValues: { ':false': false, ':now': now },
          },
        }));

      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            ...unsetOps,
            {
              Put: {
                TableName: tableName,
                Item: item,
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        })
      );
    } else {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(PK)',
        })
      );
    }

    return stripKeys(item);
  };

  const findSavedAddressById = async (addressId, { donorId } = {}) => {
    if (!addressId) return null;
    if (!donorId) {
      throw createUnsupportedError(
        'SAVED_ADDRESS_LOOKUP_REQUIRES_DONOR_ID',
        'Frozen schema v1.5 keys SAVED_ADDRESS by DONOR#<donorId> / ADDR#<addressId>. Pass { donorId } to avoid a full-table scan.'
      );
    }
    const response = await getClient().send(
      new GetCommand({
        TableName: resolveDonationsTable(),
        Key: { PK: donorPk(donorId), SK: addressSk(addressId) },
        ConsistentRead: true,
      })
    );
    return stripKeys(response?.Item);
  };

  const updateSavedAddressById = async (addressId, updates = {}, { donorId } = {}) => {
    if (!addressId) return null;
    if (!donorId) {
      throw createUnsupportedError(
        'SAVED_ADDRESS_LOOKUP_REQUIRES_DONOR_ID',
        'Frozen schema v1.5 keys SAVED_ADDRESS by DONOR#<donorId> / ADDR#<addressId>. Pass { donorId } to avoid a full-table scan.'
      );
    }

    const client = getClient();
    const tableName = resolveDonationsTable();
    const now = new Date().toISOString();

    const safeUpdates = { ...updates };
    delete safeUpdates.addressId;
    delete safeUpdates.donorId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    safeUpdates.updatedAt = now;

    const expr = buildUpdateExpression(safeUpdates);

    if (safeUpdates.isDefault === true) {
      const existing = await findSavedAddressesByDonorId(donorId);
      const unsetOps = existing
        .filter((addr) => addr.addressId !== addressId && addr.isDefault)
        .map((addr) => ({
          Update: {
            TableName: tableName,
            Key: { PK: donorPk(donorId), SK: addressSk(addr.addressId) },
            UpdateExpression: 'SET isDefault = :false, updatedAt = :now',
            ExpressionAttributeValues: { ':false': false, ':now': now },
          },
        }));

      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            ...unsetOps,
            {
              Update: {
                TableName: tableName,
                Key: { PK: donorPk(donorId), SK: addressSk(addressId) },
                ...expr,
                ConditionExpression: 'attribute_exists(PK)',
              },
            },
          ],
        })
      );
      return findSavedAddressById(addressId, { donorId });
    }

    try {
      const response = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: donorPk(donorId), SK: addressSk(addressId) },
          ...expr,
          ConditionExpression: 'attribute_exists(PK)',
          ReturnValues: 'ALL_NEW',
        })
      );
      return stripKeys(response?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) return null;
      throw error;
    }
  };

  const deleteSavedAddressById = async (addressId, { donorId } = {}) => {
    if (!addressId) return false;
    if (!donorId) {
      throw createUnsupportedError(
        'SAVED_ADDRESS_LOOKUP_REQUIRES_DONOR_ID',
        'Frozen schema v1.5 keys SAVED_ADDRESS by DONOR#<donorId> / ADDR#<addressId>. Pass { donorId } to avoid a full-table scan.'
      );
    }
    try {
      await getClient().send(
        new DeleteCommand({
          TableName: resolveDonationsTable(),
          Key: { PK: donorPk(donorId), SK: addressSk(addressId) },
          ConditionExpression: 'attribute_exists(PK)',
        })
      );
      return true;
    } catch (error) {
      if (isConditionalCheckFailed(error)) return false;
      throw error;
    }
  };

  // ---------------- Donations ----------------

  const createDonation = async ({
    donorId,
    title,
    category,
    quantity,
    unit = 'items',
    description = '',
    collectionPoint = defaultCollectionPoint,
    savedAddressId = null,
    savedAddress = null,
    preferredDropOffDate = null,
    condition = null,
    pickupLocation = null,
    shelterNeedId = null,
    targetShelterId = null,
    targetShelterName = null,
  }) => {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
      const err = new Error('Donation quantity must be a positive number');
      err.code = 'INVALID_QUANTITY';
      err.statusCode = 400;
      throw err;
    }

    const now = new Date().toISOString();
    const donationId = randomUUID();
    const item = {
      PK: donationPk(donationId),
      SK: 'META',
      entityType: 'DONATION',
      donationId,
      donorId,
      title,
      category,
      quantity,
      reservedQuantity: 0,
      availableQuantity: quantity,
      deliveredQuantity: 0,
      version: 1,
      unit,
      description,
      donationMethod: DONATION_METHOD,
      status: 'PENDING',
      isMatched: false,
      collectionPoint: collectionPoint ? { ...collectionPoint } : null,
      savedAddressId,
      savedAddress: savedAddress ? { ...savedAddress } : null,
      preferredDropOffDate,
      condition,
      pickupLocation: pickupLocation ? { ...pickupLocation } : null,
      shelterNeedId,
      targetShelterId,
      targetShelterName,
      receivedAt: null,
      dropOffNotes: null,
      matchedShelterId: null,
      matchedShelterName: null,
      matchedAt: null,
      volunteerId: null,
      volunteerName: null,
      pickupWindow: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    };

    await getClient().send(
      new PutCommand({
        TableName: resolveDonationsTable(),
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );

    return cloneDonationShape(item);
  };

  const findAllDonations = async ({ status, category } = {}) => {
    const client = getClient();
    const tableName = resolveDonationsTable();
    const targetStatuses = status ? [status] : ALL_DONATION_STATUSES;

    const batches = await Promise.all(
      targetStatuses.map((targetStatus) => {
        const params = {
          TableName: tableName,
          IndexName: 'GSI_StatusCategory',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': targetStatus },
        };
        if (category) {
          params.KeyConditionExpression = '#status = :status AND category = :category';
          params.ExpressionAttributeValues[':category'] = category;
        } else {
          params.KeyConditionExpression = '#status = :status';
        }
        return queryAllPages(client, QueryCommand, params);
      })
    );

    return batches
      .flat()
      .filter((item) => !item.entityType || item.entityType === 'DONATION')
      .map(cloneDonationShape)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const findDonationsByDonorId = async (donorId, { status } = {}) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveDonationsTable(),
      IndexName: 'GSI_DonorCreated',
      KeyConditionExpression: 'donorId = :donorId',
      ExpressionAttributeValues: { ':donorId': donorId },
      ScanIndexForward: false,
    });

    return items
      .filter((item) => item.entityType === 'DONATION')
      .filter((item) => !status || item.status === status)
      .map(cloneDonationShape)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const findDonationById = async (donationId) => {
    if (!donationId) return null;
    const response = await getClient().send(
      new GetCommand({
        TableName: resolveDonationsTable(),
        Key: { PK: donationPk(donationId), SK: 'META' },
        ConsistentRead: true,
      })
    );
    return cloneDonationShape(response?.Item);
  };

  const releaseDonationReservation = async (donationId, delta) => {
    if (!donationId || !delta || delta <= 0) return null;
    const now = new Date().toISOString();
    try {
      const res = await getClient().send(
        new UpdateCommand({
          TableName: resolveDonationsTable(),
          Key: { PK: donationPk(donationId), SK: 'META' },
          UpdateExpression:
            'SET reservedQuantity = reservedQuantity - :delta, availableQuantity = availableQuantity + :delta, #ver = #ver + :one, updatedAt = :now',
          ConditionExpression: 'attribute_exists(PK) AND reservedQuantity >= :delta',
          ExpressionAttributeNames: { '#ver': 'version' },
          ExpressionAttributeValues: { ':delta': delta, ':one': 1, ':now': now },
          ReturnValues: 'ALL_NEW',
        })
      );
      return cloneDonationShape(res?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) return null;
      throw error;
    }
  };

  const updateDonationById = async (donationId, updates = {}, options = {}) => {
    if (!donationId) return null;
    const client = getClient();
    const tableName = resolveDonationsTable();

    const safeUpdates = { ...updates };
    delete safeUpdates.donationId;
    delete safeUpdates.donorId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    delete safeUpdates.reservedQuantity;
    delete safeUpdates.availableQuantity;
    delete safeUpdates.deliveredQuantity;
    delete safeUpdates.version;
    safeUpdates.donationMethod = DONATION_METHOD;
    safeUpdates.updatedAt = new Date().toISOString();

    const isQuantityEdit = safeUpdates.quantity !== undefined;
    if (isQuantityEdit) {
      if (
        typeof safeUpdates.quantity !== 'number' ||
        !Number.isFinite(safeUpdates.quantity) ||
        safeUpdates.quantity <= 0
      ) {
        const err = new Error('Donation quantity must be a positive number');
        err.code = 'INVALID_QUANTITY';
        err.statusCode = 400;
        throw err;
      }
      safeUpdates.availableQuantity = safeUpdates.quantity;
    }

    const expr = buildUpdateExpression(safeUpdates);
    let conditionExpression = 'attribute_exists(PK)';

    if (isQuantityEdit) {
      expr.ExpressionAttributeNames['#ver'] = 'version';
      expr.ExpressionAttributeNames['#status'] = 'status';
      expr.ExpressionAttributeValues[':one'] = 1;
      expr.ExpressionAttributeValues[':zero'] = 0;
      expr.ExpressionAttributeValues[':pending'] = 'PENDING';
      expr.UpdateExpression += ', #ver = #ver + :one';
      conditionExpression +=
        ' AND #status = :pending AND reservedQuantity = :zero AND deliveredQuantity = :zero';

      if (typeof options.expectedVersion === 'number') {
        expr.ExpressionAttributeValues[':expectedVersion'] = options.expectedVersion;
        conditionExpression += ' AND #ver = :expectedVersion';
      }
    }

    try {
      const response = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: donationPk(donationId), SK: 'META' },
          ...expr,
          ConditionExpression: conditionExpression,
          ReturnValues: 'ALL_NEW',
        })
      );
      return cloneDonationShape(response?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        if (isQuantityEdit) {
          const conflictErr = new Error(
            'Donation quantity cannot be edited due to status, reserved/delivered inventory, or version conflict'
          );
          conflictErr.code = 'DONATION_QUANTITY_EDIT_CONFLICT';
          conflictErr.statusCode = 409;
          throw conflictErr;
        }
        return null;
      }
      throw error;
    }
  };

  const findCompletedDonationsCountByShelter = async () => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveDonationsTable(),
      IndexName: 'GSI_StatusCategory',
      KeyConditionExpression: '#status = :completed',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':completed': 'COMPLETED' },
    });

    const counts = new Map();
    for (const item of items) {
      if (item.entityType && item.entityType !== 'DONATION') continue;
      if (!item.matchedShelterId) continue;
      counts.set(
        item.matchedShelterId,
        (counts.get(item.matchedShelterId) || 0) + 1
      );
    }
    return counts;
  };

  // ---------------- Matching Activities ----------------

  const createMatchingActivity = async (activityData) => {
    const now = new Date().toISOString();
    const activityId = randomUUID();
    const item = {
      PK: donationPk(activityData.donationId),
      SK: `MATCH#${now}#${activityId}`,
      entityType: 'MATCHING_ACTIVITY',
      activityId,
      ...activityData,
      createdAt: now,
    };

    await getClient().send(
      new PutCommand({
        TableName: resolveDonationsTable(),
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );

    return stripKeys(item);
  };

  const findAllMatchingActivities = async () => {
    throw createUnsupportedError(
      'MATCHING_ACTIVITY_GLOBAL_QUERY_UNSUPPORTED',
      'Frozen schema v1.5 keys MATCHING_ACTIVITY by DONATION#<donationId> and GSI_DonorCreated. Unscoped global listing is not supported without a full-table scan.'
    );
  };

  const findMatchingActivitiesByDonorId = async (
    donorId,
    { status, category } = {}
  ) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveDonationsTable(),
      IndexName: 'GSI_DonorCreated',
      KeyConditionExpression: 'donorId = :donorId',
      ExpressionAttributeValues: { ':donorId': donorId },
      ScanIndexForward: false,
    });

    return items
      .filter((item) => item.entityType === 'MATCHING_ACTIVITY')
      .filter((item) => !status || item.status === status)
      .filter((item) => !category || item.category === category)
      .map((item) => stripKeys(item))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const findMatchingActivityById = async (activityId, { donationId, donorId } = {}) => {
    if (!activityId) return null;
    if (donationId) {
      const items = await queryAllPages(getClient(), QueryCommand, {
        TableName: resolveDonationsTable(),
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': donationPk(donationId),
          ':prefix': 'MATCH#',
        },
      });
      const found = items.find((i) => i.activityId === activityId);
      return stripKeys(found);
    }
    if (donorId) {
      const list = await findMatchingActivitiesByDonorId(donorId);
      return list.find((i) => i.activityId === activityId) || null;
    }
    throw createUnsupportedError(
      'MATCHING_ACTIVITY_LOOKUP_REQUIRES_PARENT_ID',
      'Frozen schema v1.5 keys MATCHING_ACTIVITY by DONATION#<donationId> / GSI_DonorCreated. Pass { donationId } or { donorId }.'
    );
  };

  // ---------------- Pickups ----------------

  const createPickupRecord = async (pickupData) => {
    const now = new Date().toISOString();
    const pickupId = randomUUID();
    const item = {
      PK: donationPk(pickupData.donationId),
      SK: pickupSk(pickupId),
      entityType: 'PICKUP',
      pickupId,
      ...pickupData,
      createdAt: now,
      updatedAt: now,
    };

    await getClient().send(
      new PutCommand({
        TableName: resolveDonationsTable(),
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );

    return clonePickupShape(item);
  };

  const findAllPickups = async () => {
    throw createUnsupportedError(
      'PICKUP_GLOBAL_QUERY_UNSUPPORTED',
      'Frozen schema v1.5 keys PICKUP by DONATION#<donationId> and GSI_DonorCreated. Unscoped global listing is not supported without a full-table scan.'
    );
  };

  const findPickupsByDonorId = async (
    donorId,
    { status, upcomingOnly = true } = {}
  ) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveDonationsTable(),
      IndexName: 'GSI_DonorCreated',
      KeyConditionExpression: 'donorId = :donorId',
      ExpressionAttributeValues: { ':donorId': donorId },
    });

    return items
      .filter((item) => item.entityType === 'PICKUP')
      .filter((item) => !status || item.status === status)
      .filter(
        (item) => status || !upcomingOnly || UPCOMING_PICKUP_STATUSES.has(item.status)
      )
      .map(clonePickupShape)
      .sort(
        (a, b) => new Date(a.scheduledPickupAt) - new Date(b.scheduledPickupAt)
      );
  };

  const findPickupById = async (pickupId, { donationId, donorId } = {}) => {
    if (!pickupId) return null;
    if (donationId) {
      const response = await getClient().send(
        new GetCommand({
          TableName: resolveDonationsTable(),
          Key: { PK: donationPk(donationId), SK: pickupSk(pickupId) },
          ConsistentRead: true,
        })
      );
      return clonePickupShape(response?.Item);
    }
    if (donorId) {
      const list = await findPickupsByDonorId(donorId, { upcomingOnly: false });
      return list.find((i) => i.pickupId === pickupId) || null;
    }
    throw createUnsupportedError(
      'PICKUP_LOOKUP_REQUIRES_PARENT_ID',
      'Frozen schema v1.5 keys PICKUP by DONATION#<donationId> / GSI_DonorCreated. Pass { donationId } or { donorId }.'
    );
  };

  const updatePickupById = async (pickupId, updates = {}, { donationId } = {}) => {
    if (!pickupId) return null;
    if (!donationId) {
      throw createUnsupportedError(
        'PICKUP_LOOKUP_REQUIRES_DONATION_ID',
        'Frozen schema v1.5 keys PICKUP by DONATION#<donationId> / PICKUP#<pickupId>. Pass { donationId } to update.'
      );
    }

    const safeUpdates = { ...updates };
    delete safeUpdates.pickupId;
    delete safeUpdates.donorId;
    delete safeUpdates.donationId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    safeUpdates.updatedAt = new Date().toISOString();

    const expr = buildUpdateExpression(safeUpdates);
    try {
      const response = await getClient().send(
        new UpdateCommand({
          TableName: resolveDonationsTable(),
          Key: { PK: donationPk(donationId), SK: pickupSk(pickupId) },
          ...expr,
          ConditionExpression: 'attribute_exists(PK)',
          ReturnValues: 'ALL_NEW',
        })
      );
      return clonePickupShape(response?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) return null;
      throw error;
    }
  };

  const createDonorNotification = async ({
    donorId,
    category,
    title,
    message,
    relatedDonationId = null,
    relatedMatchId = null,
    eventKey = null,
  }) => {
    const client = getClient();
    const tableName = resolveNotificationsTable();
    const pk = `DONOR#${donorId}`;

    if (eventKey) {
      const existing = await queryAllPages(client, QueryCommand, {
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': pk, ':prefix': 'NOTIF#' },
      });
      if (existing.some((n) => n.eventKey === eventKey)) {
        return null;
      }
    }

    const notificationId = randomUUID();
    const createdAt = new Date().toISOString();
    const item = {
      PK: pk,
      SK: `NOTIF#${createdAt}#${notificationId}`,
      entityType: 'DONOR_NOTIFICATION',
      notificationId,
      donorId,
      category,
      title,
      message,
      relatedDonationId,
      relatedMatchId,
      eventKey,
      isRead: false,
      readAt: null,
      createdAt,
    };

    await client.send(new PutCommand({ TableName: tableName, Item: item }));
    return stripKeys(item);
  };

  const findNotificationsByDonorId = async (
    donorId,
    { category, unreadOnly = false } = {}
  ) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': `DONOR#${donorId}`, ':prefix': 'NOTIF#' },
      ScanIndexForward: false,
    });
    return items
      .filter((n) => !category || n.category === category)
      .filter((n) => !unreadOnly || !n.isRead)
      .map((n) => stripKeys(n));
  };

  const findDonorNotificationRecordById = async (notificationId) => {
    if (!notificationId) return null;
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      IndexName: 'GSI_NotificationId',
      KeyConditionExpression: 'notificationId = :nid',
      ExpressionAttributeValues: { ':nid': notificationId },
    });
    return items[0] || null;
  };

  const findDonorNotificationById = async (notificationId) => {
    const item = await findDonorNotificationRecordById(notificationId);
    return item ? stripKeys(item) : null;
  };

  const markDonorNotificationRead = async (notificationId) => {
    const existing = await findDonorNotificationRecordById(notificationId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const response = await getClient().send(
      new UpdateCommand({
        TableName: resolveNotificationsTable(),
        Key: { PK: existing.PK, SK: existing.SK },
        UpdateExpression: 'SET isRead = :trueVal, readAt = if_not_exists(readAt, :now)',
        ExpressionAttributeValues: { ':trueVal': true, ':now': now },
        ReturnValues: 'ALL_NEW',
      })
    );
    return stripKeys(response?.Attributes);
  };

  const markAllNotificationsReadForDonor = async (donorId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': `DONOR#${donorId}`, ':prefix': 'NOTIF#' },
    });
    const unread = items.filter((n) => !n.isRead);
    const now = new Date().toISOString();
    await Promise.all(
      unread.map((n) =>
        getClient().send(
          new UpdateCommand({
            TableName: resolveNotificationsTable(),
            Key: { PK: n.PK, SK: n.SK },
            UpdateExpression: 'SET isRead = :trueVal, readAt = :now',
            ExpressionAttributeValues: { ':trueVal': true, ':now': now },
          })
        )
      )
    );
    return unread.length;
  };

  const clearDonations = async () => {
    assertSafeForDynamoDbReset('donations');
    throw new Error(
      'clearDonations() is not implemented for DynamoDB to prevent accidental table-wide deletes.'
    );
  };

  return {
    findAllCollectionPoints,
    findCollectionPointById,
    findAllShelters,
    findShelterById,
    findAllShelterRequirements,
    findOpenShelterRequirements,
    updateShelterRequirementById,
    createSavedAddress,
    findSavedAddressesByDonorId,
    findSavedAddressById,
    updateSavedAddressById,
    deleteSavedAddressById,
    createDonation,
    findAllDonations,
    findDonationsByDonorId,
    findDonationById,
    updateDonationById,
    releaseDonationReservation,
    findCompletedDonationsCountByShelter,
    createMatchingActivity,
    findAllMatchingActivities,
    findMatchingActivitiesByDonorId,
    findMatchingActivityById,
    createPickupRecord,
    findAllPickups,
    findPickupsByDonorId,
    findPickupById,
    updatePickupById,
    createDonorNotification,
    findNotificationsByDonorId,
    findDonorNotificationById,
    markDonorNotificationRead,
    markAllNotificationsReadForDonor,
    clearDonations,
  };
};
