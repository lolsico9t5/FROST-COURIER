import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';
import { clearShelterData } from '../src/repositories/shelter.repository.js';
import { clearVolunteerData } from '../src/repositories/volunteer.repository.js';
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

describe('Volunteer Module - Stage 3 (Live Tracking, Routing & Progress)', () => {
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
    await clearVolunteerData();
  });

  it('validates location updates, blocks stale/future/unauthorized/disabled sharing, and serves tracking/latest/route', async () => {
    const donor = await createUserWithToken({ email: 'd@t3.org', fullName: 'D', role: 'DONOR' });
    const shelter = await createUserWithToken({ email: 's@t3.org', fullName: 'S', role: 'SHELTER' });
    const otherShelter = await createUserWithToken({ email: 's2@t3.org', fullName: 'S2', role: 'SHELTER' });
    const v1 = await createUserWithToken({ email: 'v1@t3.org', fullName: 'V1', role: 'VOLUNTEER' });
    const v2 = await createUserWithToken({ email: 'v2@t3.org', fullName: 'V2', role: 'VOLUNTEER' });

    const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donor.token}` };
    const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter.token}` };
    const hS2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${otherShelter.token}` };
    const hV1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${v1.token}` };
    const hV2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${v2.token}` };

    const donation = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: hD,
          body: JSON.stringify({
            title: 'Blankets',
            category: 'BLANKETS',
            quantity: 15,
            collectionPointId: 'cp-central-01',
          }),
        })
      ).json()
    ).data.donation;

    const req = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: hS,
          body: JSON.stringify({
            itemCategory: 'BLANKETS',
            itemName: 'Blankets',
            quantityRequired: 15,
            unit: 'blankets',
            priority: 'HIGH',
            requiredByDate: '2026-12-30T18:00:00.000Z',
            receivingLocation: {
              address: '410 Pine St, North District',
              latitude: 40.7812,
              longitude: -73.9735,
            },
            contactPerson: 'Maya Lin',
            contactNumber: '+15552223333',
          }),
        })
      ).json()
    ).data.request;

    const claim = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: hS,
          body: JSON.stringify({ requestId: req.requestId, quantity: 15 }),
        })
      ).json()
    ).data;
    const deliveryId = claim.deliveryTask.deliveryId;

    await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/accept`, {
      method: 'POST',
      headers: hV1,
    });

    // Unassigned volunteer cannot update or read tracking (403)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
          method: 'POST',
          headers: hV2,
          body: JSON.stringify({ latitude: 40.74, longitude: -73.99 }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/tracking`, {
          headers: hS2,
        })
      ).status,
      403
    );

    // Invalid coordinates & far-future timestamp rejected (400)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
          method: 'POST',
          headers: hV1,
          body: JSON.stringify({ latitude: 95, longitude: -73.99 }),
        })
      ).status,
      400
    );

    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
          method: 'POST',
          headers: hV1,
          body: JSON.stringify({ latitude: 40.74, longitude: -73.99, timestamp: futureIso }),
        })
      ).status,
      400
    );

    // Valid location update
    const tNow = new Date().toISOString();
    const okLoc = await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
      method: 'POST',
      headers: hV1,
      body: JSON.stringify({
        latitude: 40.74,
        longitude: -73.99,
        timestamp: tNow,
        routeProgressPercent: 40,
      }),
    });
    assert.equal(okLoc.status, 200);
    const okData = (await okLoc.json()).data;
    assert.equal(okData.routeProgressPercent, 40);
    assert.ok(okData.eta);

    // Stale timestamp rejected (409)
    const olderIso = new Date(Date.parse(tNow) - 10_000).toISOString();
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
          method: 'POST',
          headers: hV1,
          body: JSON.stringify({ latitude: 40.74, longitude: -73.99, timestamp: olderIso }),
        })
      ).status,
      409
    );

    // Owning Shelter can view tracking, latest location, and route details
    const tracking = (
      await (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/tracking`, {
          headers: hS,
        })
      ).json()
    ).data;
    assert.equal(tracking.isStale, false);
    assert.equal(tracking.locationHistory.length, 1);
    assert.equal(tracking.routeProgressPercent, 40);

    const latest = (
      await (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location/latest`, {
          headers: hS,
        })
      ).json()
    ).data;
    assert.equal(latest.location.latitude, 40.74);

    const route = (
      await (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/route`, {
          headers: hV1,
        })
      ).json()
    ).data;
    assert.ok(route.originalRoute);
    assert.ok(route.route);

    // Disabled location sharing blocks location updates (403)
    await fetch(`${baseUrl}/api/volunteer/preferences`, {
      method: 'PATCH',
      headers: hV1,
      body: JSON.stringify({ locationSharingEnabled: false }),
    });
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
          method: 'POST',
          headers: hV1,
          body: JSON.stringify({ latitude: 40.75, longitude: -73.98 }),
        })
      ).status,
      403
    );
  });
});
