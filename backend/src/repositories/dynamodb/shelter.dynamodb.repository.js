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

const ALL_REQUEST_STATUSES = [
  'DRAFT',
  'OPEN',
  'PARTIALLY_FULFILLED',
  'FULFILLED',
  'CANCELLED',
];
const ALL_DONATION_STATUSES = [
  'PENDING',
  'RECEIVED',
  'MATCHED',
  'IN_TRANSIT',
  'COMPLETED',
  'CANCELLED',
];
const ALL_DELIVERY_STATUSES = [
  'WAITING_VOLUNTEER',
  'PENDING_VOLUNTEER',
  'VOLUNTEER_ASSIGNED',
  'ACCEPTED',
  'TRAVELLING_TO_PICKUP',
  'EN_ROUTE_TO_PICKUP',
  'PICKUP_CONFIRMED',
  'PICKED_UP',
  'IN_TRANSIT',
  'REROUTE_PENDING',
  'REROUTED',
  'RETURN_PENDING',
  'RETURN_INITIATED',
  'RETURNING_TO_COLLECTION_POINT',
  'RETURNED_TO_COLLECTION_POINT',
  'RETURNED',
  'DELIVERED',
  'RECEIPT_CONFIRMED',
  'CANCELLED',
];

const MAX_LOCATION_HISTORY = 100;

const reqPk = (requestId) => `REQ#${requestId}`;
const idemReqPk = (shelterId, key) => `IDEM#${shelterId}#${key}`;
const shelterPk = (shelterId) => `SHELTER#${shelterId}`;
const locSk = (locationId) => `LOC#${locationId}`;
const donationPk = (donationId) => `DONATION#${donationId}`;
const claimPk = (claimId) => `CLAIM#${claimId}`;
const deliveryPk = (deliveryId) => `DELIVERY#${deliveryId}`;

const cloneRequestShape = (item) => {
  if (!item) return null;
  const clean = stripKeys(item);
  return {
    ...clean,
    receivingLocation: clean.receivingLocation ? { ...clean.receivingLocation } : null,
    timeline: Array.isArray(clean.timeline) ? clean.timeline.map((e) => ({ ...e })) : [],
    claims: Array.isArray(clean.claims) ? clean.claims.map((c) => ({ ...c })) : [],
    deliveries: Array.isArray(clean.deliveries) ? clean.deliveries.map((d) => ({ ...d })) : [],
  };
};

const cloneDeliveryShape = (item) => {
  if (!item) return null;
  const clean = stripKeys(item);
  return {
    ...clean,
    volunteerId: clean.volunteerId ?? null,
    pickupLocation: clean.pickupLocation ? { ...clean.pickupLocation } : null,
    receivingLocation: clean.receivingLocation ? { ...clean.receivingLocation } : null,
    timeline: Array.isArray(clean.timeline) ? clean.timeline.map((e) => ({ ...e })) : [],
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
 * Factory for the DynamoDB Shelter repository adapter.
 * Implements `frostcourier_shelter_requests`, `frostcourier_claims_deliveries`,
 * `frostcourier_notifications`, and cross-table inventory transactions against
 * `frostcourier_donations` per docs/dynamodb/final-schema.md Version 1.5.
 */
export const createShelterDynamoDbRepository = ({
  getClient = getDynamoDbDocumentClient,
  resolveRequestsTable = () => getTableName('shelter_requests'),
  resolveClaimsDeliveriesTable = () => getTableName('claims_deliveries'),
  resolveDonationsTable = () => getTableName('donations'),
  resolveNotificationsTable = () => getTableName('notifications'),
} = {}) => {
  // ---------------- Shelter Requests ----------------

  const findShelterRequestById = async (requestId) => {
    if (!requestId) return null;
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveRequestsTable(),
        Key: { PK: reqPk(requestId), SK: 'META' },
        ConsistentRead: true,
      })
    );
    return cloneRequestShape(res?.Item);
  };

  const findShelterRequestByIdempotencyKey = async (shelterId, idempotencyKey) => {
    if (!shelterId || !idempotencyKey) return null;
    const client = getClient();
    const lockRes = await client.send(
      new GetCommand({
        TableName: resolveRequestsTable(),
        Key: { PK: idemReqPk(shelterId, idempotencyKey), SK: 'REQ' },
        ConsistentRead: true,
      })
    );
    const requestId = lockRes?.Item?.requestId;
    if (!requestId) return null;
    return findShelterRequestById(requestId);
  };

  const createShelterRequestRecord = async ({
    shelterId,
    itemCategory,
    itemName,
    quantityRequired,
    unit,
    priority = 'NORMAL',
    requiredByDate,
    receivingLocation,
    contactPerson,
    contactNumber,
    additionalInstructions = '',
    status = 'OPEN',
    idempotencyKey = null,
    timeline = [],
  }) => {
    const client = getClient();
    const tableName = resolveRequestsTable();
    const now = new Date().toISOString();
    const requestId = randomUUID();

    const item = {
      PK: reqPk(requestId),
      SK: 'META',
      entityType: 'SHELTER_REQUEST',
      requestId,
      shelterId,
      itemCategory,
      itemName,
      quantityRequired,
      committedQuantity: 0,
      receivedQuantity: 0,
      remainingToCommit: quantityRequired,
      version: 1,
      unit,
      priority,
      requiredByDate,
      receivingLocation: { ...receivingLocation },
      contactPerson,
      contactNumber,
      additionalInstructions,
      status,
      closedEarly: false,
      idempotencyKey,
      timeline: timeline.map((entry) => ({ ...entry })),
      claims: [],
      deliveries: [],
      createdAt: now,
      updatedAt: now,
    };

    if (idempotencyKey) {
      const lockItem = {
        PK: idemReqPk(shelterId, idempotencyKey),
        SK: 'REQ',
        entityType: 'REQUEST_IDEMPOTENCY',
        shelterId,
        idempotencyKey,
        requestId,
        createdAt: now,
      };
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: lockItem,
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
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
      } catch (error) {
        if (isTransactionConditionFailed(error, 0)) {
          const existing = await findShelterRequestByIdempotencyKey(shelterId, idempotencyKey);
          if (existing) return existing;
        }
        throw error;
      }
    } else {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(PK)',
        })
      );
    }

    return cloneRequestShape(item);
  };

  const findShelterRequestsByShelterId = async (shelterId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveRequestsTable(),
      IndexName: 'GSI_ShelterCreated',
      KeyConditionExpression: 'shelterId = :shelterId',
      ExpressionAttributeValues: { ':shelterId': shelterId },
      ScanIndexForward: false,
    });
    return items
      .filter((item) => !item.entityType || item.entityType === 'SHELTER_REQUEST')
      .map(cloneRequestShape)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const findAllShelterRequests = async () => {
    const client = getClient();
    const tableName = resolveRequestsTable();
    const batches = await Promise.all(
      ALL_REQUEST_STATUSES.map((targetStatus) =>
        queryAllPages(client, QueryCommand, {
          TableName: tableName,
          IndexName: 'GSI_StatusPriority',
          KeyConditionExpression: '#status = :status',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': targetStatus },
        })
      )
    );
    return batches
      .flat()
      .filter((item) => !item.entityType || item.entityType === 'SHELTER_REQUEST')
      .map(cloneRequestShape)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const updateShelterRequestRecord = async (requestId, updates = {}, options = {}) => {
    if (!requestId) return null;
    const safeUpdates = { ...updates };
    delete safeUpdates.requestId;
    delete safeUpdates.shelterId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    delete safeUpdates.version;
    safeUpdates.updatedAt = new Date().toISOString();

    const isQuantityEdit = safeUpdates.quantityRequired !== undefined;
    let conditionExpression = 'attribute_exists(PK)';

    if (isQuantityEdit) {
      const existing = await findShelterRequestById(requestId);
      if (!existing) return null;
      const committed = safeUpdates.committedQuantity ?? existing.committedQuantity ?? 0;
      const received = safeUpdates.receivedQuantity ?? existing.receivedQuantity ?? 0;
      const newRemaining = safeUpdates.quantityRequired - received - committed;
      if (newRemaining < 0) {
        const err = new Error('Updated quantityRequired cannot be less than received + committed quantity');
        err.code = 'REQUEST_QUANTITY_BELOW_COMMITTED';
        err.statusCode = 409;
        throw err;
      }
      safeUpdates.remainingToCommit = newRemaining;
    }

    const expr = buildUpdateExpression(safeUpdates);
    if (isQuantityEdit || typeof options.expectedVersion === 'number') {
      expr.ExpressionAttributeNames['#ver'] = 'version';
      expr.ExpressionAttributeValues[':one'] = 1;
      expr.UpdateExpression += ', #ver = #ver + :one';
      if (typeof options.expectedVersion === 'number') {
        expr.ExpressionAttributeValues[':expectedVersion'] = options.expectedVersion;
        conditionExpression += ' AND #ver = :expectedVersion';
      }
    }

    try {
      const res = await getClient().send(
        new UpdateCommand({
          TableName: resolveRequestsTable(),
          Key: { PK: reqPk(requestId), SK: 'META' },
          ...expr,
          ConditionExpression: conditionExpression,
          ReturnValues: 'ALL_NEW',
        })
      );
      return cloneRequestShape(res?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        if (typeof options.expectedVersion === 'number') {
          const err = new Error('Shelter request update conflicted with a newer version');
          err.code = 'REQUEST_VERSION_CONFLICT';
          err.statusCode = 409;
          throw err;
        }
        return null;
      }
      throw error;
    }
  };

  // ---------------- Inventory & Atomic Reservations ----------------

  const getReservedQuantityByDonationId = async (donationId) => {
    if (!donationId) return 0;
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveDonationsTable(),
        Key: { PK: donationPk(donationId), SK: 'META' },
        ConsistentRead: true,
      })
    );
    return res?.Item?.reservedQuantity ?? 0;
  };

  const getReservedQuantitiesMap = async () => {
    const client = getClient();
    const tableName = resolveDonationsTable();
    const batches = await Promise.all(
      ALL_DONATION_STATUSES.map((status) =>
        queryAllPages(client, QueryCommand, {
          TableName: tableName,
          IndexName: 'GSI_StatusCategory',
          KeyConditionExpression: '#status = :status',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': status },
        })
      )
    );
    const map = new Map();
    for (const item of batches.flat()) {
      if (item.entityType && item.entityType !== 'DONATION') continue;
      if ((item.reservedQuantity || 0) > 0) {
        map.set(item.donationId, item.reservedQuantity);
      }
    }
    return map;
  };

  const findClaimById = async (claimId) => {
    if (!claimId) return null;
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveClaimsDeliveriesTable(),
        Key: { PK: claimPk(claimId), SK: 'META' },
        ConsistentRead: true,
      })
    );
    return stripKeys(res?.Item);
  };

  /**
   * Atomic multi-table reservation per frozen v1.5 §4.1.4.
   * No arithmetic inside ConditionExpressions; relies on maintained
   * `availableQuantity`, `reservedQuantity`, and `remainingToCommit`.
   */
  const reserveDonationStockAtomically = async ({
    shelterId,
    requestId,
    donationId,
    quantity,
    unit,
    itemCategory,
    itemName,
    pickupLocation,
    receivingLocation,
    idempotencyKey = null,
    requestTimelineEntry = null,
  }) => {
    const client = getClient();
    const donationsTable = resolveDonationsTable();
    const requestsTable = resolveRequestsTable();
    const claimsTable = resolveClaimsDeliveriesTable();
    const now = new Date().toISOString();
    const claimId = randomUUID();
    const deliveryId = randomUUID();

    const claimItem = {
      PK: claimPk(claimId),
      SK: 'META',
      entityType: 'CLAIM',
      claimId,
      shelterId,
      requestId,
      donationId,
      deliveryId,
      itemCategory,
      itemName,
      quantity,
      unit,
      status: 'CONFIRMED',
      idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };

    // Unassigned delivery task omits `volunteerId` for sparse GSI_VolunteerStatus
    const deliveryItem = {
      PK: deliveryPk(deliveryId),
      SK: 'META',
      entityType: 'DELIVERY_TASK',
      deliveryId,
      claimId,
      donationId,
      requestId,
      shelterId,
      itemCategory,
      itemName,
      quantity,
      unit,
      pickupLocation: pickupLocation ? { ...pickupLocation } : null,
      receivingLocation: receivingLocation ? { ...receivingLocation } : null,
      volunteerName: null,
      status: 'WAITING_VOLUNTEER',
      liveLocation: null,
      route: null,
      routeProgressPercent: 0,
      timeline: [
        {
          status: 'WAITING_VOLUNTEER',
          actorId: shelterId,
          note: 'Claim confirmed; delivery task exposed for volunteer acceptance',
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const claimSummary = [{ claimId, donationId, quantity, status: 'CONFIRMED', createdAt: now }];
    const deliverySummary = [{ deliveryId, claimId, quantity, status: 'WAITING_VOLUNTEER', createdAt: now }];

    const transactItems = [];
    const indexMap = {};

    indexMap.donation = transactItems.length;
    transactItems.push({
      Update: {
        TableName: donationsTable,
        Key: { PK: donationPk(donationId), SK: 'META' },
        UpdateExpression:
          'SET availableQuantity = availableQuantity - :qty, reservedQuantity = reservedQuantity + :qty, #ver = #ver + :one, updatedAt = :now',
        ConditionExpression: 'attribute_exists(PK) AND availableQuantity >= :qty',
        ExpressionAttributeNames: { '#ver': 'version' },
        ExpressionAttributeValues: { ':qty': quantity, ':one': 1, ':now': now },
      },
    });

    if (idempotencyKey) {
      indexMap.idempotency = transactItems.length;
      transactItems.push({
        Put: {
          TableName: claimsTable,
          Item: {
            PK: idemReqPk(shelterId, idempotencyKey),
            SK: 'CLAIM',
            entityType: 'CLAIM_IDEMPOTENCY',
            shelterId,
            idempotencyKey,
            claimId,
            createdAt: now,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      });
    }

    transactItems.push({
      Put: {
        TableName: claimsTable,
        Item: claimItem,
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    });

    transactItems.push({
      Put: {
        TableName: claimsTable,
        Item: deliveryItem,
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    });

    indexMap.request = transactItems.length;
    const reqUpdateExpr = requestTimelineEntry
      ? 'SET remainingToCommit = remainingToCommit - :qty, committedQuantity = committedQuantity + :qty, claims = list_append(if_not_exists(claims, :empty), :claimSummary), deliveries = list_append(if_not_exists(deliveries, :empty), :deliverySummary), timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), #ver = #ver + :one, updatedAt = :now'
      : 'SET remainingToCommit = remainingToCommit - :qty, committedQuantity = committedQuantity + :qty, claims = list_append(if_not_exists(claims, :empty), :claimSummary), deliveries = list_append(if_not_exists(deliveries, :empty), :deliverySummary), #ver = #ver + :one, updatedAt = :now';

    const reqValues = {
      ':qty': quantity,
      ':one': 1,
      ':now': now,
      ':empty': [],
      ':claimSummary': claimSummary,
      ':deliverySummary': deliverySummary,
    };
    if (requestTimelineEntry) {
      reqValues[':timelineEntry'] = [{ ...requestTimelineEntry, timestamp: now }];
    }

    transactItems.push({
      Update: {
        TableName: requestsTable,
        Key: { PK: reqPk(requestId), SK: 'META' },
        UpdateExpression: reqUpdateExpr,
        ConditionExpression: 'attribute_exists(PK) AND remainingToCommit >= :qty',
        ExpressionAttributeNames: { '#ver': 'version' },
        ExpressionAttributeValues: reqValues,
      },
    });

    try {
      await client.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (error) {
      if (idempotencyKey && isTransactionConditionFailed(error, indexMap.idempotency)) {
        const lockRes = await client.send(
          new GetCommand({
            TableName: claimsTable,
            Key: { PK: idemReqPk(shelterId, idempotencyKey), SK: 'CLAIM' },
            ConsistentRead: true,
          })
        );
        const existingClaim = lockRes?.Item?.claimId
          ? await findClaimById(lockRes.Item.claimId)
          : null;
        return { errorCode: 'DUPLICATE_CLAIM', claim: existingClaim };
      }

      if (isTransactionConditionFailed(error, indexMap.donation)) {
        const donationRes = await client.send(
          new GetCommand({
            TableName: donationsTable,
            Key: { PK: donationPk(donationId), SK: 'META' },
            ConsistentRead: true,
          })
        );
        return {
          errorCode: 'INSUFFICIENT_STOCK',
          availableStock: donationRes?.Item?.availableQuantity ?? 0,
        };
      }

      if (isTransactionConditionFailed(error, indexMap.request)) {
        const req = await findShelterRequestById(requestId);
        if (!req) return { errorCode: 'REQUEST_NOT_FOUND' };
        return {
          errorCode: 'EXCEEDS_REQUEST_NEED',
          requestRemainingToCommit: req.remainingToCommit ?? 0,
        };
      }

      throw error;
    }

    const [donationAfter, requestAfter] = await Promise.all([
      client.send(
        new GetCommand({
          TableName: donationsTable,
          Key: { PK: donationPk(donationId), SK: 'META' },
          ConsistentRead: true,
        })
      ),
      findShelterRequestById(requestId),
    ]);

    return {
      claim: stripKeys(claimItem),
      deliveryTask: cloneDeliveryShape(deliveryItem),
      request: requestAfter,
      availableStockAfterClaim: donationAfter?.Item?.availableQuantity ?? 0,
    };
  };

  /**
   * Atomic claim cancellation before pickup per frozen v1.5 §4.1.5.
   * Restores DONATION.availableQuantity and decrements reservedQuantity &
   * SHELTER_REQUEST.committedQuantity in a single 4-item transaction.
   */
  const cancelClaimAtomically = async ({ claimId, actorId, reason = null }) => {
    const client = getClient();
    const claim = await findClaimById(claimId);
    if (!claim) return { errorCode: 'CLAIM_NOT_FOUND' };
    if (claim.status !== 'CONFIRMED') {
      return { errorCode: 'CLAIM_NOT_CANCELLABLE', status: claim.status };
    }

    const now = new Date().toISOString();
    const claimsTable = resolveClaimsDeliveriesTable();
    const requestsTable = resolveRequestsTable();
    const donationsTable = resolveDonationsTable();

    const cancelTimeline = [
      {
        status: 'CANCELLED',
        actorId,
        note: reason || 'Claim cancelled by Shelter before volunteer acceptance',
        timestamp: now,
      },
    ];

    try {
      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: claimsTable,
                Key: { PK: claimPk(claimId), SK: 'META' },
                UpdateExpression:
                  'SET #status = :cancelled, cancellationReason = :reason, updatedAt = :now',
                ConditionExpression: 'attribute_exists(PK) AND #status = :confirmed',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':cancelled': 'CANCELLED',
                  ':confirmed': 'CONFIRMED',
                  ':reason': reason,
                  ':now': now,
                },
              },
            },
            {
              Update: {
                TableName: claimsTable,
                Key: { PK: deliveryPk(claim.deliveryId), SK: 'META' },
                UpdateExpression:
                  'SET #status = :cancelled, timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), updatedAt = :now',
                ConditionExpression:
                  'attribute_exists(PK) AND attribute_not_exists(volunteerId) AND #status IN (:waiting, :pendingVolunteer)',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':cancelled': 'CANCELLED',
                  ':waiting': 'WAITING_VOLUNTEER',
                  ':pendingVolunteer': 'PENDING_VOLUNTEER',
                  ':empty': [],
                  ':timelineEntry': cancelTimeline,
                  ':now': now,
                },
              },
            },
            {
              Update: {
                TableName: requestsTable,
                Key: { PK: reqPk(claim.requestId), SK: 'META' },
                UpdateExpression:
                  'SET committedQuantity = committedQuantity - :qty, remainingToCommit = remainingToCommit + :qty, #ver = #ver + :one, updatedAt = :now',
                ConditionExpression: 'attribute_exists(PK) AND committedQuantity >= :qty',
                ExpressionAttributeNames: { '#ver': 'version' },
                ExpressionAttributeValues: {
                  ':qty': claim.quantity,
                  ':one': 1,
                  ':now': now,
                },
              },
            },
            {
              Update: {
                TableName: donationsTable,
                Key: { PK: donationPk(claim.donationId), SK: 'META' },
                UpdateExpression:
                  'SET reservedQuantity = reservedQuantity - :qty, availableQuantity = availableQuantity + :qty, #ver = #ver + :one, updatedAt = :now',
                ConditionExpression: 'attribute_exists(PK) AND reservedQuantity >= :qty',
                ExpressionAttributeNames: { '#ver': 'version' },
                ExpressionAttributeValues: {
                  ':qty': claim.quantity,
                  ':one': 1,
                  ':now': now,
                },
              },
            },
          ],
        })
      );
    } catch (error) {
      if (isTransactionConditionFailed(error, 0)) {
        const latest = await findClaimById(claimId);
        return { errorCode: 'CLAIM_NOT_CANCELLABLE', status: latest?.status };
      }
      if (isTransactionConditionFailed(error, 1)) {
        const delivery = await findDeliveryTaskById(claim.deliveryId);
        return { errorCode: 'DELIVERY_ALREADY_STARTED', deliveryStatus: delivery?.status };
      }
      if (isTransactionConditionFailed(error)) {
        return { errorCode: 'CANCEL_CONFLICT' };
      }
      throw error;
    }

    const [updatedClaim, updatedDelivery] = await Promise.all([
      findClaimById(claimId),
      findDeliveryTaskById(claim.deliveryId),
    ]);

    return { claim: updatedClaim, deliveryTask: updatedDelivery };
  };

  // ---------------- Claims & Delivery Tasks ----------------

  const findClaimsByShelterId = async (shelterId, { status } = {}) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveClaimsDeliveriesTable(),
      IndexName: 'GSI_ShelterCreated',
      KeyConditionExpression: 'shelterId = :shelterId',
      ExpressionAttributeValues: { ':shelterId': shelterId },
      ScanIndexForward: false,
    });
    return items
      .filter((item) => item.entityType === 'CLAIM')
      .filter((item) => !status || item.status === status)
      .map((item) => stripKeys(item));
  };

  const updateClaimRecord = async (claimId, updates = {}) => {
    if (!claimId) return null;
    const safeUpdates = { ...updates };
    delete safeUpdates.claimId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    safeUpdates.updatedAt = new Date().toISOString();

    const expr = buildUpdateExpression(safeUpdates);
    try {
      const res = await getClient().send(
        new UpdateCommand({
          TableName: resolveClaimsDeliveriesTable(),
          Key: { PK: claimPk(claimId), SK: 'META' },
          ...expr,
          ConditionExpression: 'attribute_exists(PK)',
          ReturnValues: 'ALL_NEW',
        })
      );
      return stripKeys(res?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) return null;
      throw error;
    }
  };

  const findDeliveryTaskById = async (deliveryId) => {
    if (!deliveryId) return null;
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveClaimsDeliveriesTable(),
        Key: { PK: deliveryPk(deliveryId), SK: 'META' },
        ConsistentRead: true,
      })
    );
    return cloneDeliveryShape(res?.Item);
  };

  const findDeliveryTasksByShelterId = async (shelterId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveClaimsDeliveriesTable(),
      IndexName: 'GSI_ShelterCreated',
      KeyConditionExpression: 'shelterId = :shelterId',
      ExpressionAttributeValues: { ':shelterId': shelterId },
      ScanIndexForward: false,
    });
    return items
      .filter((item) => item.entityType === 'DELIVERY_TASK')
      .map(cloneDeliveryShape);
  };

  const findAllDeliveryTasks = async () => {
    const client = getClient();
    const tableName = resolveClaimsDeliveriesTable();
    const batches = await Promise.all(
      ALL_DELIVERY_STATUSES.map((status) =>
        queryAllPages(client, QueryCommand, {
          TableName: tableName,
          IndexName: 'GSI_StatusCreated',
          KeyConditionExpression: '#status = :status',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': status },
          ScanIndexForward: false,
        })
      )
    );
    return batches
      .flat()
      .filter((item) => item.entityType === 'DELIVERY_TASK')
      .map(cloneDeliveryShape)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  const acceptDeliveryTaskAtomically = async ({
    deliveryId,
    volunteerId,
    volunteerName,
    route,
    nextStatus,
    note,
    scheduledPickupAt = null,
    assignmentPriority = null,
  }) => {
    const now = new Date().toISOString();
    try {
      const res = await getClient().send(
        new UpdateCommand({
          TableName: resolveClaimsDeliveriesTable(),
          Key: { PK: deliveryPk(deliveryId), SK: 'META' },
          UpdateExpression:
            'SET volunteerId = :volId, volunteerName = :volName, #status = :nextStatus, acceptedAt = :now, scheduledPickupAt = :scheduledPickupAt, assignmentPriority = :assignmentPriority, #route = :route, originalRoute = if_not_exists(originalRoute, :route), routeProgressPercent = if_not_exists(routeProgressPercent, :zero), timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), updatedAt = :now',
          ConditionExpression:
            'attribute_exists(PK) AND attribute_not_exists(volunteerId) AND #status IN (:waiting, :pendingVolunteer)',
          ExpressionAttributeNames: {
            '#status': 'status',
            '#route': 'route',
          },
          ExpressionAttributeValues: {
            ':volId': volunteerId,
            ':volName': volunteerName,
            ':nextStatus': nextStatus,
            ':now': now,
            ':scheduledPickupAt': scheduledPickupAt ?? null,
            ':assignmentPriority': assignmentPriority ?? null,
            ':route': route,
            ':zero': 0,
            ':empty': [],
            ':timelineEntry': [{ status: nextStatus, actorId: volunteerId, note, timestamp: now }],
            ':waiting': 'WAITING_VOLUNTEER',
            ':pendingVolunteer': 'PENDING_VOLUNTEER',
          },
          ReturnValues: 'ALL_NEW',
        })
      );
      return { deliveryTask: cloneDeliveryShape(res?.Attributes) };
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        const existing = await findDeliveryTaskById(deliveryId);
        if (!existing) return { errorCode: 'NOT_FOUND' };
        return { errorCode: 'ALREADY_ACCEPTED', currentStatus: existing.status };
      }
      throw error;
    }
  };

  const createDeliveryTaskRecord = async (taskData) => {
    const now = new Date().toISOString();
    const deliveryId = randomUUID();
    const item = {
      PK: deliveryPk(deliveryId),
      SK: 'META',
      entityType: 'DELIVERY_TASK',
      deliveryId,
      ...taskData,
      createdAt: now,
      updatedAt: now,
    };
    if (item.volunteerId == null) {
      delete item.volunteerId; // Sparse GSI_VolunteerStatus hygiene
    }
    await getClient().send(
      new PutCommand({
        TableName: resolveClaimsDeliveriesTable(),
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );
    return cloneDeliveryShape(item);
  };

  const updateDeliveryTaskRecord = async (deliveryId, updates = {}, options = {}) => {
    if (!deliveryId) return null;
    const safeUpdates = { ...updates };
    delete safeUpdates.deliveryId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    if (Array.isArray(safeUpdates.locationHistory) && safeUpdates.locationHistory.length > MAX_LOCATION_HISTORY) {
      safeUpdates.locationHistory = safeUpdates.locationHistory.slice(-MAX_LOCATION_HISTORY);
    }
    safeUpdates.updatedAt = new Date().toISOString();

    const removeVolunteerId = safeUpdates.volunteerId === null;
    if (removeVolunteerId) {
      delete safeUpdates.volunteerId;
    }

    const expr = buildUpdateExpression(safeUpdates);
    let conditionExpression = 'attribute_exists(PK)';
    if (removeVolunteerId) {
      expr.UpdateExpression += ' REMOVE volunteerId';
      conditionExpression +=
        ' AND (attribute_not_exists(physicalCustodyStatus) OR physicalCustodyStatus <> :heldByVol)';
      expr.ExpressionAttributeValues[':heldByVol'] = 'HELD_BY_VOLUNTEER';
    }
    if (Array.isArray(options.expectedNotStatuses) && options.expectedNotStatuses.length > 0) {
      expr.ExpressionAttributeNames['#condStatus'] = 'status';
      options.expectedNotStatuses.forEach((st, idx) => {
        const key = `:notSt${idx}`;
        expr.ExpressionAttributeValues[key] = st;
        conditionExpression += ` AND #condStatus <> ${key}`;
      });
    }
    if (options.requireBeforeHalfway) {
      expr.ExpressionAttributeNames['#condHalfway'] = 'halfwayReached';
      expr.ExpressionAttributeNames['#condProg'] = 'routeProgressPercent';
      expr.ExpressionAttributeValues[':trueHalfway'] = true;
      expr.ExpressionAttributeValues[':halfPct'] = 50;
      conditionExpression +=
        ' AND (attribute_not_exists(#condHalfway) OR #condHalfway <> :trueHalfway)' +
        ' AND (attribute_not_exists(#condProg) OR #condProg < :halfPct)';
    }

    try {
      const res = await getClient().send(
        new UpdateCommand({
          TableName: resolveClaimsDeliveriesTable(),
          Key: { PK: deliveryPk(deliveryId), SK: 'META' },
          ...expr,
          ConditionExpression: conditionExpression,
          ReturnValues: 'ALL_NEW',
        })
      );
      return cloneDeliveryShape(res?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        if (removeVolunteerId) {
          const existing = await findDeliveryTaskById(deliveryId);
          if (existing?.physicalCustodyStatus === 'HELD_BY_VOLUNTEER') {
            const err = new Error(
              'Cannot remove assigned volunteer while physicalCustodyStatus is HELD_BY_VOLUNTEER'
            );
            err.code = 'CANNOT_UNASSIGN_WHILE_IN_CUSTODY';
            err.statusCode = 409;
            throw err;
          }
        }
        return null;
      }
      throw error;
    }
  };

  /**
   * Atomic partial-delivery split per frozen v1.5 §4.1.7 Step A.
   * Example: claim 30 -> deliver 20 (COMPLETED/DELIVERED) + remain 10 (child C2/D2).
   * Never double-reserves remaining quantity; preserves exact custody rules.
   */
  const splitPartialDeliveryAtomically = async ({
    claimId,
    deliveryId,
    originalQuantity,
    deliveredQuantity,
    hasPickedUp,
    actorId,
    idempotencyKey = null,
    note = null,
  }) => {
    const remainingQuantity = originalQuantity - deliveredQuantity;
    if (
      typeof deliveredQuantity !== 'number' ||
      deliveredQuantity <= 0 ||
      remainingQuantity <= 0
    ) {
      return { errorCode: 'INVALID_SPLIT_QUANTITIES' };
    }

    const client = getClient();
    const claimsTable = resolveClaimsDeliveriesTable();
    const donationsTable = resolveDonationsTable();
    const requestsTable = resolveRequestsTable();

    const [parentClaim, parentDelivery] = await Promise.all([
      findClaimById(claimId),
      findDeliveryTaskById(deliveryId),
    ]);
    if (!parentClaim || !parentDelivery) {
      return { errorCode: 'NOT_FOUND' };
    }

    // Custody integrity guard: never fall through to PENDING_VOLUNTEER when picked up.
    if (hasPickedUp && !parentDelivery.volunteerId) {
      return { errorCode: 'MISSING_VOLUNTEER_FOR_CUSTODY' };
    }

    const now = new Date().toISOString();
    const childClaimId = randomUUID();
    const childDeliveryId = randomUUID();
    const allowedParentStatuses = hasPickedUp
      ? ['PICKED_UP', 'IN_TRANSIT', 'REROUTED']
      : ['WAITING_VOLUNTEER', 'PENDING_VOLUNTEER'];
    const childStatus = hasPickedUp ? 'REROUTE_PENDING' : 'PENDING_VOLUNTEER';
    const childCustodyStatus = hasPickedUp ? 'HELD_BY_VOLUNTEER' : 'AT_COLLECTION_POINT';

    const childClaimItem = {
      PK: claimPk(childClaimId),
      SK: 'META',
      entityType: 'CLAIM',
      claimId: childClaimId,
      parentClaimId: claimId,
      shelterId: parentClaim.shelterId,
      requestId: parentClaim.requestId,
      donationId: parentClaim.donationId,
      deliveryId: childDeliveryId,
      itemCategory: parentClaim.itemCategory,
      itemName: parentClaim.itemName,
      quantity: remainingQuantity,
      unit: parentClaim.unit,
      status: 'CONFIRMED',
      ...(hasPickedUp ? { custodyStatus: 'HELD_BY_VOLUNTEER' } : {}),
      createdAt: now,
      updatedAt: now,
    };

    const childDeliveryItem = {
      PK: deliveryPk(childDeliveryId),
      SK: 'META',
      entityType: 'DELIVERY_TASK',
      deliveryId: childDeliveryId,
      parentDeliveryId: deliveryId,
      claimId: childClaimId,
      donationId: parentDelivery.donationId,
      requestId: parentDelivery.requestId,
      shelterId: parentDelivery.shelterId,
      itemCategory: parentDelivery.itemCategory,
      itemName: parentDelivery.itemName,
      quantity: remainingQuantity,
      unit: parentDelivery.unit,
      pickupLocation: parentDelivery.pickupLocation ? { ...parentDelivery.pickupLocation } : null,
      receivingLocation: parentDelivery.receivingLocation ? { ...parentDelivery.receivingLocation } : null,
      // Case A (hasPickedUp = true): preserve validated volunteer & set REROUTE_PENDING / HELD_BY_VOLUNTEER
      // Case B (hasPickedUp = false): omit volunteerId (sparse GSI) & set PENDING_VOLUNTEER / AT_COLLECTION_POINT
      ...(hasPickedUp
        ? {
            volunteerId: parentDelivery.volunteerId,
            volunteerName: parentDelivery.volunteerName ?? null,
            status: childStatus,
            physicalCustodyStatus: childCustodyStatus,
          }
        : {
            volunteerName: null,
            status: childStatus,
            physicalCustodyStatus: childCustodyStatus,
          }),
      routeProgressPercent: 0,
      timeline: [
        {
          status: childStatus,
          actorId,
          note:
            note ||
            `Partial delivery split from ${deliveryId}: ${remainingQuantity} ${parentDelivery.unit} remaining (${childCustodyStatus})`,
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const transactItems = [];
    const indexMap = {};

    if (idempotencyKey) {
      indexMap.idempotency = transactItems.length;
      transactItems.push({
        Put: {
          TableName: claimsTable,
          Item: {
            PK: idemReqPk(actorId, idempotencyKey),
            SK: 'PARTIAL',
            entityType: 'PARTIAL_IDEMPOTENCY',
            actorId,
            idempotencyKey,
            parentClaimId: claimId,
            childClaimId,
            childDeliveryId,
            createdAt: now,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      });
    }

    indexMap.parentClaim = transactItems.length;
    transactItems.push({
      Update: {
        TableName: claimsTable,
        Key: { PK: claimPk(claimId), SK: 'META' },
        UpdateExpression: 'SET quantity = :deliveredQty, #status = :completed, updatedAt = :now',
        ConditionExpression:
          'attribute_exists(PK) AND #status = :confirmed AND quantity = :origQty',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':deliveredQty': deliveredQuantity,
          ':completed': 'COMPLETED',
          ':confirmed': 'CONFIRMED',
          ':origQty': originalQuantity,
          ':now': now,
        },
      },
    });

    indexMap.parentDelivery = transactItems.length;
    const statusPlaceholders = allowedParentStatuses.map((_, i) => `:parentStatus${i}`);
    const parentDeliveryValues = {
      ':deliveredQty': deliveredQuantity,
      ':delivered': 'DELIVERED',
      ':origQty': originalQuantity,
      ':empty': [],
      ':timelineEntry': [
        {
          status: 'DELIVERED',
          actorId,
          note: note || `Delivered ${deliveredQuantity} of ${originalQuantity}; split remainder to ${childDeliveryId}`,
          timestamp: now,
        },
      ],
      ':now': now,
    };
    allowedParentStatuses.forEach((status, i) => {
      parentDeliveryValues[`:parentStatus${i}`] = status;
    });
    transactItems.push({
      Update: {
        TableName: claimsTable,
        Key: { PK: deliveryPk(deliveryId), SK: 'META' },
        UpdateExpression:
          'SET quantity = :deliveredQty, #status = :delivered, timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), updatedAt = :now',
        ConditionExpression: `attribute_exists(PK) AND #status IN (${statusPlaceholders.join(', ')}) AND quantity = :origQty`,
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: parentDeliveryValues,
      },
    });

    transactItems.push({
      Put: {
        TableName: claimsTable,
        Item: childClaimItem,
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    });

    transactItems.push({
      Put: {
        TableName: claimsTable,
        Item: childDeliveryItem,
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    });

    indexMap.donation = transactItems.length;
    transactItems.push({
      Update: {
        TableName: donationsTable,
        Key: { PK: donationPk(parentClaim.donationId), SK: 'META' },
        UpdateExpression:
          'SET reservedQuantity = reservedQuantity - :deliveredQty, deliveredQuantity = deliveredQuantity + :deliveredQty, #ver = #ver + :one, updatedAt = :now',
        ConditionExpression: 'attribute_exists(PK) AND reservedQuantity >= :deliveredQty',
        ExpressionAttributeNames: { '#ver': 'version' },
        ExpressionAttributeValues: {
          ':deliveredQty': deliveredQuantity,
          ':one': 1,
          ':now': now,
        },
      },
    });

    indexMap.request = transactItems.length;
    transactItems.push({
      Update: {
        TableName: requestsTable,
        Key: { PK: reqPk(parentClaim.requestId), SK: 'META' },
        UpdateExpression:
          'SET committedQuantity = committedQuantity - :deliveredQty, receivedQuantity = receivedQuantity + :deliveredQty, #ver = #ver + :one, updatedAt = :now',
        ConditionExpression: 'attribute_exists(PK) AND committedQuantity >= :deliveredQty',
        ExpressionAttributeNames: { '#ver': 'version' },
        ExpressionAttributeValues: {
          ':deliveredQty': deliveredQuantity,
          ':one': 1,
          ':now': now,
        },
      },
    });

    try {
      await client.send(new TransactWriteCommand({ TransactItems: transactItems }));
    } catch (error) {
      if (idempotencyKey && isTransactionConditionFailed(error, indexMap.idempotency)) {
        const lockRes = await client.send(
          new GetCommand({
            TableName: claimsTable,
            Key: { PK: idemReqPk(actorId, idempotencyKey), SK: 'PARTIAL' },
            ConsistentRead: true,
          })
        );
        return {
          errorCode: 'DUPLICATE_PARTIAL_DELIVERY',
          childClaimId: lockRes?.Item?.childClaimId ?? null,
          childDeliveryId: lockRes?.Item?.childDeliveryId ?? null,
        };
      }
      if (isTransactionConditionFailed(error)) {
        return { errorCode: 'PARTIAL_DELIVERY_CONFLICT' };
      }
      throw error;
    }

    return {
      parentClaim: await findClaimById(claimId),
      parentDelivery: await findDeliveryTaskById(deliveryId),
      childClaim: stripKeys(childClaimItem),
      childDelivery: cloneDeliveryShape(childDeliveryItem),
    };
  };

  // ---------------- Notifications ----------------

  const createShelterNotification = async ({
    shelterId,
    category,
    message,
    relatedRequestId = null,
    relatedDonationId = null,
    relatedDeliveryId = null,
  }) => {
    const notificationId = randomUUID();
    const createdAt = new Date().toISOString();
    const item = {
      PK: shelterPk(shelterId),
      SK: `NOTIF#${createdAt}#${notificationId}`,
      entityType: 'SHELTER_NOTIFICATION',
      notificationId,
      shelterId,
      category,
      message,
      relatedRequestId,
      relatedDonationId,
      relatedDeliveryId,
      isRead: false,
      readAt: null,
      createdAt,
    };
    await getClient().send(
      new PutCommand({
        TableName: resolveNotificationsTable(),
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );
    return stripKeys(item);
  };

  const findNotificationsByShelterId = async (
    shelterId,
    { category, unreadOnly = false } = {}
  ) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': shelterPk(shelterId), ':prefix': 'NOTIF#' },
      ScanIndexForward: false,
    });
    return items
      .filter((n) => !category || n.category === category)
      .filter((n) => !unreadOnly || !n.isRead)
      .map((n) => stripKeys(n));
  };

  const findNotificationRecordById = async (notificationId) => {
    if (!notificationId) return null;
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      IndexName: 'GSI_NotificationId',
      KeyConditionExpression: 'notificationId = :nid',
      ExpressionAttributeValues: { ':nid': notificationId },
    });
    return items[0] || null;
  };

  const findNotificationById = async (notificationId) => {
    const found = await findNotificationRecordById(notificationId);
    return stripKeys(found);
  };

  const markNotificationRead = async (notificationId) => {
    const existing = await findNotificationRecordById(notificationId);
    if (!existing) return null;
    const now = existing.readAt || new Date().toISOString();
    const res = await getClient().send(
      new UpdateCommand({
        TableName: resolveNotificationsTable(),
        Key: { PK: existing.PK, SK: existing.SK },
        UpdateExpression: 'SET isRead = :true, readAt = :readAt',
        ExpressionAttributeValues: { ':true': true, ':readAt': now },
        ReturnValues: 'ALL_NEW',
      })
    );
    return stripKeys(res?.Attributes);
  };

  const markAllNotificationsReadForShelter = async (shelterId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': shelterPk(shelterId), ':prefix': 'NOTIF#' },
    });
    const unread = items.filter((n) => !n.isRead);
    const now = new Date().toISOString();
    await Promise.all(
      unread.map((n) =>
        getClient().send(
          new UpdateCommand({
            TableName: resolveNotificationsTable(),
            Key: { PK: n.PK, SK: n.SK },
            UpdateExpression: 'SET isRead = :true, readAt = :now',
            ExpressionAttributeValues: { ':true': true, ':now': now },
          })
        )
      )
    );
    return unread.length;
  };

  // ---------------- Receiving Locations & Preferences ----------------

  const findReceivingLocationsByShelterId = async (shelterId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveRequestsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': shelterPk(shelterId), ':prefix': 'LOC#' },
      ConsistentRead: true,
    });
    return items
      .map((item) => stripKeys(item))
      .sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
  };

  const createReceivingLocation = async ({
    shelterId,
    label,
    address,
    city = null,
    district = null,
    state = null,
    pinCode = null,
    latitude = null,
    longitude = null,
    isDefault = false,
  }) => {
    const client = getClient();
    const tableName = resolveRequestsTable();
    const now = new Date().toISOString();
    const locationId = randomUUID();
    const item = {
      PK: shelterPk(shelterId),
      SK: locSk(locationId),
      entityType: 'RECEIVING_LOCATION',
      locationId,
      shelterId,
      label,
      address,
      city,
      district,
      state,
      pinCode,
      latitude,
      longitude,
      isDefault,
      createdAt: now,
      updatedAt: now,
    };

    if (isDefault) {
      const existing = await findReceivingLocationsByShelterId(shelterId);
      const unsetOps = existing
        .filter((loc) => loc.isDefault)
        .map((loc) => ({
          Update: {
            TableName: tableName,
            Key: { PK: shelterPk(shelterId), SK: locSk(loc.locationId) },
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

  const findReceivingLocationById = async (locationId, { shelterId } = {}) => {
    if (!locationId) return null;
    if (!shelterId) {
      throw createUnsupportedError(
        'RECEIVING_LOCATION_LOOKUP_REQUIRES_SHELTER_ID',
        'Frozen schema v1.5 keys RECEIVING_LOCATION by SHELTER#<shelterId> / LOC#<locationId>. Pass { shelterId }.'
      );
    }
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveRequestsTable(),
        Key: { PK: shelterPk(shelterId), SK: locSk(locationId) },
        ConsistentRead: true,
      })
    );
    return stripKeys(res?.Item);
  };

  const updateReceivingLocationById = async (locationId, updates = {}, { shelterId } = {}) => {
    if (!locationId) return null;
    if (!shelterId) {
      throw createUnsupportedError(
        'RECEIVING_LOCATION_LOOKUP_REQUIRES_SHELTER_ID',
        'Frozen schema v1.5 keys RECEIVING_LOCATION by SHELTER#<shelterId> / LOC#<locationId>. Pass { shelterId }.'
      );
    }

    const client = getClient();
    const tableName = resolveRequestsTable();
    const now = new Date().toISOString();
    const safeUpdates = { ...updates };
    delete safeUpdates.locationId;
    delete safeUpdates.shelterId;
    delete safeUpdates.PK;
    delete safeUpdates.SK;
    delete safeUpdates.entityType;
    safeUpdates.updatedAt = now;

    const expr = buildUpdateExpression(safeUpdates);
    if (safeUpdates.isDefault === true) {
      const existing = await findReceivingLocationsByShelterId(shelterId);
      const unsetOps = existing
        .filter((loc) => loc.locationId !== locationId && loc.isDefault)
        .map((loc) => ({
          Update: {
            TableName: tableName,
            Key: { PK: shelterPk(shelterId), SK: locSk(loc.locationId) },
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
                Key: { PK: shelterPk(shelterId), SK: locSk(locationId) },
                ...expr,
                ConditionExpression: 'attribute_exists(PK)',
              },
            },
          ],
        })
      );
      return findReceivingLocationById(locationId, { shelterId });
    }

    try {
      const res = await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: shelterPk(shelterId), SK: locSk(locationId) },
          ...expr,
          ConditionExpression: 'attribute_exists(PK)',
          ReturnValues: 'ALL_NEW',
        })
      );
      return stripKeys(res?.Attributes);
    } catch (error) {
      if (isConditionalCheckFailed(error)) return null;
      throw error;
    }
  };

  const findShelterPreferences = async (shelterId) => {
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveRequestsTable(),
        Key: { PK: shelterPk(shelterId), SK: 'PREFS' },
        ConsistentRead: true,
      })
    );
    return res?.Item
      ? {
          notificationPreferences: { ...res.Item.notificationPreferences },
          language: res.Item.language,
        }
      : {
          notificationPreferences: { email: true, inApp: true, deliveryAlerts: true },
          language: 'en',
        };
  };

  const upsertShelterPreferences = async (shelterId, updates = {}) => {
    const existing = await findShelterPreferences(shelterId);
    const next = {
      notificationPreferences: {
        ...existing.notificationPreferences,
        ...(updates.notificationPreferences || {}),
      },
      language: updates.language ?? existing.language,
    };
    await getClient().send(
      new PutCommand({
        TableName: resolveRequestsTable(),
        Item: {
          PK: shelterPk(shelterId),
          SK: 'PREFS',
          entityType: 'SHELTER_PREFERENCES',
          shelterId,
          ...next,
          updatedAt: new Date().toISOString(),
        },
      })
    );
    return { ...next };
  };

  const clearShelterData = async () => {
    assertSafeForDynamoDbReset('shelter');
    throw new Error(
      'clearShelterData() is not implemented for DynamoDB to prevent accidental table-wide deletes.'
    );
  };

  return {
    createShelterRequestRecord,
    findShelterRequestById,
    findShelterRequestByIdempotencyKey,
    findShelterRequestsByShelterId,
    findAllShelterRequests,
    updateShelterRequestRecord,
    getReservedQuantityByDonationId,
    getReservedQuantitiesMap,
    reserveDonationStockAtomically,
    findClaimsByShelterId,
    findClaimById,
    cancelClaimAtomically,
    findDeliveryTaskById,
    findDeliveryTasksByShelterId,
    findAllDeliveryTasks,
    acceptDeliveryTaskAtomically,
    createDeliveryTaskRecord,
    updateDeliveryTaskRecord,
    splitPartialDeliveryAtomically,
    updateClaimRecord,
    createShelterNotification,
    findNotificationsByShelterId,
    findNotificationById,
    markNotificationRead,
    markAllNotificationsReadForShelter,
    createReceivingLocation,
    findReceivingLocationsByShelterId,
    findReceivingLocationById,
    updateReceivingLocationById,
    findShelterPreferences,
    upsertShelterPreferences,
    clearShelterData,
  };
};

export const shelterDynamoDbRepository = createShelterDynamoDbRepository();
