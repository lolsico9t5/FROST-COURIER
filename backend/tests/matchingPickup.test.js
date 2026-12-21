import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { clearUsers } from '../src/repositories/user.repository.js';
import {
  clearDonations,
  createDonation,
  updateDonationById,
  updatePickupById,
  findOpenShelterRequirements,
  DONATION_STATUSES,
  PICKUP_STATUSES,
} from '../src/repositories/donation.repository.js';

let server;
let baseUrl;

const registerDonor = async (email, fullName = 'Stage5 Donor') => {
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

const createDonorDonation = async (token, payload) => {
  const response = await fetch(`${baseUrl}/api/donor/donations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return (await response.json()).data.donation;
};

describe('Stage 5 - Automatic Matching Activity & Upcoming Pickups', () => {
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

  it('rejects unauthenticated requests to matching and pickup endpoints', async () => {
    const matchRes = await fetch(`${baseUrl}/api/donor/matching-activity`);
    assert.equal(matchRes.status, 401);

    const pickupRes = await fetch(`${baseUrl}/api/donor/pickups`);
    assert.equal(pickupRes.status, 401);
  });

  it('POST /api/donor/donations/:id/drop-off matches by category & quantity and creates matching activity + upcoming pickup', async () => {
    const donor = await registerDonor('donor1@example.com');
    const donation = await createDonorDonation(donor.token, {
      title: 'Thermal Blankets Batch',
      category: 'BLANKETS',
      quantity: 15,
      unit: 'blankets',
    });

    const dropOffRes = await fetch(
      `${baseUrl}/api/donor/donations/${donation.donationId}/drop-off`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${donor.token}`,
        },
        body: JSON.stringify({
          dropOffNotes: 'Dropped off at front desk bin #2',
        }),
      }
    );

    assert.equal(dropOffRes.status, 200);
    const body = await dropOffRes.json();
    assert.equal(body.success, true);
    assert.equal(body.data.matched, true);
    assert.equal(body.data.donation.status, 'MATCHED');
    assert.equal(body.data.donation.isMatched, true);
    assert.equal(body.data.donation.matchedShelterName, 'Hope Haven Winter Shelter');
    assert.equal(body.data.matchingActivity.status, 'MATCHED');
    assert.equal(body.data.matchingActivity.category, 'BLANKETS');
    assert.equal(body.data.pickup.status, 'SCHEDULED');
    assert.equal(body.data.pickup.transportType, 'COLLECTION_POINT_TO_SHELTER');
    assert.equal(
      body.data.pickup.destinationShelter.shelterName,
      'Hope Haven Winter Shelter'
    );
    assert.ok(body.data.pickup.volunteer.name);

    // Verify shelter requirement fulfilledQuantity increased by 15
    const blanketReqs = await findOpenShelterRequirements({ category: 'BLANKETS' });
    const hopeHaven = blanketReqs.find((r) => r.shelterId === 'shelter-01');
    assert.equal(hopeHaven.fulfilledQuantity, 15);
  });

  it('keeps donation RECEIVED and logs UNMATCHED activity when quantity exceeds available shelter need', async () => {
    const donor = await registerDonor('donor1@example.com');
    const donation = await createDonorDonation(donor.token, {
      title: 'Bulk Winter Blankets',
      category: 'BLANKETS',
      quantity: 500,
      unit: 'blankets',
    });

    const dropOffRes = await fetch(
      `${baseUrl}/api/donor/donations/${donation.donationId}/drop-off`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${donor.token}`,
        },
        body: JSON.stringify({}),
      }
    );

    assert.equal(dropOffRes.status, 200);
    const body = await dropOffRes.json();
    assert.equal(body.data.matched, false);
    assert.equal(body.data.donation.status, 'RECEIVED');
    assert.equal(body.data.donation.isMatched, false);
    assert.equal(body.data.matchingActivity.status, 'UNMATCHED');
    assert.equal(body.data.pickup, null);

    // Confirm no pickup was created
    const pickupsRes = await fetch(`${baseUrl}/api/donor/pickups`, {
      headers: { Authorization: `Bearer ${donor.token}` },
    });
    const pickupsBody = await pickupsRes.json();
    assert.equal(pickupsBody.data.total, 0);
  });

  it('rejects duplicate drop-off on donations not in PENDING status', async () => {
    const donor = await registerDonor('donor1@example.com');
    const donation = await createDonorDonation(donor.token, {
      title: 'Winter Jackets Pack',
      category: 'JACKETS',
      quantity: 5,
    });

    await fetch(`${baseUrl}/api/donor/donations/${donation.donationId}/drop-off`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${donor.token}` },
    });

    const secondRes = await fetch(
      `${baseUrl}/api/donor/donations/${donation.donationId}/drop-off`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${donor.token}` },
      }
    );

    assert.equal(secondRes.status, 400);
  });

  it('POST /api/donor/matching/run processes RECEIVED unmatched donations for the donor', async () => {
    const donor = await registerDonor('donor1@example.com');
    const receivedDonation = await createDonation({
      donorId: donor.user.userId,
      title: 'Thermal Blankets',
      category: 'BEDDING',
      quantity: 10,
      unit: 'blankets',
    });
    await updateDonationById(receivedDonation.donationId, {
      status: DONATION_STATUSES.RECEIVED,
      receivedAt: new Date().toISOString(),
    });

    const runRes = await fetch(`${baseUrl}/api/donor/matching/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${donor.token}` },
    });

    assert.equal(runRes.status, 200);
    const runBody = await runRes.json();
    assert.equal(runBody.data.processedCount, 1);
    assert.equal(runBody.data.matchedCount, 1);
    assert.equal(runBody.data.unmatchedCount, 0);
    assert.equal(runBody.data.results[0].donation.status, 'MATCHED');
  });

  it('enforces donor ownership and query filtering on matching-activity and pickups endpoints', async () => {
    const donor1 = await registerDonor('donor1@example.com', 'Donor One');
    const donor2 = await registerDonor('donor2@example.com', 'Donor Two');

    const d1 = await createDonorDonation(donor1.token, {
      title: 'Winter Jackets',
      category: 'JACKETS',
      quantity: 12,
    });
    const d1DropOff = await fetch(
      `${baseUrl}/api/donor/donations/${d1.donationId}/drop-off`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${donor1.token}` },
      }
    );
    const { matchingActivity, pickup } = (await d1DropOff.json()).data;

    // Donor 2 sees empty lists and receives 403 on Donor 1's records
    const d2Matches = await fetch(`${baseUrl}/api/donor/matching-activity`, {
      headers: { Authorization: `Bearer ${donor2.token}` },
    });
    assert.equal((await d2Matches.json()).data.total, 0);

    const forbiddenMatch = await fetch(
      `${baseUrl}/api/donor/matching-activity/${matchingActivity.activityId}`,
      { headers: { Authorization: `Bearer ${donor2.token}` } }
    );
    assert.equal(forbiddenMatch.status, 403);

    const forbiddenPickup = await fetch(
      `${baseUrl}/api/donor/pickups/${pickup.pickupId}`,
      { headers: { Authorization: `Bearer ${donor2.token}` } }
    );
    assert.equal(forbiddenPickup.status, 403);

    // Donor 1 can view own matching activity & pickup and filter them
    const d1MatchDetail = await fetch(
      `${baseUrl}/api/donor/matching-activity/${matchingActivity.activityId}`,
      { headers: { Authorization: `Bearer ${donor1.token}` } }
    );
    assert.equal(d1MatchDetail.status, 200);

    const d1FilteredMatches = await fetch(
      `${baseUrl}/api/donor/matching-activity?status=matched&category=jackets`,
      { headers: { Authorization: `Bearer ${donor1.token}` } }
    );
    assert.equal(d1FilteredMatches.status, 200);
    assert.equal((await d1FilteredMatches.json()).data.total, 1);

    const invalidFilter = await fetch(
      `${baseUrl}/api/donor/matching-activity?status=INVALID`,
      { headers: { Authorization: `Bearer ${donor1.token}` } }
    );
    assert.equal(invalidFilter.status, 400);

    // Upcoming pickups hides completed pickups by default unless includeAll=true or status=COMPLETED
    await updatePickupById(pickup.pickupId, { status: PICKUP_STATUSES.COMPLETED });

    const upcomingOnly = await fetch(`${baseUrl}/api/donor/pickups`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal((await upcomingOnly.json()).data.total, 0);

    const allPickups = await fetch(`${baseUrl}/api/donor/pickups?includeAll=true`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal((await allPickups.json()).data.total, 1);

    const notFoundPickup = await fetch(`${baseUrl}/api/donor/pickups/missing-id`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(notFoundPickup.status, 404);
  });
});
