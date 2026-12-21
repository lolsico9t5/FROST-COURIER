import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamoDbDocumentClient, getTableName, resetDynamoDbClients } from '../src/config/dynamodb.js';
import { env } from '../src/config/env.js';
import { createUserDynamoDbRepository } from '../src/repositories/dynamodb/user.dynamodb.repository.js';
import { createDonationDynamoDbRepository } from '../src/repositories/dynamodb/donation.dynamodb.repository.js';
import { createShelterDynamoDbRepository } from '../src/repositories/dynamodb/shelter.dynamodb.repository.js';
import { createVolunteerDynamoDbRepository } from '../src/repositories/dynamodb/volunteer.dynamodb.repository.js';
import { seedReferenceData } from '../src/repositories/dynamodb/seedReference.js';
import {
  COLLECTION_POINTS,
  DEFAULT_COLLECTION_POINT,
  INITIAL_SHELTERS,
  INITIAL_SHELTER_REQUIREMENTS,
} from '../src/repositories/donation.repository.js';

const SHOULD_RUN = process.env.RUN_DYNAMODB_LOCAL_TESTS === '1';
const LOCAL_ENDPOINT = env.dynamoDbEndpoint || '';
const IS_SAFE_LOCAL =
  LOCAL_ENDPOINT.startsWith('http://127.0.0.1') ||
  LOCAL_ENDPOINT.startsWith('http://localhost');

if (SHOULD_RUN && !IS_SAFE_LOCAL) {
  throw new Error(
    `SAFETY STOP: Refusing to run DynamoDB Local integration tests without a local DYNAMODB_ENDPOINT (got "${LOCAL_ENDPOINT}")`
  );
}

describe(
  'Stage 3F - Real DynamoDB Local Integration Suite (http://127.0.0.1:8000)',
  { skip: !SHOULD_RUN },
  () => {
    const runId = randomUUID().slice(0, 8);
    const createdKeys = []; // { table, PK, SK }
    const track = (table, PK, SK) => createdKeys.push({ table, PK, SK });

    const docClient = getDynamoDbDocumentClient();
    const userRepo = createUserDynamoDbRepository();
    const donationRepo = createDonationDynamoDbRepository({
      knownCollectionPointIds: COLLECTION_POINTS.map((c) => c.id),
      knownShelterIds: INITIAL_SHELTERS.map((s) => s.shelterId),
      defaultCollectionPoint: DEFAULT_COLLECTION_POINT,
    });
    const shelterRepo = createShelterDynamoDbRepository();
    const volunteerRepo = createVolunteerDynamoDbRepository();

    after(async () => {
      // Delete ONLY records created by this test run
      for (const entry of createdKeys.reverse()) {
        await docClient.send(
          new DeleteCommand({
            TableName: entry.table,
            Key: { PK: entry.PK, SK: entry.SK },
          })
        );
      }
      resetDynamoDbClients();
    });

    it('1. Reference seeding is idempotent and readable via direct keys + GSI_CategoryStatus', async () => {
      const first = await seedReferenceData({
        collectionPoints: COLLECTION_POINTS,
        shelters: INITIAL_SHELTERS,
        shelterRequirements: INITIAL_SHELTER_REQUIREMENTS,
      });
      const second = await seedReferenceData({
        collectionPoints: COLLECTION_POINTS,
        shelters: INITIAL_SHELTERS,
        shelterRequirements: INITIAL_SHELTER_REQUIREMENTS,
      });

      assert.equal(second.createdCount, 0);
      assert.equal(second.skippedCount, first.total);

      const cps = await donationRepo.findAllCollectionPoints();
      assert.equal(cps.length, COLLECTION_POINTS.length);
      const shelters = await donationRepo.findAllShelters();
      assert.equal(shelters.length, INITIAL_SHELTERS.length);
      const openBlankets = await donationRepo.findOpenShelterRequirements({
        category: 'BLANKETS',
      });
      assert.ok(openBlankets.length >= 1);
    });

    it('2. Users: transactional create, email uniqueness, GSI queries, approval guard, sign-in & audit logs', async () => {
      const usersTable = getTableName('users');
      const email = `it-${runId}-shelter@example.com`;
      const user = await userRepo.createUser({
        fullName: `IT Shelter ${runId}`,
        email,
        passwordHash: '$2b$10$integrationhash',
        role: 'SHELTER',
      });
      track(usersTable, `USER#${user.userId}`, 'PROFILE');
      track(usersTable, `EMAIL#${email}`, 'UNIQUE');

      await assert.rejects(
        () =>
          userRepo.createUser({
            fullName: 'Duplicate Shelter',
            email,
            passwordHash: '$2b$10$dup',
            role: 'SHELTER',
          }),
        (err) => err.statusCode === 409 && err.code === 'EMAIL_ALREADY_EXISTS'
      );

      assert.equal((await userRepo.findUserByEmail(email)).userId, user.userId);
      assert.equal((await userRepo.findUserById(user.userId)).email, email);

      const byRole = await userRepo.findAllUsers({ role: 'SHELTER', search: runId });
      assert.ok(byRole.some((u) => u.userId === user.userId));

      const approved = await userRepo.updateUserAdminFields(
        user.userId,
        { approvalStatus: 'APPROVED', approvedBy: 'admin-it' },
        { expectedApprovalStatus: 'PENDING' }
      );
      assert.equal(approved.approvalStatus, 'APPROVED');

      await assert.rejects(
        () =>
          userRepo.updateUserAdminFields(
            user.userId,
            { approvalStatus: 'REJECTED' },
            { expectedApprovalStatus: 'PENDING' }
          ),
        (err) => err.statusCode === 409 && err.code === 'INVALID_APPROVAL_STATE'
      );

      const ev = await userRepo.recordSignInEvent({
        email,
        accountType: 'SHELTER',
        loginStatus: 'SUCCESS',
      });
      track(usersTable, 'SIGNIN#EVENTS', `${ev.timestamp}#${ev.eventId}`);
      const recentEvents = await userRepo.findRecentSignInEvents({ limit: 5 });
      assert.ok(recentEvents.some((e) => e.eventId === ev.eventId));

      const audit = await userRepo.createAuditLog({
        adminId: 'admin-it',
        targetUserId: user.userId,
        action: 'APPROVE_USER',
        previousStatus: 'PENDING',
        newStatus: 'APPROVED',
      });
      track(usersTable, `AUDIT#${user.userId}`, `${audit.timestamp}#${audit.auditId}`);
      const logs = await userRepo.findAuditLogs({ targetUserId: user.userId });
      assert.equal(logs.length, 1);

      await assert.rejects(
        () => userRepo.findAuditLogs(),
        (err) => err.code === 'AUDIT_LOG_GLOBAL_QUERY_UNSUPPORTED'
      );
    });

    it('3. Donations, Shelter Requests, Atomic Reserve, Cancel, Acceptance, Partial Split & Custody Guards', async () => {
      const donationsTable = getTableName('donations');
      const requestsTable = getTableName('shelter_requests');
      const claimsTable = getTableName('claims_deliveries');
      const donorId = `it-donor-${runId}`;
      const shelterId = `it-shelter-${runId}`;
      const volunteerId = `it-vol-${runId}`;

      // Saved address default switch
      const a1 = await donationRepo.createSavedAddress({
        donorId,
        label: 'Home',
        addressLine: '1 Local St',
        latitude: 40.71,
        longitude: -74.0,
        isDefault: true,
      });
      track(donationsTable, `DONOR#${donorId}`, `ADDR#${a1.addressId}`);
      const a2 = await donationRepo.createSavedAddress({
        donorId,
        label: 'Work',
        addressLine: '2 Local Ave',
        latitude: 40.72,
        longitude: -74.01,
        isDefault: true,
      });
      track(donationsTable, `DONOR#${donorId}`, `ADDR#${a2.addressId}`);
      const addrs = await donationRepo.findSavedAddressesByDonorId(donorId);
      assert.equal(addrs[0].addressId, a2.addressId);
      assert.equal(addrs[1].isDefault, false);

      // Donation CRUD + versioned quantity edit
      const donation = await donationRepo.createDonation({
        donorId,
        title: `IT Blankets ${runId}`,
        category: 'BLANKETS',
        quantity: 50,
        unit: 'blankets',
      });
      track(donationsTable, `DONATION#${donation.donationId}`, 'META');
      const editedDonation = await donationRepo.updateDonationById(
        donation.donationId,
        { quantity: 60 },
        { expectedVersion: 1 }
      );
      assert.equal(editedDonation.availableQuantity, 60);
      assert.equal(editedDonation.version, 2);

      // Shelter request with idempotency
      const reqIdem = `req-idem-${runId}`;
      const req = await shelterRepo.createShelterRequestRecord({
        shelterId,
        itemCategory: 'BLANKETS',
        itemName: 'Thermal Blankets',
        quantityRequired: 30,
        unit: 'blankets',
        requiredByDate: '2026-12-31',
        receivingLocation: { address: '99 Shelter Rd' },
        contactPerson: 'IT Lead',
        contactNumber: '555-9999',
        idempotencyKey: reqIdem,
      });
      track(requestsTable, `REQ#${req.requestId}`, 'META');
      track(requestsTable, `IDEM#${shelterId}#${reqIdem}`, 'REQ');

      const dupReq = await shelterRepo.createShelterRequestRecord({
        shelterId,
        itemCategory: 'BLANKETS',
        itemName: 'Thermal Blankets',
        quantityRequired: 30,
        unit: 'blankets',
        requiredByDate: '2026-12-31',
        receivingLocation: { address: '99 Shelter Rd' },
        contactPerson: 'IT Lead',
        contactNumber: '555-9999',
        idempotencyKey: reqIdem,
      });
      assert.equal(dupReq.requestId, req.requestId);

      // Atomic reserve 30 of 60
      const claimIdem = `claim-idem-${runId}`;
      const reserved = await shelterRepo.reserveDonationStockAtomically({
        shelterId,
        requestId: req.requestId,
        donationId: donation.donationId,
        quantity: 30,
        unit: 'blankets',
        itemCategory: 'BLANKETS',
        itemName: 'Thermal Blankets',
        idempotencyKey: claimIdem,
      });
      track(claimsTable, `CLAIM#${reserved.claim.claimId}`, 'META');
      track(claimsTable, `DELIVERY#${reserved.deliveryTask.deliveryId}`, 'META');
      track(claimsTable, `IDEM#${shelterId}#${claimIdem}`, 'CLAIM');

      assert.equal(reserved.availableStockAfterClaim, 30);
      assert.equal(await shelterRepo.getReservedQuantityByDonationId(donation.donationId), 30);

      // Duplicate claim idempotency
      const dupClaim = await shelterRepo.reserveDonationStockAtomically({
        shelterId,
        requestId: req.requestId,
        donationId: donation.donationId,
        quantity: 30,
        unit: 'blankets',
        itemCategory: 'BLANKETS',
        itemName: 'Thermal Blankets',
        idempotencyKey: claimIdem,
      });
      assert.equal(dupClaim.errorCode, 'DUPLICATE_CLAIM');
      assert.equal(dupClaim.claim.claimId, reserved.claim.claimId);

      // Volunteer acceptance race guard
      const accepted = await shelterRepo.acceptDeliveryTaskAtomically({
        deliveryId: reserved.deliveryTask.deliveryId,
        volunteerId,
        volunteerName: 'IT Volunteer',
        route: { distanceKm: 4.2 },
        nextStatus: 'VOLUNTEER_ASSIGNED',
        note: 'Accepted in local DynamoDB',
      });
      assert.equal(accepted.deliveryTask.volunteerId, volunteerId);

      const doubleAccept = await shelterRepo.acceptDeliveryTaskAtomically({
        deliveryId: reserved.deliveryTask.deliveryId,
        volunteerId: `other-${runId}`,
        volunteerName: 'Other',
        route: { distanceKm: 5 },
        nextStatus: 'VOLUNTEER_ASSIGNED',
        note: 'Should fail',
      });
      assert.equal(doubleAccept.errorCode, 'ALREADY_ACCEPTED');

      // Cannot cancel after acceptance
      const blockedCancel = await shelterRepo.cancelClaimAtomically({
        claimId: reserved.claim.claimId,
        actorId: shelterId,
      });
      assert.equal(blockedCancel.errorCode, 'DELIVERY_ALREADY_STARTED');

      // Move to IN_TRANSIT, then split 30 -> 20 delivered + 10 HELD_BY_VOLUNTEER
      await shelterRepo.updateDeliveryTaskRecord(reserved.deliveryTask.deliveryId, {
        status: 'IN_TRANSIT',
        physicalCustodyStatus: 'HELD_BY_VOLUNTEER',
      });

      const splitIdem = `split-idem-${runId}`;
      const split = await shelterRepo.splitPartialDeliveryAtomically({
        claimId: reserved.claim.claimId,
        deliveryId: reserved.deliveryTask.deliveryId,
        originalQuantity: 30,
        deliveredQuantity: 20,
        hasPickedUp: true,
        actorId: volunteerId,
        idempotencyKey: splitIdem,
      });
      track(claimsTable, `CLAIM#${split.childClaim.claimId}`, 'META');
      track(claimsTable, `DELIVERY#${split.childDelivery.deliveryId}`, 'META');
      track(claimsTable, `IDEM#${volunteerId}#${splitIdem}`, 'PARTIAL');

      assert.equal(split.parentClaim.quantity, 20);
      assert.equal(split.parentClaim.status, 'COMPLETED');
      assert.equal(split.childDelivery.status, 'REROUTE_PENDING');
      assert.equal(split.childDelivery.physicalCustodyStatus, 'HELD_BY_VOLUNTEER');
      assert.equal(split.childDelivery.volunteerId, volunteerId);

      // Conservation check: 30 avail + 10 reserved + 20 delivered === 60
      const donAfter = await donationRepo.findDonationById(donation.donationId);
      assert.equal(donAfter.availableQuantity, 30);
      assert.equal(donAfter.reservedQuantity, 10);
      assert.equal(donAfter.deliveredQuantity, 20);

      // Custody guard blocks removing volunteerId while HELD_BY_VOLUNTEER
      await assert.rejects(
        () =>
          shelterRepo.updateDeliveryTaskRecord(split.childDelivery.deliveryId, {
            volunteerId: null,
          }),
        (err) => err.statusCode === 409 && err.code === 'CANNOT_UNASSIGN_WHILE_IN_CUSTODY'
      );

      // Also verify volunteer settings, events & notifications on real DynamoDB Local
      const settingsTable = getTableName('volunteer_settings');
      const notifsTable = getTableName('notifications');
      await volunteerRepo.upsertVolunteerSettings(volunteerId, {
        availability: 'AVAILABLE',
        preferredServiceAreas: ['Northside'],
      });
      track(settingsTable, `VOLUNTEER#${volunteerId}`, 'SETTINGS');

      const ev = await volunteerRepo.createVolunteerEvent({
        volunteerId,
        deliveryId: split.childDelivery.deliveryId,
        eventType: 'PARTIAL_SPLIT',
        message: 'Retained 10 blankets',
      });
      track(notifsTable, `VOLUNTEER#${volunteerId}`, `EVENT#${ev.timestamp}#${ev.eventId}`);

      const notif = await volunteerRepo.createVolunteerNotification({
        volunteerId,
        category: 'DELIVERY_UPDATE',
        message: 'Test local notif',
      });
      track(notifsTable, `VOLUNTEER#${volunteerId}`, `NOTIF#${notif.createdAt}#${notif.notificationId}`);

      const marked = await volunteerRepo.markVolunteerNotificationReadById(notif.notificationId);
      assert.equal(marked.isRead, true);
    });
  }
);
