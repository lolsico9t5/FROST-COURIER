import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { clearUsers } from '../src/repositories/user.repository.js';
import {
  clearDonations,
  updateDonationById,
  updatePickupById,
  DONATION_STATUSES,
  PICKUP_STATUSES,
} from '../src/repositories/donation.repository.js';

let server;
let baseUrl;

const registerDonor = async (email, fullName = 'Stage11 Donor') => {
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

const createDonation = async (token, payload) => {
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

describe('Stage 11 - Matches and Pickups', () => {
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

  it('requires authentication for matches and summary endpoints', async () => {
    assert.equal((await fetch(`${baseUrl}/api/donor/matches`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/donor/matches/summary`)).status, 401);
  });

  it('returns formatted matches, dynamic summary, and synchronized pickup deliveryStatus', async () => {
    const donor1 = await registerDonor('donor1@example.com');
    const donor2 = await registerDonor('donor2@example.com');
    const h1 = { Authorization: `Bearer ${donor1.token}` };
    const h2 = { Authorization: `Bearer ${donor2.token}` };

    // 1. Create & drop off a BLANKETS donation -> MATCHED + SCHEDULED pickup
    const d1 = await createDonation(donor1.token, {
      title: 'Thermal Blankets',
      category: 'BLANKETS',
      quantity: 10,
      unit: 'blankets',
    });
    const drop1 = await fetch(`${baseUrl}/api/donor/donations/${d1.donationId}/drop-off`, {
      method: 'POST',
      headers: h1,
    });
    const pickup1 = (await drop1.json()).data.pickup;

    // 2. Create a PENDING donation (pending match)
    const d2 = await createDonation(donor1.token, {
      title: 'Winter Jackets',
      category: 'JACKETS',
      quantity: 5,
      unit: 'jackets',
    });

    // 3. Verify GET /api/donor/matches contains required fields & isolates donor2
    const matchesRes = await fetch(`${baseUrl}/api/donor/matches`, { headers: h1 });
    assert.equal(matchesRes.status, 200);
    const matchesBody = await matchesRes.json();
    assert.equal(matchesBody.data.total, 1);

    const match = matchesBody.data.matches[0];
    assert.ok(match.matchId);
    assert.equal(match.donationId, d1.donationId);
    assert.equal(match.category, 'BLANKETS');
    assert.equal(match.quantityMatched, 10);
    assert.equal(match.shelterName, 'Hope Haven Winter Shelter');
    assert.ok(match.shelterAddress);
    assert.equal(match.matchStatus, 'MATCHED');
    assert.ok(match.matchDate);
    assert.equal(match.deliveryStatus, 'MATCHED');

    const d2Matches = await fetch(`${baseUrl}/api/donor/matches`, { headers: h2 });
    assert.equal((await d2Matches.json()).data.total, 0);

    // 4. Verify initial summary
    let summary = (
      await (await fetch(`${baseUrl}/api/donor/matches/summary`, { headers: h1 })).json()
    ).data.summary;
    assert.equal(summary.totalMatchedDonations, 1);
    assert.equal(summary.completedMatches, 0);
    assert.equal(summary.pendingMatches, 1);
    assert.equal(summary.inTransitDeliveries, 0);
    assert.equal(summary.scheduledPickups, 1);
    assert.equal(summary.deliveryStatus.MATCHED, 1);
    assert.equal(summary.deliveryStatus.PENDING, 1);

    // 5. Pickup detail includes synchronized deliveryStatus
    let pickupDetail = (
      await (await fetch(`${baseUrl}/api/donor/pickups/${pickup1.pickupId}`, { headers: h1 })).json()
    ).data.pickup;
    assert.equal(pickupDetail.status, 'SCHEDULED');
    assert.equal(pickupDetail.deliveryStatus, 'MATCHED');

    // 6. Move d1 to IN_TRANSIT -> summary and pickup detail reflect IN_TRANSIT
    await updateDonationById(d1.donationId, { status: DONATION_STATUSES.IN_TRANSIT });
    summary = (
      await (await fetch(`${baseUrl}/api/donor/matches/summary`, { headers: h1 })).json()
    ).data.summary;
    assert.equal(summary.inTransitDeliveries, 1);
    assert.equal(summary.scheduledPickups, 0);

    pickupDetail = (
      await (await fetch(`${baseUrl}/api/donor/pickups/${pickup1.pickupId}`, { headers: h1 })).json()
    ).data.pickup;
    assert.equal(pickupDetail.status, 'IN_TRANSIT');
    assert.equal(pickupDetail.deliveryStatus, 'IN_TRANSIT');

    // 7. Move d1 to COMPLETED -> completedMatches becomes 1
    await updateDonationById(d1.donationId, { status: DONATION_STATUSES.COMPLETED });
    await updatePickupById(pickup1.pickupId, { status: PICKUP_STATUSES.COMPLETED });

    summary = (
      await (await fetch(`${baseUrl}/api/donor/matches/summary`, { headers: h1 })).json()
    ).data.summary;
    assert.equal(summary.totalMatchedDonations, 1);
    assert.equal(summary.completedMatches, 1);
    assert.equal(summary.inTransitDeliveries, 0);
    assert.equal(summary.deliveryStatus.COMPLETED, 1);

    // 8. Donors cannot directly modify pickup or shelter handover status
    const forbiddenUpdate = await fetch(`${baseUrl}/api/donor/pickups/${pickup1.pickupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${donor1.token}` },
      body: JSON.stringify({ status: 'COMPLETED' }),
    });
    assert.equal(forbiddenUpdate.status, 404);
  });
});
