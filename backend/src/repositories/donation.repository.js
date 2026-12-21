import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { createDonationDynamoDbRepository } from './dynamodb/donation.dynamodb.repository.js';

export const DONATION_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  RECEIVED: 'RECEIVED',
  MATCHED: 'MATCHED',
  IN_TRANSIT: 'IN_TRANSIT',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
});

export const MATCH_STATUSES = Object.freeze({
  MATCHED: 'MATCHED',
  UNMATCHED: 'UNMATCHED',
});

export const PICKUP_STATUSES = Object.freeze({
  SCHEDULED: 'SCHEDULED',
  IN_TRANSIT: 'IN_TRANSIT',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
});

export const DONATION_METHOD = 'DROP_OFF';

export const COLLECTION_POINTS = Object.freeze([
  {
    id: 'cp-central-01',
    name: 'Central Community Drop-Off Hub',
    address: '100 Civic Center Plaza',
    latitude: 40.7128,
    longitude: -74.006,
    operatingHours: '08:00 AM - 08:00 PM',
    acceptedCategories: ['BLANKETS', 'JACKETS'],
    isActive: true,
  },
  {
    id: 'cp-north-02',
    name: 'Northside Winter Relief Depot',
    address: '450 Pine Avenue, North District',
    latitude: 40.7831,
    longitude: -73.9712,
    operatingHours: '09:00 AM - 06:00 PM',
    acceptedCategories: ['BLANKETS', 'JACKETS'],
    isActive: true,
  },
  {
    id: 'cp-east-03',
    name: 'Eastside Community Center',
    address: '215 Market Street, Eastside',
    latitude: 40.7282,
    longitude: -73.984,
    operatingHours: '08:30 AM - 07:00 PM',
    acceptedCategories: ['BLANKETS', 'JACKETS'],
    isActive: true,
  },
  {
    id: 'cp-west-04',
    name: 'Harbor Collection Point',
    address: '78 Harbor Way, Harbor Ward',
    latitude: 40.7033,
    longitude: -74.017,
    operatingHours: '10:00 AM - 06:00 PM',
    acceptedCategories: ['BLANKETS', 'JACKETS'],
    isActive: true,
  },
]);

export const DEFAULT_COLLECTION_POINT = Object.freeze({
  id: COLLECTION_POINTS[0].id,
  name: COLLECTION_POINTS[0].name,
  address: COLLECTION_POINTS[0].address,
  latitude: COLLECTION_POINTS[0].latitude,
  longitude: COLLECTION_POINTS[0].longitude,
});

export const INITIAL_SHELTERS = Object.freeze([
  {
    shelterId: 'shelter-01',
    name: 'Hope Haven Winter Shelter',
    address: '410 Pine St, North District',
    latitude: 40.7812,
    longitude: -73.9735,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 2,
  },
  {
    shelterId: 'shelter-02',
    name: 'Northside Youth Refuge',
    address: '85 Birch Ave, Northside',
    latitude: 40.7903,
    longitude: -73.9642,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 3,
  },
  {
    shelterId: 'shelter-03',
    name: 'Sunrise Community Kitchen',
    address: '220 Market St, Eastside',
    latitude: 40.7282,
    longitude: -73.984,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 8,
  },
  {
    shelterId: 'shelter-04',
    name: 'Harbor Care Center',
    address: '19 Harbor Way, Harbor Ward',
    latitude: 40.7033,
    longitude: -74.017,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 15,
  },
  {
    shelterId: 'shelter-05',
    name: 'Mercy Community Clinic',
    address: '502 Oak St, Downtown',
    latitude: 40.7145,
    longitude: -74.0085,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 6,
  },
  {
    shelterId: 'shelter-06',
    name: 'Little Stars Family Home',
    address: '74 Maple Blvd, West End',
    latitude: 40.735,
    longitude: -74.02,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 9,
  },
  {
    shelterId: 'shelter-07',
    name: 'Grace Outreach Shelter',
    address: '310 River Rd, Southside',
    latitude: 40.695,
    longitude: -73.99,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 4,
  },
  {
    shelterId: 'shelter-08',
    name: 'City Relief Warehouse',
    address: '900 Depot Rd, Industrial Park',
    latitude: 40.76,
    longitude: -74.035,
    isActive: true,
    isVerified: true,
    baseCompletedDonations: 12,
  },
  {
    shelterId: 'shelter-09',
    name: 'Pending Verification Lodge',
    address: '12 Elm St, Midtown',
    latitude: 40.752,
    longitude: -73.98,
    isActive: true,
    isVerified: false,
    baseCompletedDonations: 0,
  },
  {
    shelterId: 'shelter-10',
    name: 'Seasonal Closed Annex',
    address: '99 Cedar Ln, Uptown',
    latitude: 40.805,
    longitude: -73.95,
    isActive: false,
    isVerified: true,
    baseCompletedDonations: 0,
  },
]);

export const INITIAL_SHELTER_REQUIREMENTS = Object.freeze([
  {
    requirementId: 'req-blankets-01',
    shelterId: 'shelter-01',
    shelterName: 'Hope Haven Winter Shelter',
    shelterAddress: '410 Pine St, North District',
    category: 'BLANKETS',
    itemSummary: 'Heavy winter and thermal blankets',
    requiredQuantity: 50,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    requirementId: 'req-blankets-02',
    shelterId: 'shelter-04',
    shelterName: 'Harbor Care Center',
    shelterAddress: '19 Harbor Way, Harbor Ward',
    category: 'BLANKETS',
    itemSummary: 'Emergency shelter blankets',
    requiredQuantity: 100,
    fulfilledQuantity: 0,
    priority: 'MEDIUM',
    status: 'OPEN',
  },
  {
    requirementId: 'req-jackets-01',
    shelterId: 'shelter-02',
    shelterName: 'Northside Youth Refuge',
    shelterAddress: '85 Birch Ave, Northside',
    category: 'JACKETS',
    itemSummary: 'Insulated winter jackets',
    requiredQuantity: 30,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    requirementId: 'req-jackets-02',
    shelterId: 'shelter-03',
    shelterName: 'Sunrise Community Kitchen',
    shelterAddress: '220 Market St, Eastside',
    category: 'JACKETS',
    itemSummary: 'All-weather outer jackets',
    requiredQuantity: 60,
    fulfilledQuantity: 0,
    priority: 'MEDIUM',
    status: 'OPEN',
  },
  {
    requirementId: 'req-clothing-01',
    shelterId: 'shelter-01',
    shelterName: 'Hope Haven Winter Shelter',
    shelterAddress: '410 Pine St, North District',
    category: 'CLOTHING',
    itemSummary: 'Winter coats, sweaters, and warm clothing',
    requiredQuantity: 50,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    requirementId: 'req-clothing-02',
    shelterId: 'shelter-02',
    shelterName: 'Northside Youth Refuge',
    shelterAddress: '85 Birch Ave, Northside',
    category: 'CLOTHING',
    itemSummary: 'Youth jackets and warm layers',
    requiredQuantity: 10,
    fulfilledQuantity: 0,
    priority: 'MEDIUM',
    status: 'OPEN',
  },
  {
    requirementId: 'req-food-01',
    shelterId: 'shelter-03',
    shelterName: 'Sunrise Community Kitchen',
    shelterAddress: '220 Market St, Eastside',
    category: 'FOOD',
    itemSummary: 'Non-perishable canned food and dry grains',
    requiredQuantity: 100,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    requirementId: 'req-bedding-01',
    shelterId: 'shelter-04',
    shelterName: 'Harbor Care Center',
    shelterAddress: '19 Harbor Way, Harbor Ward',
    category: 'BEDDING',
    itemSummary: 'Thermal blankets and sleeping bags',
    requiredQuantity: 30,
    fulfilledQuantity: 0,
    priority: 'MEDIUM',
    status: 'OPEN',
  },
  {
    requirementId: 'req-medical-01',
    shelterId: 'shelter-05',
    shelterName: 'Mercy Community Clinic',
    shelterAddress: '502 Oak St, Downtown',
    category: 'MEDICAL',
    itemSummary: 'First-aid kits and over-the-counter medical supplies',
    requiredQuantity: 25,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    requirementId: 'req-baby-01',
    shelterId: 'shelter-06',
    shelterName: 'Little Stars Family Home',
    shelterAddress: '74 Maple Blvd, West End',
    category: 'BABY_SUPPLIES',
    itemSummary: 'Infant formula, diapers, and baby essentials',
    requiredQuantity: 40,
    fulfilledQuantity: 0,
    priority: 'MEDIUM',
    status: 'OPEN',
  },
  {
    requirementId: 'req-hygiene-01',
    shelterId: 'shelter-07',
    shelterName: 'Grace Outreach Shelter',
    shelterAddress: '310 River Rd, Southside',
    category: 'HYGIENE',
    itemSummary: 'Soap, toothpaste, and personal hygiene kits',
    requiredQuantity: 60,
    fulfilledQuantity: 0,
    priority: 'LOW',
    status: 'OPEN',
  },
  {
    requirementId: 'req-other-01',
    shelterId: 'shelter-08',
    shelterName: 'City Relief Warehouse',
    shelterAddress: '900 Depot Rd, Industrial Park',
    category: 'OTHER',
    itemSummary: 'General emergency relief supplies',
    requiredQuantity: 50,
    fulfilledQuantity: 0,
    priority: 'LOW',
    status: 'OPEN',
  },
  {
    requirementId: 'req-blankets-unverified',
    shelterId: 'shelter-09',
    shelterName: 'Pending Verification Lodge',
    shelterAddress: '12 Elm St, Midtown',
    category: 'BLANKETS',
    itemSummary: 'Winter blankets (awaiting verification)',
    requiredQuantity: 25,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    requirementId: 'req-blankets-inactive',
    shelterId: 'shelter-10',
    shelterName: 'Seasonal Closed Annex',
    shelterAddress: '99 Cedar Ln, Uptown',
    category: 'BLANKETS',
    itemSummary: 'Seasonal blankets (inactive)',
    requiredQuantity: 25,
    fulfilledQuantity: 0,
    priority: 'HIGH',
    status: 'OPEN',
  },
]);

export const MOCK_VOLUNTEERS = Object.freeze([
  { volunteerId: 'vol-01', name: 'Marcus Chen', vehicleType: 'Cargo Van' },
  { volunteerId: 'vol-02', name: 'Priya Patel', vehicleType: 'SUV' },
  { volunteerId: 'vol-03', name: "Liam O'Connor", vehicleType: 'Pickup Truck' },
]);

/**
 * Temporary in-memory repositories for donations, collection points, saved addresses,
 * shelter requirements, matching activity, and upcoming collection-point pickups.
 * Designed with an async interface so they can be replaced with Amazon DynamoDB later.
 */
const donationsById = new Map();
const shelterRequirementsById = new Map();
const matchingActivitiesById = new Map();
const pickupsById = new Map();
const savedAddressesById = new Map();
const donorNotificationsById = new Map();
const donorNotificationEventKeys = new Set();

const seedMockShelterRequirements = () => {
  shelterRequirementsById.clear();
  for (const requirement of INITIAL_SHELTER_REQUIREMENTS) {
    shelterRequirementsById.set(requirement.requirementId, { ...requirement });
  }
};

seedMockShelterRequirements();

const cloneDonation = (donation) => {
  if (!donation) return null;
  return {
    ...donation,
    collectionPoint: donation.collectionPoint ? { ...donation.collectionPoint } : null,
    savedAddress: donation.savedAddress ? { ...donation.savedAddress } : null,
  };
};

const cloneRequirement = (requirement) => (requirement ? { ...requirement } : null);

const cloneMatchingActivity = (activity) => (activity ? { ...activity } : null);

const clonePickup = (pickup) => {
  if (!pickup) return null;
  return {
    ...pickup,
    collectionPoint: pickup.collectionPoint ? { ...pickup.collectionPoint } : null,
    destinationShelter: pickup.destinationShelter ? { ...pickup.destinationShelter } : null,
    volunteer: pickup.volunteer ? { ...pickup.volunteer } : null,
  };
};

const cloneSavedAddress = (address) => (address ? { ...address } : null);

const cloneCollectionPoint = (cp) =>
  cp ? { ...cp, acceptedCategories: [...cp.acceptedCategories] } : null;

const donationDynamoDbRepository = createDonationDynamoDbRepository({
  knownCollectionPointIds: COLLECTION_POINTS.map((cp) => cp.id),
  knownShelterIds: INITIAL_SHELTERS.map((s) => s.shelterId),
  defaultCollectionPoint: DEFAULT_COLLECTION_POINT,
});

export const findAllCollectionPoints = async () => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findAllCollectionPoints();
  return COLLECTION_POINTS.filter((cp) => cp.isActive).map(cloneCollectionPoint);
};

export const findCollectionPointById = async (collectionPointId) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findCollectionPointById(collectionPointId);
  if (!collectionPointId) return null;
  const found = COLLECTION_POINTS.find(
    (cp) => cp.id === collectionPointId && cp.isActive
  );
  return cloneCollectionPoint(found);
};

export const createSavedAddress = async ({
  donorId,
  label,
  addressLine,
  city = null,
  postalCode = null,
  latitude,
  longitude,
  isDefault = false,
}) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.createSavedAddress({
      donorId,
      label,
      addressLine,
      city,
      postalCode,
      latitude,
      longitude,
      isDefault,
    });
  }
  const now = new Date().toISOString();

  if (isDefault) {
    for (const [id, existing] of savedAddressesById.entries()) {
      if (existing.donorId === donorId && existing.isDefault) {
        savedAddressesById.set(id, { ...existing, isDefault: false, updatedAt: now });
      }
    }
  }

  const address = {
    addressId: randomUUID(),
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

  savedAddressesById.set(address.addressId, address);
  return cloneSavedAddress(address);
};

export const findSavedAddressesByDonorId = async (donorId) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findSavedAddressesByDonorId(donorId);
  const results = [];

  for (const address of savedAddressesById.values()) {
    if (address.donorId !== donorId) continue;
    results.push(cloneSavedAddress(address));
  }

  return results.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
};

export const findSavedAddressById = async (addressId, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findSavedAddressById(addressId, options);
  if (!addressId) return null;
  return cloneSavedAddress(savedAddressesById.get(addressId));
};

export const updateSavedAddressById = async (addressId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.updateSavedAddressById(addressId, updates, options);
  const existing = savedAddressesById.get(addressId);
  if (!existing) return null;

  const now = new Date().toISOString();

  if (updates.isDefault === true) {
    for (const [id, addr] of savedAddressesById.entries()) {
      if (addr.donorId === existing.donorId && id !== addressId && addr.isDefault) {
        savedAddressesById.set(id, { ...addr, isDefault: false, updatedAt: now });
      }
    }
  }

  const updated = {
    ...existing,
    ...updates,
    addressId: existing.addressId,
    donorId: existing.donorId,
    updatedAt: now,
  };

  savedAddressesById.set(addressId, updated);
  return cloneSavedAddress(updated);
};

export const deleteSavedAddressById = async (addressId, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.deleteSavedAddressById(addressId, options);
  const existing = savedAddressesById.get(addressId);
  if (!existing) return false;
  savedAddressesById.delete(addressId);
  return true;
};

export const createDonation = async ({
  donorId,
  title,
  category,
  quantity,
  unit = 'items',
  description = '',
  collectionPoint = DEFAULT_COLLECTION_POINT,
  savedAddressId = null,
  savedAddress = null,
  preferredDropOffDate = null,
  condition = null,
  pickupLocation = null,
  shelterNeedId = null,
  targetShelterId = null,
  targetShelterName = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.createDonation({
      donorId,
      title,
      category,
      quantity,
      unit,
      description,
      collectionPoint,
      savedAddressId,
      savedAddress,
      preferredDropOffDate,
      condition,
      pickupLocation,
      shelterNeedId,
      targetShelterId,
      targetShelterName,
    });
  }
  const now = new Date().toISOString();

  const donation = {
    donationId: randomUUID(),
    donorId,
    title,
    category,
    quantity,
    unit,
    description,
    donationMethod: DONATION_METHOD,
    status: DONATION_STATUSES.PENDING,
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

  donationsById.set(donation.donationId, donation);
  return cloneDonation(donation);
};

export const findAllDonations = async ({ status, category } = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findAllDonations({ status, category });
  const results = [];

  for (const donation of donationsById.values()) {
    if (status && donation.status !== status) continue;
    if (category && donation.category !== category) continue;
    results.push(cloneDonation(donation));
  }

  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findDonationsByDonorId = async (donorId, { status } = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findDonationsByDonorId(donorId, { status });
  const results = [];

  for (const donation of donationsById.values()) {
    if (donation.donorId !== donorId) continue;
    if (status && donation.status !== status) continue;
    results.push(cloneDonation(donation));
  }

  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findDonationById = async (donationId) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findDonationById(donationId);
  if (!donationId) return null;
  return cloneDonation(donationsById.get(donationId));
};

export const releaseDonationReservation = async (donationId, delta) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.releaseDonationReservation(donationId, delta);
  }
  const existing = donationsById.get(donationId);
  if (!existing || !delta || delta <= 0) return existing ? cloneDonation(existing) : null;
  const updated = {
    ...existing,
    reservedQuantity: Math.max(0, (existing.reservedQuantity ?? 0) - delta),
    availableQuantity: Math.min(existing.quantity ?? 0, (existing.availableQuantity ?? 0) + delta),
    updatedAt: new Date().toISOString(),
  };
  donationsById.set(donationId, updated);
  return cloneDonation(updated);
};

export const updateDonationById = async (donationId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.updateDonationById(donationId, updates, options);
  const existing = donationsById.get(donationId);
  if (!existing) return null;

  const updatedDonation = {
    ...existing,
    ...updates,
    donationId: existing.donationId,
    donorId: existing.donorId,
    donationMethod: DONATION_METHOD,
    updatedAt: new Date().toISOString(),
  };

  donationsById.set(donationId, updatedDonation);
  return cloneDonation(updatedDonation);
};

export const findAllShelters = async () => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findAllShelters();
  return INITIAL_SHELTERS.map((shelter) => ({ ...shelter }));
};

export const findShelterById = async (shelterId) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findShelterById(shelterId);
  if (!shelterId) return null;
  const found = INITIAL_SHELTERS.find((shelter) => shelter.shelterId === shelterId);
  return found ? { ...found } : null;
};

export const findAllShelterRequirements = async ({ shelterId, category } = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findAllShelterRequirements({ shelterId, category });
  const results = [];

  for (const requirement of shelterRequirementsById.values()) {
    if (shelterId && requirement.shelterId !== shelterId) continue;
    if (category && requirement.category !== category) continue;
    results.push(cloneRequirement(requirement));
  }

  return results;
};

export const findCompletedDonationsCountByShelter = async () => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findCompletedDonationsCountByShelter();
  const counts = new Map();

  for (const donation of donationsById.values()) {
    if (donation.status !== DONATION_STATUSES.COMPLETED) continue;
    if (!donation.matchedShelterId) continue;
    counts.set(
      donation.matchedShelterId,
      (counts.get(donation.matchedShelterId) || 0) + 1
    );
  }

  return counts;
};

export const findOpenShelterRequirements = async ({ category } = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findOpenShelterRequirements({ category });
  const results = [];

  for (const requirement of shelterRequirementsById.values()) {
    if (requirement.status !== 'OPEN') continue;
    if (category && requirement.category !== category) continue;
    results.push(cloneRequirement(requirement));
  }

  return results;
};

export const updateShelterRequirementById = async (requirementId, updates) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.updateShelterRequirementById(requirementId, updates);
  const existing = shelterRequirementsById.get(requirementId);
  if (!existing) return null;

  const updated = {
    ...existing,
    ...updates,
    requirementId: existing.requirementId,
  };

  shelterRequirementsById.set(requirementId, updated);
  return cloneRequirement(updated);
};

export const createMatchingActivity = async (activityData) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.createMatchingActivity(activityData);
  const now = new Date().toISOString();
  const activity = {
    activityId: randomUUID(),
    ...activityData,
    createdAt: now,
  };

  matchingActivitiesById.set(activity.activityId, activity);
  return cloneMatchingActivity(activity);
};

export const findAllMatchingActivities = async ({ status, category } = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findAllMatchingActivities({ status, category });
  const results = [];

  for (const activity of matchingActivitiesById.values()) {
    if (status && activity.status !== status) continue;
    if (category && activity.category !== category) continue;
    results.push(cloneMatchingActivity(activity));
  }

  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findMatchingActivitiesByDonorId = async (
  donorId,
  { status, category } = {}
) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.findMatchingActivitiesByDonorId(donorId, { status, category });
  }
  const results = [];

  for (const activity of matchingActivitiesById.values()) {
    if (activity.donorId !== donorId) continue;
    if (status && activity.status !== status) continue;
    if (category && activity.category !== category) continue;
    results.push(cloneMatchingActivity(activity));
  }

  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findMatchingActivityById = async (activityId, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findMatchingActivityById(activityId, options);
  if (!activityId) return null;
  return cloneMatchingActivity(matchingActivitiesById.get(activityId));
};

export const createPickupRecord = async (pickupData) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.createPickupRecord(pickupData);
  const now = new Date().toISOString();
  const pickup = {
    pickupId: randomUUID(),
    ...pickupData,
    createdAt: now,
    updatedAt: now,
  };

  pickupsById.set(pickup.pickupId, pickup);
  return clonePickup(pickup);
};

export const findAllPickups = async ({ status } = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findAllPickups({ status });
  const results = [];

  for (const pickup of pickupsById.values()) {
    if (status && pickup.status !== status) continue;
    results.push(clonePickup(pickup));
  }

  return results.sort(
    (a, b) => new Date(a.scheduledPickupAt) - new Date(b.scheduledPickupAt)
  );
};

export const findPickupsByDonorId = async (
  donorId,
  { status, upcomingOnly = true } = {}
) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.findPickupsByDonorId(donorId, { status, upcomingOnly });
  }
  const results = [];
  const upcomingStatuses = new Set([
    PICKUP_STATUSES.SCHEDULED,
    PICKUP_STATUSES.IN_TRANSIT,
  ]);

  for (const pickup of pickupsById.values()) {
    if (pickup.donorId !== donorId) continue;
    if (status && pickup.status !== status) continue;
    if (!status && upcomingOnly && !upcomingStatuses.has(pickup.status)) continue;
    results.push(clonePickup(pickup));
  }

  return results.sort(
    (a, b) => new Date(a.scheduledPickupAt) - new Date(b.scheduledPickupAt)
  );
};

export const findPickupById = async (pickupId, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.findPickupById(pickupId, options);
  if (!pickupId) return null;
  return clonePickup(pickupsById.get(pickupId));
};

export const updatePickupById = async (pickupId, updates, options = {}) => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.updatePickupById(pickupId, updates, options);
  const existing = pickupsById.get(pickupId);
  if (!existing) return null;

  const updated = {
    ...existing,
    ...updates,
    pickupId: existing.pickupId,
    donorId: existing.donorId,
    updatedAt: new Date().toISOString(),
  };

  pickupsById.set(pickupId, updated);
  return clonePickup(updated);
};

export const createDonorNotification = async ({
  donorId,
  category,
  title,
  message,
  relatedDonationId = null,
  relatedMatchId = null,
  eventKey = null,
}) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.createDonorNotification({
      donorId,
      category,
      title,
      message,
      relatedDonationId,
      relatedMatchId,
      eventKey,
    });
  }
  if (eventKey && donorNotificationEventKeys.has(eventKey)) {
    return null;
  }

  const notification = {
    notificationId: randomUUID(),
    donorId,
    category,
    title,
    message,
    relatedDonationId,
    relatedMatchId,
    eventKey,
    isRead: false,
    readAt: null,
    createdAt: new Date().toISOString(),
  };

  donorNotificationsById.set(notification.notificationId, notification);
  if (eventKey) {
    donorNotificationEventKeys.add(eventKey);
  }
  return { ...notification };
};

export const findNotificationsByDonorId = async (
  donorId,
  { category, unreadOnly = false } = {}
) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.findNotificationsByDonorId(donorId, {
      category,
      unreadOnly,
    });
  }
  const results = [];
  for (const n of donorNotificationsById.values()) {
    if (n.donorId !== donorId) continue;
    if (category && n.category !== category) continue;
    if (unreadOnly && n.isRead) continue;
    results.push({ ...n });
  }
  return results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const findDonorNotificationById = async (notificationId) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.findDonorNotificationById(notificationId);
  }
  if (!notificationId) return null;
  const n = donorNotificationsById.get(notificationId);
  return n ? { ...n } : null;
};

export const markDonorNotificationRead = async (notificationId) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.markDonorNotificationRead(notificationId);
  }
  const existing = donorNotificationsById.get(notificationId);
  if (!existing) return null;
  const updated = {
    ...existing,
    isRead: true,
    readAt: existing.readAt || new Date().toISOString(),
  };
  donorNotificationsById.set(notificationId, updated);
  return { ...updated };
};

export const markAllNotificationsReadForDonor = async (donorId) => {
  if (env.isDynamoDbEnabled) {
    return donationDynamoDbRepository.markAllNotificationsReadForDonor(donorId);
  }
  const now = new Date().toISOString();
  let updatedCount = 0;
  for (const [id, existing] of donorNotificationsById.entries()) {
    if (existing.donorId !== donorId || existing.isRead) continue;
    donorNotificationsById.set(id, { ...existing, isRead: true, readAt: now });
    updatedCount += 1;
  }
  return updatedCount;
};

export const clearDonations = async () => {
  if (env.isDynamoDbEnabled) return donationDynamoDbRepository.clearDonations();
  donationsById.clear();
  matchingActivitiesById.clear();
  pickupsById.clear();
  savedAddressesById.clear();
  donorNotificationsById.clear();
  donorNotificationEventKeys.clear();
  seedMockShelterRequirements();
};
