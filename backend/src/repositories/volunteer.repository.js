import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { volunteerDynamoDbRepository } from './dynamodb/volunteer.dynamodb.repository.js';

/**
 * Temporary in-memory Volunteer metadata repository.
 * Stores Volunteer-specific profile preferences, availability, events, and notifications
 * without duplicating shared user or delivery records.
 * Designed with an async interface so it can be replaced with Amazon DynamoDB later.
 */
const volunteerSettingsById = new Map();
const volunteerNotificationsById = new Map();
const volunteerNotificationEventKeys = new Set();
const volunteerEventsById = new Map();

const DEFAULT_SETTINGS = Object.freeze({
  availability: 'AVAILABLE', // 'AVAILABLE' | 'UNAVAILABLE'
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

const cloneSettings = (settings) => ({
  ...settings,
  preferredServiceAreas: [...(settings.preferredServiceAreas || [])],
  preferredDeliveryTimes: [...(settings.preferredDeliveryTimes || [])],
  notificationPreferences: { ...(settings.notificationPreferences || {}) },
});

export const findVolunteerSettings = async (volunteerId) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.findVolunteerSettings(volunteerId);
  const existing = volunteerSettingsById.get(volunteerId);
  return cloneSettings(existing || DEFAULT_SETTINGS);
};

export const upsertVolunteerSettings = async (volunteerId, updates) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.upsertVolunteerSettings(volunteerId, updates);
  const existing = await findVolunteerSettings(volunteerId);
  const next = {
    ...existing,
    ...updates,
    preferredServiceAreas:
      updates.preferredServiceAreas !== undefined
        ? [...updates.preferredServiceAreas]
        : existing.preferredServiceAreas,
    preferredDeliveryTimes:
      updates.preferredDeliveryTimes !== undefined
        ? [...updates.preferredDeliveryTimes]
        : existing.preferredDeliveryTimes,
    notificationPreferences: {
      ...existing.notificationPreferences,
      ...(updates.notificationPreferences || {}),
    },
  };
  volunteerSettingsById.set(volunteerId, next);
  return cloneSettings(next);
};

export const createVolunteerEvent = async ({
  volunteerId,
  deliveryId = null,
  eventType,
  message,
  metadata = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return volunteerDynamoDbRepository.createVolunteerEvent({
      volunteerId, deliveryId, eventType, message, metadata,
    });
  }
  const event = {
    eventId: randomUUID(),
    volunteerId,
    deliveryId,
    eventType,
    message,
    metadata: metadata ? { ...metadata } : null,
    timestamp: new Date().toISOString(),
  };
  volunteerEventsById.set(event.eventId, event);
  return { ...event };
};

export const findVolunteerEventsByVolunteerId = async (volunteerId, { limit = 20 } = {}) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.findVolunteerEventsByVolunteerId(volunteerId, { limit });
  const results = [];
  for (const event of volunteerEventsById.values()) {
    if (event.volunteerId !== volunteerId) continue;
    results.push({ ...event });
  }
  return results
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, limit);
};

export const createVolunteerNotification = async ({
  volunteerId,
  category,
  message,
  relatedDeliveryId = null,
  eventKey = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return volunteerDynamoDbRepository.createVolunteerNotification({
      volunteerId, category, message, relatedDeliveryId, eventKey,
    });
  }
  if (eventKey && volunteerNotificationEventKeys.has(eventKey)) {
    return null;
  }
  const notification = {
    notificationId: randomUUID(),
    volunteerId,
    category,
    message,
    relatedDeliveryId,
    eventKey,
    isRead: false,
    readAt: null,
    createdAt: new Date().toISOString(),
  };
  volunteerNotificationsById.set(notification.notificationId, notification);
  if (eventKey) {
    volunteerNotificationEventKeys.add(eventKey);
  }
  return { ...notification };
};

export const findVolunteerNotificationsById = async (
  volunteerId,
  { category, unreadOnly = false } = {}
) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.findVolunteerNotificationsById(volunteerId, { category, unreadOnly });
  const results = [];
  for (const n of volunteerNotificationsById.values()) {
    if (n.volunteerId !== volunteerId) continue;
    if (category && n.category !== category) continue;
    if (unreadOnly && n.isRead) continue;
    results.push({ ...n });
  }
  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findVolunteerNotificationById = async (notificationId) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.findVolunteerNotificationById(notificationId);
  if (!notificationId) return null;
  const n = volunteerNotificationsById.get(notificationId);
  return n ? { ...n } : null;
};

export const markVolunteerNotificationReadById = async (notificationId) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.markVolunteerNotificationReadById(notificationId);
  const existing = volunteerNotificationsById.get(notificationId);
  if (!existing) return null;
  const updated = {
    ...existing,
    isRead: true,
    readAt: existing.readAt || new Date().toISOString(),
  };
  volunteerNotificationsById.set(notificationId, updated);
  return { ...updated };
};

export const markAllVolunteerNotificationsReadById = async (volunteerId) => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.markAllVolunteerNotificationsReadById(volunteerId);
  const now = new Date().toISOString();
  let updatedCount = 0;
  for (const [id, existing] of volunteerNotificationsById.entries()) {
    if (existing.volunteerId !== volunteerId || existing.isRead) continue;
    volunteerNotificationsById.set(id, { ...existing, isRead: true, readAt: now });
    updatedCount += 1;
  }
  return updatedCount;
};

export const clearVolunteerData = async () => {
  if (env.isDynamoDbEnabled) return volunteerDynamoDbRepository.clearVolunteerData();
  volunteerSettingsById.clear();
  volunteerNotificationsById.clear();
  volunteerNotificationEventKeys.clear();
  volunteerEventsById.clear();
};
