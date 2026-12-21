import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { clearUsers } from '../src/repositories/user.repository.js';
import {
  clearDonations,
  createDonation,
  updateDonationById,
  DONATION_STATUSES,
} from '../src/repositories/donation.repository.js';

let server;
let baseUrl;

const registerDonor = async (email, fullName = 'Stage9 Donor') => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      email,
      password: 'Password123!',
    }),
  });
  return (await response.json()).data;
};

describe('Stage 9 - Find Shelters, Priority Ranking & Matching Preference', () => {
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
  });

  it('requires auth and lists shelters with filters (activeOnly, verifiedOnly, category, nearby)', async () => {
    const unauth = await fetch(`${baseUrl}/api/donor/shelters`);
    assert.equal(unauth.status, 401);

    const { token } = await registerDonor('donor1@example.com');
    const headers = { Authorization: `Bearer ${token}` };

    const allRes = await fetch(`${baseUrl}/api/donor/shelters`, { headers });
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.equal(allBody.data.total, 10);

    const eligibleRes = await fetch(
      `${baseUrl}/api/donor/shelters?activeOnly=true&verifiedOnly=true`,
      { headers }
    );
    assert.equal(eligibleRes.status, 200);
    const eligibleBody = await eligibleRes.json();
    assert.equal(eligibleBody.data.total, 8);
    assert.ok(eligibleBody.data.shelters.every((s) => s.isActive && s.isVerified));

    const blanketsRes = await fetch(
      `${baseUrl}/api/donor/shelters?activeOnly=true&verifiedOnly=true&category=blankets`,
      { headers }
    );
    assert.equal(blanketsRes.status, 200);
    const blanketsBody = await blanketsRes.json();
    assert.equal(blanketsBody.data.total, 2);

    // Nearby filter sorted by distanceKm ascending
    const nearbyRes = await fetch(
      `${baseUrl}/api/donor/shelters?activeOnly=true&verifiedOnly=true&latitude=40.7033&longitude=-74.017&maxDistanceKm=5`,
      { headers }
    );
    assert.equal(nearbyRes.status, 200);
    const nearbyBody = await nearbyRes.json();
    assert.ok(nearbyBody.data.total >= 1);
    assert.equal(nearbyBody.data.shelters[0].shelterId, 'shelter-04');
    assert.equal(nearbyBody.data.shelters[0].distanceKm, 0);

    // Rejects latitude without longitude
    const badNearby = await fetch(
      `${baseUrl}/api/donor/shelters?latitude=40.7033`,
      { headers }
    );
    assert.equal(badNearby.status, 400);
  });

  it('GET /api/donor/shelters/:shelterId returns details and 404 when missing', async () => {
    const { token } = await registerDonor('donor1@example.com');
    const headers = { Authorization: `Bearer ${token}` };

    const detailRes = await fetch(`${baseUrl}/api/donor/shelters/shelter-01`, {
      headers,
    });
    assert.equal(detailRes.status, 200);
    const shelter = (await detailRes.json()).data.shelter;
    assert.equal(shelter.name, 'Hope Haven Winter Shelter');
    assert.equal(shelter.previousCompletedDonations, 2);
    assert.equal(shelter.priority.priorityLevel, 'HIGH');

    const missingRes = await fetch(`${baseUrl}/api/donor/shelters/unknown-shelter`, {
      headers,
    });
    assert.equal(missingRes.status, 404);
  });

  it('GET /api/donor/shelters/priority ranks fewer completed donations higher and excludes ineligible shelters', async () => {
    const { token } = await registerDonor('donor1@example.com');
    const headers = { Authorization: `Bearer ${token}` };

    const prioRes = await fetch(
      `${baseUrl}/api/donor/shelters/priority?category=BLANKETS`,
      { headers }
    );
    assert.equal(prioRes.status, 200);
    const { priorities } = (await prioRes.json()).data;

    // shelter-09 (unverified) and shelter-10 (inactive) must be excluded
    assert.equal(priorities.length, 2);
    assert.equal(priorities[0].shelterId, 'shelter-01');
    assert.equal(priorities[0].previousCompletedDonations, 2);
    assert.equal(priorities[0].priorityLabel, 'Higher');
    assert.equal(priorities[1].shelterId, 'shelter-04');
    assert.equal(priorities[1].previousCompletedDonations, 15);
    assert.equal(priorities[1].priorityLabel, 'Lower');
  });

  it('counts only COMPLETED donations (not PENDING or CANCELLED) and prefers eligible shelters with fewer completed donations during matching', async () => {
    const donor = await registerDonor('donor1@example.com');
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${donor.token}`,
    };

    // Add PENDING and CANCELLED donations for shelter-01 -> must NOT change its count
    const pendingD = await createDonation({
      donorId: donor.user.userId,
      title: 'Pending Blankets',
      category: 'BLANKETS',
      quantity: 2,
    });
    await updateDonationById(pendingD.donationId, {
      status: DONATION_STATUSES.PENDING,
      matchedShelterId: 'shelter-01',
    });

    const cancelledD = await createDonation({
      donorId: donor.user.userId,
      title: 'Cancelled Blankets',
      category: 'BLANKETS',
      quantity: 2,
    });
    await updateDonationById(cancelledD.donationId, {
      status: DONATION_STATUSES.CANCELLED,
      matchedShelterId: 'shelter-01',
    });

    const beforeRes = await fetch(`${baseUrl}/api/donor/shelters/shelter-01`, {
      headers,
    });
    assert.equal(
      (await beforeRes.json()).data.shelter.previousCompletedDonations,
      2
    );

    // Add a COMPLETED donation -> must increment count to 3
    const completedD = await createDonation({
      donorId: donor.user.userId,
      title: 'Completed Blankets',
      category: 'BLANKETS',
      quantity: 2,
    });
    await updateDonationById(completedD.donationId, {
      status: DONATION_STATUSES.COMPLETED,
      matchedShelterId: 'shelter-01',
    });

    const afterRes = await fetch(`${baseUrl}/api/donor/shelters/shelter-01`, {
      headers,
    });
    assert.equal(
      (await afterRes.json()).data.shelter.previousCompletedDonations,
      3
    );

    // Automatic matching must skip shelter-09 (unverified) & shelter-10 (inactive)
    // and choose shelter-01 (3 completed) over shelter-04 (15 completed)
    const createRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Thermal Blankets',
        category: 'BLANKETS',
        quantity: 10,
        unit: 'blankets',
      }),
    });
    const donationId = (await createRes.json()).data.donation.donationId;

    const dropOffRes = await fetch(
      `${baseUrl}/api/donor/donations/${donationId}/drop-off`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${donor.token}` },
      }
    );
    assert.equal(dropOffRes.status, 200);
    const dropData = (await dropOffRes.json()).data;
    assert.equal(dropData.matched, true);
    assert.equal(dropData.donation.matchedShelterId, 'shelter-01');
  });
});
