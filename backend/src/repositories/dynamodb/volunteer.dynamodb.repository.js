import { randomUUID } from 'node:crypto';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { getDynamoDbDocumentClient, getTableName } from '../../config/dynamodb.js';
import {
  assertSafeForDynamoDbReset,
  queryAllPages,
  stripKeys,
} from './itemHelpers.js';

const DEFAULT_SETTINGS = Object.freeze({
  availability: 'AVAILABLE',
  profileImageUrl: null,
  preferredServiceAreas: [],
  maxTravelDistanceKm: 25,
  preferredDeliveryTimes: [],
  pickupPreferences: '',
  destinationPreferences: '',
  transportNotes: '',
  notificationPreferences: {
    email: true,
    inApp: true,
    taskAlerts: true,
    deliveryUpdates: true,
  },
  locationSharingEnabled: true,
});

const cloneSettings = (settings) => {
  const clean = stripKeys(settings) || {};
  return {
    ...DEFAULT_SETTINGS,
    ...clean,
    preferredServiceAreas: [...(clean.preferredServiceAreas || DEFAULT_SETTINGS.preferredServiceAreas)],
    preferredDeliveryTimes: [...(clean.preferredDeliveryTimes || DEFAULT_SETTINGS.preferredDeliveryTimes)],
    notificationPreferences: {
      ...DEFAULT_SETTINGS.notificationPreferences,
      ...(clean.notificationPreferences || {}),
    },
  };
};

const volunteerPk = (volunteerId) => `VOLUNTEER#${volunteerId}`;

/**
 * Factory for the DynamoDB Volunteer repository adapter.
 * Implements `frostcourier_volunteer_settings` and `frostcourier_notifications`
 * per docs/dynamodb/final-schema.md Version 1.5.
 *
 * WebSocket rooms, clients, and listeners remain ephemeral in `liveTrackingWs.js`
 * and are never persisted to DynamoDB.
 */
export const createVolunteerDynamoDbRepository = ({
  getClient = getDynamoDbDocumentClient,
  resolveSettingsTable = () => getTableName('volunteer_settings'),
  resolveNotificationsTable = () => getTableName('notifications'),
} = {}) => {
  const findVolunteerSettings = async (volunteerId) => {
    const res = await getClient().send(
      new GetCommand({
        TableName: resolveSettingsTable(),
        Key: { PK: volunteerPk(volunteerId), SK: 'SETTINGS' },
        ConsistentRead: true,
      })
    );
    const settings = cloneSettings(res?.Item);
    delete settings.volunteerId;
    delete settings.updatedAt;
    return settings;
  };

  const upsertVolunteerSettings = async (volunteerId, updates = {}) => {
    const existing = await findVolunteerSettings(volunteerId);
    const next = {
      ...existing,
      ...updates,
      preferredServiceAreas:
        updates.preferredServiceAreas !== undefined
          ? [...updates.preferredServiceAreas]
          : [...existing.preferredServiceAreas],
      preferredDeliveryTimes:
        updates.preferredDeliveryTimes !== undefined
          ? [...updates.preferredDeliveryTimes]
          : [...existing.preferredDeliveryTimes],
      notificationPreferences: {
        ...existing.notificationPreferences,
        ...(updates.notificationPreferences || {}),
      },
    };

    await getClient().send(
      new PutCommand({
        TableName: resolveSettingsTable(),
        Item: {
          PK: volunteerPk(volunteerId),
          SK: 'SETTINGS',
          entityType: 'VOLUNTEER_SETTINGS',
          volunteerId,
          ...next,
          updatedAt: new Date().toISOString(),
        },
      })
    );

    return cloneSettings(next);
  };

  const createVolunteerEvent = async ({
    volunteerId,
    deliveryId = null,
    eventType,
    message,
    metadata = null,
  }) => {
    const eventId = randomUUID();
    const timestamp = new Date().toISOString();
    const item = {
      PK: volunteerPk(volunteerId),
      SK: `EVENT#${timestamp}#${eventId}`,
      entityType: 'VOLUNTEER_EVENT',
      eventId,
      volunteerId,
      deliveryId,
      eventType,
      message,
      metadata: metadata ? { ...metadata } : null,
      timestamp,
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

  const findVolunteerEventsByVolunteerId = async (volunteerId, { limit = 20 } = {}) => {
    const items = await queryAllPages(
      getClient(),
      QueryCommand,
      {
        TableName: resolveNotificationsTable(),
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': volunteerPk(volunteerId),
          ':prefix': 'EVENT#',
        },
        ScanIndexForward: false,
        Limit: limit,
      },
      limit
    );
    return items.map((item) => stripKeys(item));
  };

  const createVolunteerNotification = async ({
    volunteerId,
    category,
    message,
    relatedDeliveryId = null,
    eventKey = null,
  }) => {
    const client = getClient();
    const tableName = resolveNotificationsTable();
    const pk = volunteerPk(volunteerId);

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
      entityType: 'VOLUNTEER_NOTIFICATION',
      notificationId,
      volunteerId,
      category,
      message,
      relatedDeliveryId,
      eventKey,
      isRead: false,
      readAt: null,
      createdAt,
    };

    await client.send(
      new PutCommand({
        TableName: tableName,
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      })
    );

    return stripKeys(item);
  };

  const findVolunteerNotificationsById = async (
    volunteerId,
    { category, unreadOnly = false } = {}
  ) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': volunteerPk(volunteerId),
        ':prefix': 'NOTIF#',
      },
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
    return items.find((i) => !i.entityType || i.entityType === 'VOLUNTEER_NOTIFICATION') || null;
  };

  const findVolunteerNotificationById = async (notificationId) => {
    const found = await findNotificationRecordById(notificationId);
    return stripKeys(found);
  };

  const markVolunteerNotificationReadById = async (notificationId) => {
    const existing = await findNotificationRecordById(notificationId);
    if (!existing) return null;
    const readAt = existing.readAt || new Date().toISOString();
    const res = await getClient().send(
      new UpdateCommand({
        TableName: resolveNotificationsTable(),
        Key: { PK: existing.PK, SK: existing.SK },
        UpdateExpression: 'SET isRead = :true, readAt = :readAt',
        ExpressionAttributeValues: { ':true': true, ':readAt': readAt },
        ReturnValues: 'ALL_NEW',
      })
    );
    return stripKeys(res?.Attributes);
  };

  const markAllVolunteerNotificationsReadById = async (volunteerId) => {
    const items = await queryAllPages(getClient(), QueryCommand, {
      TableName: resolveNotificationsTable(),
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': volunteerPk(volunteerId),
        ':prefix': 'NOTIF#',
      },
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

  const clearVolunteerData = async () => {
    assertSafeForDynamoDbReset('volunteer');
    throw new Error(
      'clearVolunteerData() is not implemented for DynamoDB to prevent accidental table-wide deletes.'
    );
  };

  return {
    findVolunteerSettings,
    upsertVolunteerSettings,
    createVolunteerEvent,
    findVolunteerEventsByVolunteerId,
    createVolunteerNotification,
    findVolunteerNotificationsById,
    findVolunteerNotificationById,
    markVolunteerNotificationReadById,
    markAllVolunteerNotificationsReadById,
    clearVolunteerData,
  };
};

export const volunteerDynamoDbRepository = createVolunteerDynamoDbRepository();
