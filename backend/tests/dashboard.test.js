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

const registerDonor = async (email, fullName = 'Dashboard Donor') => {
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

const fetchDashboard = async (token, query = '') => {
  const response = await fetch(`${baseUrl}/api/donor/dashboard${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: response.status, body: await response.json() };
};

describe('Stage 6 - Donor Dashboard & Dynamic Count Verification', () => {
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

  it('requires authentication and returns zeroed dashboard for a new donor', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/donor/dashboard`);
    assert.equal(unauthRes.status, 401);

    const donor = await registerDonor('fresh@example.com');
    const { status, body } = await fetchDashboard(donor.token);

    assert.equal(status, 200);
    assert.deepEqual(body.data.stats, {
      totalDonations: 0,
      pendingRequests: 0,
      activePickups: 0,
      completedHandovers: 0,
      statusBreakdown: {
        PENDING: 0,
        RECEIVED: 0,
        MATCHED: 0,
        IN_TRANSIT: 0,
        COMPLETED: 0,
        CANCELLED: 0,
      },
    });
    assert.deepEqual(body.data.recentDonations, []);
    assert.deepEqual(body.data.recentMatchingActivity, []);
    assert.deepEqual(body.data.upcomingPickups, []);
  });

  it('updates all dashboard counts dynamically across PENDING -> RECEIVED -> MATCHED -> IN_TRANSIT -> COMPLETED and CANCELLED', async () => {
    const donor = await registerDonor('donor1@example.com');

    // 1. Create first donation -> PENDING
    const d1 = await createDonation(donor.token, {
      title: 'Winter Blankets',
      category: 'BLANKETS',
      quantity: 10,
      unit: 'blankets',
    });

    let dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 1);
    assert.equal(dash.stats.pendingRequests, 1);
    assert.equal(dash.stats.activePickups, 0);
    assert.equal(dash.stats.completedHandovers, 0);
    assert.equal(dash.recentDonations.length, 1);

    // 2. Drop off d1 -> automatically becomes MATCHED and creates SCHEDULED pickup
    const dropOff1 = await fetch(
      `${baseUrl}/api/donor/donations/${d1.donationId}/drop-off`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${donor.token}` },
      }
    );
    const pickup1 = (await dropOff1.json()).data.pickup;

    dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 1);
    assert.equal(dash.stats.pendingRequests, 0);
    assert.equal(dash.stats.activePickups, 1);
    assert.equal(dash.stats.completedHandovers, 0);
    assert.equal(dash.stats.statusBreakdown.MATCHED, 1);
    assert.equal(dash.recentMatchingActivity.length, 1);
    assert.equal(dash.upcomingPickups.length, 1);
    assert.equal(dash.upcomingPickups[0].status, 'SCHEDULED');

    // 3. Volunteer collects d1 -> IN_TRANSIT
    await updateDonationById(d1.donationId, { status: DONATION_STATUSES.IN_TRANSIT });
    await updatePickupById(pickup1.pickupId, { status: PICKUP_STATUSES.IN_TRANSIT });

    dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 1);
    assert.equal(dash.stats.pendingRequests, 0);
    assert.equal(dash.stats.activePickups, 1);
    assert.equal(dash.stats.completedHandovers, 0);
    assert.equal(dash.stats.statusBreakdown.IN_TRANSIT, 1);
    assert.equal(dash.upcomingPickups.length, 1);
    assert.equal(dash.upcomingPickups[0].status, 'IN_TRANSIT');

    // 4. Shelter confirms handover -> COMPLETED (activePickups drops to 0, completedHandovers rises to 1)
    await updateDonationById(d1.donationId, { status: DONATION_STATUSES.COMPLETED });
    await updatePickupById(pickup1.pickupId, { status: PICKUP_STATUSES.COMPLETED });

    dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 1);
    assert.equal(dash.stats.pendingRequests, 0);
    assert.equal(dash.stats.activePickups, 0);
    assert.equal(dash.stats.completedHandovers, 1);
    assert.equal(dash.stats.statusBreakdown.COMPLETED, 1);
    assert.equal(dash.upcomingPickups.length, 0);

    // 5. Create second donation (PENDING), then cancel it -> CANCELLED
    const d2 = await createDonation(donor.token, {
      title: 'Puffer Jackets',
      category: 'JACKETS',
      quantity: 20,
    });

    dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 2);
    assert.equal(dash.stats.pendingRequests, 1);

    await fetch(`${baseUrl}/api/donor/donations/${d2.donationId}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${donor.token}` },
    });

    dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 2);
    assert.equal(dash.stats.pendingRequests, 0);
    assert.equal(dash.stats.activePickups, 0);
    assert.equal(dash.stats.completedHandovers, 1);
    assert.equal(dash.stats.statusBreakdown.CANCELLED, 1);

    // 6. Create third donation exceeding capacity -> stays RECEIVED (not pending, not active pickup)
    const d3 = await createDonation(donor.token, {
      title: 'Large Blanket Pallet',
      category: 'BLANKETS',
      quantity: 500,
    });
    await fetch(`${baseUrl}/api/donor/donations/${d3.donationId}/drop-off`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${donor.token}` },
    });

    dash = (await fetchDashboard(donor.token)).body.data;
    assert.equal(dash.stats.totalDonations, 3);
    assert.equal(dash.stats.pendingRequests, 0);
    assert.equal(dash.stats.activePickups, 0);
    assert.equal(dash.stats.completedHandovers, 1);
    assert.equal(dash.stats.statusBreakdown.RECEIVED, 1);
    assert.equal(dash.recentDonations.length, 3);
    assert.equal(dash.recentMatchingActivity.length, 2);
  });

  it('isolates dashboard data per donor and validates optional limit parameter', async () => {
    const donor1 = await registerDonor('donor1@example.com');
    const donor2 = await registerDonor('donor2@example.com');

    await createDonation(donor1.token, {
      title: 'Donor 1 Donation A',
      category: 'BLANKETS',
      quantity: 4,
    });
    await createDonation(donor1.token, {
      title: 'Donor 1 Donation B',
      category: 'JACKETS',
      quantity: 5,
    });
    await createDonation(donor1.token, {
      title: 'Donor 1 Donation C',
      category: 'BLANKETS',
      quantity: 2,
    });
    await createDonation(donor2.token, {
      title: 'Donor 2 Donation',
      category: 'JACKETS',
      quantity: 10,
    });

    const d2Dash = (await fetchDashboard(donor2.token)).body.data;
    assert.equal(d2Dash.stats.totalDonations, 1);
    assert.equal(d2Dash.recentDonations[0].title, 'Donor 2 Donation');

    const limitedDash = (await fetchDashboard(donor1.token, '?limit=2')).body.data;
    assert.equal(limitedDash.stats.totalDonations, 3);
    assert.equal(limitedDash.recentDonations.length, 2);

    const invalidLimit = await fetchDashboard(donor1.token, '?limit=0');
    assert.equal(invalidLimit.status, 400);
  });
});
