import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';
import {
  clearShelterData,
  updateShelterRequestRecord,
} from '../src/repositories/shelter.repository.js';
import { generateToken } from '../src/utils/generateToken.js';

let server;
let baseUrl;

const createUserWithToken = async ({
  email,
  fullName,
  role,
  approvalStatus = 'APPROVED',
  accountStatus = 'ACTIVE',
}) => {
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const user = await createUser({
    fullName,
    email,
    passwordHash,
    role,
    approvalStatus,
    accountStatus,
  });
  const token = generateToken({ sub: user.userId, email: user.email, role });
  return { user, token };
};

const sampleRequestPayload = (overrides = {}) => ({
  itemCategory: 'BLANKETS',
  itemName: 'Thermal Winter Blankets',
  quantityRequired: 40,
  unit: 'blankets',
  priority: 'HIGH',
  requiredByDate: '2026-12-30T18:00:00.000Z',
  receivingLocation: {
    name: 'Hope Haven Receiving Desk',
    address: '410 Pine St, North District',
    city: 'New York',
    latitude: 40.7812,
    longitude: -73.9735,
  },
  contactPerson: 'Maya Lin',
  contactNumber: '+15552223333',
  additionalInstructions: 'Deliver at rear loading bay',
  ...overrides,
});

describe('Shelter Module - Stage 1 (Foundation, Requests & Dashboard)', () => {
  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(async () => {
    await clearUsers();
    await clearDonations();
    await clearShelterData();
  });

  it('enforces Shelter authorization: allows APPROVED+ACTIVE, denies PENDING, REJECTED, DEACTIVATED, and other roles', async () => {
    const unauth = await fetch(`${baseUrl}/api/shelter/dashboard`);
    assert.equal(unauth.status, 401);

    const approved = await createUserWithToken({
      email: 'approved@shelter.org',
      fullName: 'Approved Shelter',
      role: 'SHELTER',
      approvalStatus: 'APPROVED',
      accountStatus: 'ACTIVE',
    });
    const pending = await createUserWithToken({
      email: 'pending@shelter.org',
      fullName: 'Pending Shelter',
      role: 'SHELTER',
      approvalStatus: 'PENDING',
    });
    const rejected = await createUserWithToken({
      email: 'rejected@shelter.org',
      fullName: 'Rejected Shelter',
      role: 'SHELTER',
      approvalStatus: 'REJECTED',
    });
    const deactivated = await createUserWithToken({
      email: 'deactivated@shelter.org',
      fullName: 'Deactivated Shelter',
      role: 'SHELTER',
      approvalStatus: 'APPROVED',
      accountStatus: 'DEACTIVATED',
    });
    const donor = await createUserWithToken({
      email: 'donor@example.com',
      fullName: 'Some Donor',
      role: 'DONOR',
    });
    const volunteer = await createUserWithToken({
      email: 'vol@example.com',
      fullName: 'Some Volunteer',
      role: 'VOLUNTEER',
    });

    assert.equal(
      (
        await fetch(`${baseUrl}/api/shelter/dashboard`, {
          headers: { Authorization: `Bearer ${approved.token}` },
        })
      ).status,
      200
    );

    for (const blocked of [pending, rejected, deactivated, donor, volunteer]) {
      const res = await fetch(`${baseUrl}/api/shelter/dashboard`, {
        headers: { Authorization: `Bearer ${blocked.token}` },
      });
      assert.equal(res.status, 403);
    }
  });

  it('creates OPEN and DRAFT requests, validates quantities/coordinates, and prevents duplicate idempotencyKey submissions', async () => {
    const shelter = await createUserWithToken({
      email: 'hope@shelter.org',
      fullName: 'Hope Haven',
      role: 'SHELTER',
    });
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${shelter.token}`,
    };

    // Valid OPEN request with idempotencyKey
    const openRes = await fetch(`${baseUrl}/api/shelter/requests`, {
      method: 'POST',
      headers,
      body: JSON.stringify(sampleRequestPayload({ idempotencyKey: 'req-key-1' })),
    });
    assert.equal(openRes.status, 201);
    const openReq = (await openRes.json()).data.request;
    assert.equal(openReq.status, 'OPEN');
    assert.equal(openReq.remainingQuantity, 40);
    assert.equal(openReq.committedQuantity, 0);
    assert.equal(openReq.receivedQuantity, 0);
    assert.equal(openReq.timeline.length, 1);

    // Duplicate idempotencyKey rejected with 409
    const dupRes = await fetch(`${baseUrl}/api/shelter/requests`, {
      method: 'POST',
      headers,
      body: JSON.stringify(sampleRequestPayload({ idempotencyKey: 'req-key-1' })),
    });
    assert.equal(dupRes.status, 409);

    // Valid DRAFT request -> publish to OPEN
    const draftRes = await fetch(`${baseUrl}/api/shelter/requests`, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        sampleRequestPayload({ itemName: 'Heavy Jackets', itemCategory: 'JACKETS', saveAsDraft: true })
      ),
    });
    assert.equal(draftRes.status, 201);
    const draftReq = (await draftRes.json()).data.request;
    assert.equal(draftReq.status, 'DRAFT');

    const pubRes = await fetch(
      `${baseUrl}/api/shelter/requests/${draftReq.requestId}/publish`,
      { method: 'PATCH', headers }
    );
    assert.equal(pubRes.status, 200);
    assert.equal((await pubRes.json()).data.request.status, 'OPEN');

    // Invalid quantity and unpaired coordinates rejected with 400
    const badQty = await fetch(`${baseUrl}/api/shelter/requests`, {
      method: 'POST',
      headers,
      body: JSON.stringify(sampleRequestPayload({ quantityRequired: 0 })),
    });
    assert.equal(badQty.status, 400);

    const badCoords = await fetch(`${baseUrl}/api/shelter/requests`, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        sampleRequestPayload({
          receivingLocation: { address: '410 Pine St', latitude: 40.78 },
        })
      ),
    });
    assert.equal(badCoords.status, 400);
  });

  it('supports ownership enforcement, editing, cancellation protection for committed stock, close, partial fulfillment, filtering, sorting, and pagination', async () => {
    const shelter1 = await createUserWithToken({
      email: 's1@shelter.org',
      fullName: 'Shelter One',
      role: 'SHELTER',
    });
    const shelter2 = await createUserWithToken({
      email: 's2@shelter.org',
      fullName: 'Shelter Two',
      role: 'SHELTER',
    });
    const h1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter1.token}` };
    const h2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter2.token}` };

    const r1 = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify(sampleRequestPayload({ itemName: 'Fleece Blankets', priority: 'LOW' })),
        })
      ).json()
    ).data.request;

    const r2 = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify(sampleRequestPayload({ itemName: 'Urgent Blankets', priority: 'URGENT' })),
        })
      ).json()
    ).data.request;

    // Cross-shelter access & edit denied with 403
    assert.equal(
      (await fetch(`${baseUrl}/api/shelter/requests/${r1.requestId}`, { headers: h2 })).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/shelter/requests/${r1.requestId}`, {
          method: 'PATCH',
          headers: h2,
          body: JSON.stringify({ quantityRequired: 50 }),
        })
      ).status,
      403
    );

    // Search, sort by priority, and pagination
    const listRes = await fetch(
      `${baseUrl}/api/shelter/requests?search=blankets&sortBy=priority&page=1&limit=1`,
      { headers: h1 }
    );
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()).data;
    assert.equal(listData.requests[0].requestId, r2.requestId);
    assert.equal(listData.pagination.total, 2);
    assert.equal(listData.pagination.totalPages, 2);

    // Edit own request
    const editRes = await fetch(`${baseUrl}/api/shelter/requests/${r1.requestId}`, {
      method: 'PATCH',
      headers: h1,
      body: JSON.stringify({ quantityRequired: 50 }),
    });
    assert.equal(editRes.status, 200);
    assert.equal((await editRes.json()).data.request.remainingQuantity, 50);

    // Partial fulfillment + committed quantity blocks silent cancellation
    await updateShelterRequestRecord(r1.requestId, {
      receivedQuantity: 15,
      committedQuantity: 10,
      status: 'PARTIALLY_FULFILLED',
    });

    const cancelBlocked = await fetch(
      `${baseUrl}/api/shelter/requests/${r1.requestId}/cancel`,
      { method: 'PATCH', headers: h1 }
    );
    assert.equal(cancelBlocked.status, 409);

    const fetched = (
      await (await fetch(`${baseUrl}/api/shelter/requests/${r1.requestId}`, { headers: h1 })).json()
    ).data.request;
    assert.equal(fetched.remainingQuantity, 35);
    assert.equal(fetched.status, 'PARTIALLY_FULFILLED');

    // Close once committedQuantity is 0 -> FULFILLED (because receivedQuantity > 0)
    await updateShelterRequestRecord(r1.requestId, { committedQuantity: 0 });
    const closeRes = await fetch(
      `${baseUrl}/api/shelter/requests/${r1.requestId}/close`,
      { method: 'PATCH', headers: h1, body: JSON.stringify({ reason: 'No longer needed' }) }
    );
    assert.equal(closeRes.status, 200);
    assert.equal((await closeRes.json()).data.request.status, 'FULFILLED');

    // Cancel r2 cleanly (no committed stock)
    const cancelRes = await fetch(
      `${baseUrl}/api/shelter/requests/${r2.requestId}/cancel`,
      { method: 'PATCH', headers: h1, body: JSON.stringify({ reason: 'Covered locally' }) }
    );
    assert.equal(cancelRes.status, 200);
    assert.equal((await cancelRes.json()).data.request.status, 'CANCELLED');
  });

  it('dynamically calculates Shelter Dashboard metrics and excludes passwordHash/documents from profile', async () => {
    const shelter = await createUserWithToken({
      email: 'dash@shelter.org',
      fullName: 'Dashboard Shelter',
      role: 'SHELTER',
    });
    const donor = await createUserWithToken({
      email: 'donor.dash@example.com',
      fullName: 'Dash Donor',
      role: 'DONOR',
    });

    // Donor posts an available donation
    await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${donor.token}` },
      body: JSON.stringify({ title: 'Winter Blankets', category: 'BLANKETS', quantity: 20 }),
    });

    // Shelter creates a request with 12 received
    const req = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter.token}` },
          body: JSON.stringify(sampleRequestPayload({ quantityRequired: 30 })),
        })
      ).json()
    ).data.request;
    await updateShelterRequestRecord(req.requestId, {
      receivedQuantity: 12,
      status: 'PARTIALLY_FULFILLED',
    });

    const dash = (
      await (
        await fetch(`${baseUrl}/api/shelter/dashboard`, {
          headers: { Authorization: `Bearer ${shelter.token}` },
        })
      ).json()
    ).data;

    assert.equal(dash.metrics.totalOpenRequests, 1);
    assert.equal(dash.metrics.availableDonationPosts, 1);
    assert.equal(dash.metrics.totalItemsReceived, 12);
    assert.equal(dash.recentRequests.length, 1);
    assert.equal(dash.recentAvailableDonations.length, 1);

    const profile = (
      await (
        await fetch(`${baseUrl}/api/shelter/profile`, {
          headers: { Authorization: `Bearer ${shelter.token}` },
        })
      ).json()
    ).data.profile;
    assert.equal(profile.passwordHash, undefined);
    assert.equal(profile.verificationDocument, undefined);
  });

  it('Stage 2: discovers donations, supports partial claims by multiple shelters, prevents over-claiming, duplicates, and race conditions, and releases stock on cancel', async () => {
    const donor = await createUserWithToken({
      email: 'big.donor@example.com',
      fullName: 'Big Donor Org',
      role: 'DONOR',
    });
    const shelterA = await createUserWithToken({
      email: 'a@shelter.org',
      fullName: 'Shelter A',
      role: 'SHELTER',
    });
    const shelterB = await createUserWithToken({
      email: 'b@shelter.org',
      fullName: 'Shelter B',
      role: 'SHELTER',
    });

    const donorHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${donor.token}` };
    const hA = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelterA.token}` };
    const hB = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelterB.token}` };

    // Donor posts 50 blankets
    const donation = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: donorHeaders,
          body: JSON.stringify({
            title: 'Thermal Blankets Bundle',
            category: 'BLANKETS',
            quantity: 50,
            unit: 'blankets',
            collectionPointId: 'cp-central-01',
          }),
        })
      ).json()
    ).data.donation;

    // Both shelters create open BLANKETS requests
    const reqA = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify(sampleRequestPayload({ quantityRequired: 40 })),
        })
      ).json()
    ).data.request;

    const reqB = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: hB,
          body: JSON.stringify(sampleRequestPayload({ quantityRequired: 40 })),
        })
      ).json()
    ).data.request;

    // Discover donations with search & distance filter (hides private donor email)
    const discoverRes = await fetch(
      `${baseUrl}/api/shelter/donations?search=big%20donor&category=BLANKETS&latitude=40.7128&longitude=-74.0060&maxDistanceKm=2`,
      { headers: hA }
    );
    assert.equal(discoverRes.status, 200);
    const discoverData = (await discoverRes.json()).data;
    assert.equal(discoverData.total, 1);
    assert.equal(discoverData.donations[0].availableQuantity, 50);
    assert.equal(discoverData.donations[0].donorEmail, undefined);

    // Shelter A claims 20 -> 30 remain, delivery task WAITING_VOLUNTEER (no auto-assign)
    const claimARes = await fetch(
      `${baseUrl}/api/shelter/donations/${donation.donationId}/claim`,
      {
        method: 'POST',
        headers: hA,
        body: JSON.stringify({
          requestId: reqA.requestId,
          quantity: 20,
          idempotencyKey: 'claim-a-1',
        }),
      }
    );
    assert.equal(claimARes.status, 201);
    const claimAData = (await claimARes.json()).data;
    assert.equal(claimAData.availableStockAfterClaim, 30);
    assert.equal(claimAData.claim.status, 'CONFIRMED');
    assert.equal(claimAData.deliveryTask.status, 'WAITING_VOLUNTEER');
    assert.equal(claimAData.deliveryTask.volunteerId, null);
    assert.equal(claimAData.request.committedQuantity, 20);

    // Duplicate idempotencyKey rejected (409)
    const dupClaimRes = await fetch(
      `${baseUrl}/api/shelter/donations/${donation.donationId}/claim`,
      {
        method: 'POST',
        headers: hA,
        body: JSON.stringify({
          requestId: reqA.requestId,
          quantity: 5,
          idempotencyKey: 'claim-a-1',
        }),
      }
    );
    assert.equal(dupClaimRes.status, 409);

    // Shelter B claims 35 when only 30 remain -> 409
    const overClaimRes = await fetch(
      `${baseUrl}/api/shelter/donations/${donation.donationId}/claim`,
      {
        method: 'POST',
        headers: hB,
        body: JSON.stringify({ requestId: reqB.requestId, quantity: 35 }),
      }
    );
    assert.equal(overClaimRes.status, 409);

    // Simultaneous concurrent claims: both try to claim 20 out of remaining 30
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
        method: 'POST',
        headers: hA,
        body: JSON.stringify({ requestId: reqA.requestId, quantity: 20 }),
      }),
      fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
        method: 'POST',
        headers: hB,
        body: JSON.stringify({ requestId: reqB.requestId, quantity: 20 }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    // Shelter B cannot cancel Shelter A's claim (403)
    const forbiddenCancel = await fetch(
      `${baseUrl}/api/shelter/claims/${claimAData.claim.claimId}/cancel`,
      { method: 'PATCH', headers: hB }
    );
    assert.equal(forbiddenCancel.status, 403);

    // Shelter A cancels its initial claim of 20 -> stock released back to 30
    const cancelRes = await fetch(
      `${baseUrl}/api/shelter/claims/${claimAData.claim.claimId}/cancel`,
      { method: 'PATCH', headers: hA, body: JSON.stringify({ reason: 'Adjusted plan' }) }
    );
    assert.equal(cancelRes.status, 200);
    assert.equal((await cancelRes.json()).data.claim.status, 'CANCELLED');

    const detailAfter = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}`, {
          headers: hA,
        })
      ).json()
    ).data.donation;
    assert.equal(detailAfter.availableQuantity, 30);
  });

  it('Stage 3: handles delivery lifecycle, live location, strict 50% remapping cutoff, partial remapping, destination confirmation/rejection, and return workflow', async () => {
    const donor = await createUserWithToken({ email: 'd3@example.com', fullName: 'D3', role: 'DONOR' });
    const sA = await createUserWithToken({ email: 'sa3@shelter.org', fullName: 'Shelter A', role: 'SHELTER' });
    const sB = await createUserWithToken({ email: 'sb3@shelter.org', fullName: 'Shelter B', role: 'SHELTER' });
    const sC = await createUserWithToken({ email: 'sc3@shelter.org', fullName: 'Shelter C', role: 'SHELTER' });
    const vol1 = await createUserWithToken({ email: 'v1@vol.org', fullName: 'Vol One', role: 'VOLUNTEER' });
    const vol2 = await createUserWithToken({ email: 'v2@vol.org', fullName: 'Vol Two', role: 'VOLUNTEER' });
    const admin = await createUserWithToken({ email: 'admin3@fc.org', fullName: 'Admin', role: 'ADMIN' });

    const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donor.token}` };
    const hA = { 'Content-Type': 'application/json', Authorization: `Bearer ${sA.token}` };
    const hB = { 'Content-Type': 'application/json', Authorization: `Bearer ${sB.token}` };
    const hC = { 'Content-Type': 'application/json', Authorization: `Bearer ${sC.token}` };
    const hV1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol1.token}` };
    const hV2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol2.token}` };
    const hAdmin = { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` };

    const donation = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: hD,
          body: JSON.stringify({ title: 'Blankets', category: 'BLANKETS', quantity: 40, unit: 'blankets' }),
        })
      ).json()
    ).data.donation;

    const reqA = (
      await (await fetch(`${baseUrl}/api/shelter/requests`, { method: 'POST', headers: hA, body: JSON.stringify(sampleRequestPayload({ quantityRequired: 25 })) })).json()
    ).data.request;
    const reqB = (
      await (await fetch(`${baseUrl}/api/shelter/requests`, { method: 'POST', headers: hB, body: JSON.stringify(sampleRequestPayload({ quantityRequired: 20 })) })).json()
    ).data.request;
    const reqC = (
      await (await fetch(`${baseUrl}/api/shelter/requests`, { method: 'POST', headers: hC, body: JSON.stringify(sampleRequestPayload({ quantityRequired: 10 })) })).json()
    ).data.request;

    const claimData = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({ requestId: reqA.requestId, quantity: 20 }),
        })
      ).json()
    ).data;
    const deliveryId = claimData.deliveryTask.deliveryId;

    // Volunteer 1 accepts delivery
    const acceptRes = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/accept`, {
      method: 'POST',
      headers: hV1,
    });
    assert.equal(acceptRes.status, 200);
    assert.equal((await acceptRes.json()).data.delivery.status, 'ACCEPTED');

    // Unassigned Volunteer 2 cannot update status or location (403)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/status`, {
          method: 'PATCH',
          headers: hV2,
          body: JSON.stringify({ status: 'TRAVELLING_TO_PICKUP' }),
        })
      ).status,
      403
    );

    // Move to IN_TRANSIT
    for (const nextStatus of ['TRAVELLING_TO_PICKUP', 'PICKUP_CONFIRMED', 'IN_TRANSIT']) {
      const sRes = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/status`, {
        method: 'PATCH',
        headers: hV1,
        body: JSON.stringify({ status: nextStatus }),
      });
      assert.equal(sRes.status, 200);
    }

    // Invalid coordinates rejected (400)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/location`, {
          method: 'POST',
          headers: hV1,
          body: JSON.stringify({ latitude: 95, longitude: -74 }),
        })
      ).status,
      400
    );

    // Valid live location at 30% progress
    const loc30 = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/location`, {
      method: 'POST',
      headers: hV1,
      body: JSON.stringify({ latitude: 40.73, longitude: -73.99, routeProgressPercent: 30 }),
    });
    assert.equal(loc30.status, 200);

    // Shelter CANNOT initiate remapping (403)
    const shelterInitRemap = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/remapping`, {
      method: 'POST',
      headers: hA,
      body: JSON.stringify({
        reason: 'Trying myself',
        allocations: [{ targetShelterId: sB.user.userId, targetRequestId: reqB.requestId, quantity: 20 }],
      }),
    });
    assert.equal(shelterInitRemap.status, 403);

    // Assigned volunteer initiates partial remapping (15 -> B, 5 -> C) at 30% progress
    const remapRes = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/remapping`, {
      method: 'POST',
      headers: hV1,
      body: JSON.stringify({
        reason: 'Emergency shelter need',
        allocations: [
          { targetShelterId: sB.user.userId, targetRequestId: reqB.requestId, quantity: 15 },
          { targetShelterId: sC.user.userId, targetRequestId: reqC.requestId, quantity: 5 },
        ],
      }),
    });
    assert.equal(remapRes.status, 201);
    const remapId = (await remapRes.json()).data.remapRequest.remapId;

    // Both destination shelters explicitly CONFIRM
    const confirmB = await fetch(
      `${baseUrl}/api/shelter/deliveries/${deliveryId}/remapping/${remapId}/respond`,
      { method: 'POST', headers: hB, body: JSON.stringify({ decision: 'CONFIRM' }) }
    );
    assert.equal(confirmB.status, 200);
    assert.equal((await confirmB.json()).data.remapRequest.status, 'PENDING_CONFIRMATION');

    const confirmC = await fetch(
      `${baseUrl}/api/shelter/deliveries/${deliveryId}/remapping/${remapId}/respond`,
      { method: 'POST', headers: hC, body: JSON.stringify({ decision: 'CONFIRM' }) }
    );
    assert.equal(confirmC.status, 200);
    const confirmCData = (await confirmC.json()).data;
    assert.equal(confirmCData.remapRequest.status, 'CONFIRMED');
    assert.equal(confirmCData.remapRequest.originalRouteProgressPercent, 30);

    // At exactly 50% progress -> remapping MUST be rejected with exact message
    await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/location`, {
      method: 'POST',
      headers: hV1,
      body: JSON.stringify({ latitude: 40.75, longitude: -73.98, routeProgressPercent: 50 }),
    });
    const blockedAt50 = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/remapping`, {
      method: 'POST',
      headers: hV1,
      body: JSON.stringify({
        reason: 'Too late',
        allocations: [{ targetShelterId: sB.user.userId, targetRequestId: reqB.requestId, quantity: 5 }],
      }),
    });
    assert.equal(blockedAt50.status, 409);
    assert.equal(
      (await blockedAt50.json()).message,
      'Rerouting is unavailable — halfway point passed.'
    );

    // Complete delivery & confirm receipt on a second delivery
    const claim2 = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({ requestId: reqA.requestId, quantity: 10 }),
        })
      ).json()
    ).data;
    const d2Id = claim2.deliveryTask.deliveryId;
    await fetch(`${baseUrl}/api/shelter/deliveries/${d2Id}/accept`, { method: 'POST', headers: hV1 });
    for (const s of ['TRAVELLING_TO_PICKUP', 'PICKUP_CONFIRMED', 'IN_TRANSIT', 'DELIVERED']) {
      await fetch(`${baseUrl}/api/shelter/deliveries/${d2Id}/status`, {
        method: 'PATCH',
        headers: hV1,
        body: JSON.stringify({ status: s }),
      });
    }
    const receiptRes = await fetch(`${baseUrl}/api/shelter/deliveries/${d2Id}/confirm-receipt`, {
      method: 'POST',
      headers: hA,
      body: JSON.stringify({ deliveredQuantity: 10 }),
    });
    assert.equal(receiptRes.status, 200);
    assert.equal((await receiptRes.json()).data.request.receivedQuantity, 10);

    // Return workflow on a third claim: return does NOT count as delivered & releases stock only after Admin confirmation
    const claim3 = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: hA,
          body: JSON.stringify({ requestId: reqA.requestId, quantity: 10 }),
        })
      ).json()
    ).data;
    const d3Id = claim3.deliveryTask.deliveryId;
    await fetch(`${baseUrl}/api/shelter/deliveries/${d3Id}/accept`, { method: 'POST', headers: hV1 });
    await fetch(`${baseUrl}/api/shelter/deliveries/${d3Id}/status`, {
      method: 'PATCH',
      headers: hV1,
      body: JSON.stringify({ status: 'TRAVELLING_TO_PICKUP' }),
    });
    await fetch(`${baseUrl}/api/shelter/deliveries/${d3Id}/status`, {
      method: 'PATCH',
      headers: hV1,
      body: JSON.stringify({ status: 'PICKUP_CONFIRMED' }),
    });

    const retInit = await fetch(`${baseUrl}/api/shelter/deliveries/${d3Id}/return`, {
      method: 'POST',
      headers: hV1,
      body: JSON.stringify({ reason: 'Shelter unreachable', returnQuantity: 10 }),
    });
    assert.equal(retInit.status, 200);
    assert.equal((await retInit.json()).data.delivery.status, 'RETURN_INITIATED');

    // Before confirmation, stock is still reserved (availableQuantity = 0)
    const beforeConfirm = (
      await (await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}`, { headers: hA })).json()
    ).data.donation;
    assert.equal(beforeConfirm.availableQuantity, 0);

    // Admin confirms return -> stock released back to 10, receivedQuantity stays 10
    const retConfirm = await fetch(`${baseUrl}/api/shelter/deliveries/${d3Id}/return/confirm`, {
      method: 'POST',
      headers: hAdmin,
    });
    assert.equal(retConfirm.status, 200);
    assert.equal((await retConfirm.json()).data.delivery.status, 'RETURNED');

    const afterConfirm = (
      await (await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}`, { headers: hA })).json()
    ).data.donation;
    assert.equal(afterConfirm.availableQuantity, 10);

    const reqAAfter = (
      await (await fetch(`${baseUrl}/api/shelter/requests/${reqA.requestId}`, { headers: hA })).json()
    ).data.request;
    assert.equal(reqAAfter.receivedQuantity, 10);
  });

  it('Stage 4: manages notifications (isolation, mark one, mark all), saved receiving locations (without mutating existing requests), and profile settings', async () => {
    const donor = await createUserWithToken({ email: 'd4@example.com', fullName: 'D4', role: 'DONOR' });
    const shelter1 = await createUserWithToken({ email: 's4a@shelter.org', fullName: 'Shelter 4A', role: 'SHELTER' });
    const shelter2 = await createUserWithToken({ email: 's4b@shelter.org', fullName: 'Shelter 4B', role: 'SHELTER' });
    const vol = await createUserWithToken({ email: 'v4@vol.org', fullName: 'Vol 4', role: 'VOLUNTEER' });

    const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donor.token}` };
    const h1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter1.token}` };
    const h2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter2.token}` };
    const hV = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` };

    // Create donation, request, claim, and volunteer accept -> generates notifications
    const donation = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: hD,
          body: JSON.stringify({ title: 'Winter Blankets', category: 'BLANKETS', quantity: 20 }),
        })
      ).json()
    ).data.donation;

    const req = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify(sampleRequestPayload({ quantityRequired: 20 })),
        })
      ).json()
    ).data.request;

    const claimData = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify({ requestId: req.requestId, quantity: 20 }),
        })
      ).json()
    ).data;

    await fetch(`${baseUrl}/api/shelter/deliveries/${claimData.deliveryTask.deliveryId}/accept`, {
      method: 'POST',
      headers: hV,
    });

    // List notifications for shelter1
    const notifRes = await fetch(`${baseUrl}/api/shelter/notifications`, { headers: h1 });
    assert.equal(notifRes.status, 200);
    const notifData = (await notifRes.json()).data;
    assert.equal(notifData.total, 2);
    assert.equal(notifData.unreadCount, 2);

    // Unrelated shelter2 cannot mark shelter1's notification as read (403)
    const firstId = notifData.notifications[0].notificationId;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/shelter/notifications/${firstId}/read`, {
          method: 'PATCH',
          headers: h2,
        })
      ).status,
      403
    );

    // Mark one read -> unreadCount becomes 1
    assert.equal(
      (
        await fetch(`${baseUrl}/api/shelter/notifications/${firstId}/read`, {
          method: 'PATCH',
          headers: h1,
        })
      ).status,
      200
    );
    const afterOne = (
      await (await fetch(`${baseUrl}/api/shelter/notifications?unreadOnly=true`, { headers: h1 })).json()
    ).data;
    assert.equal(afterOne.unreadCount, 1);

    // Mark all read -> unreadCount becomes 0
    assert.equal(
      (await fetch(`${baseUrl}/api/shelter/notifications/read-all`, { method: 'PATCH', headers: h1 })).status,
      200
    );
    const afterAll = (
      await (await fetch(`${baseUrl}/api/shelter/notifications?unreadOnly=true`, { headers: h1 })).json()
    ).data;
    assert.equal(afterAll.unreadCount, 0);

    // Saved receiving locations: add, update, set default (existing request snapshot unchanged)
    const loc1 = (
      await (
        await fetch(`${baseUrl}/api/shelter/locations`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify({
            label: 'Main Dock',
            address: '100 Main St, North',
            city: 'New York',
            latitude: 40.71,
            longitude: -74.0,
            isDefault: true,
          }),
        })
      ).json()
    ).data.location;

    const loc2 = (
      await (
        await fetch(`${baseUrl}/api/shelter/locations`, {
          method: 'POST',
          headers: h1,
          body: JSON.stringify({
            label: 'Overflow Bay',
            address: '200 Second St, East',
            latitude: 40.73,
            longitude: -73.99,
          }),
        })
      ).json()
    ).data.location;

    await fetch(`${baseUrl}/api/shelter/locations/${loc2.locationId}/default`, {
      method: 'PATCH',
      headers: h1,
    });

    const locs = (await (await fetch(`${baseUrl}/api/shelter/locations`, { headers: h1 })).json()).data.locations;
    assert.equal(locs[0].locationId, loc2.locationId);
    assert.equal(locs[0].isDefault, true);

    // Existing request still keeps its own original destination address
    const unchangedReq = (
      await (await fetch(`${baseUrl}/api/shelter/requests/${req.requestId}`, { headers: h1 })).json()
    ).data.request;
    assert.equal(unchangedReq.receivingLocation.address, '410 Pine St, North District');

    // Profile settings update & protected fields rejection
    const updateProf = await fetch(`${baseUrl}/api/shelter/profile`, {
      method: 'PATCH',
      headers: h1,
      body: JSON.stringify({
        fullName: 'Shelter 4A Updated',
        phone: '+15557778888',
        language: 'es',
        notificationPreferences: { deliveryAlerts: false },
      }),
    });
    assert.equal(updateProf.status, 200);
    const updatedProfile = (await updateProf.json()).data.profile;
    assert.equal(updatedProfile.fullName, 'Shelter 4A Updated');
    assert.equal(updatedProfile.language, 'es');
    assert.equal(updatedProfile.notificationPreferences.deliveryAlerts, false);
    assert.equal(updatedProfile.defaultReceivingLocation.locationId, loc2.locationId);
    assert.equal(updatedProfile.passwordHash, undefined);
    assert.equal(updatedProfile.verificationDocument, undefined);

    const blockedRole = await fetch(`${baseUrl}/api/shelter/profile`, {
      method: 'PATCH',
      headers: h1,
      body: JSON.stringify({ approvalStatus: 'PENDING' }),
    });
    assert.equal(blockedRole.status, 400);
    assert.ok(loc1.locationId);
  });
});
