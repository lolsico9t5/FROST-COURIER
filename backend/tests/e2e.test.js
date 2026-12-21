import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { clearUsers } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';

let server;
let baseUrl;

describe('Stage 7 - End-to-End Postman Flow Verification', () => {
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

  it('executes complete donor journey across all public, auth, donation, matching, pickup, and dashboard endpoints', async () => {
    // 1. Health check & Public homepage
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);

    const homepageRes = await fetch(`${baseUrl}/api/public/homepage`);
    assert.equal(homepageRes.status, 200);
    assert.equal((await homepageRes.json()).data.roles.length, 4);

    const rolesRes = await fetch(`${baseUrl}/api/public/roles`);
    assert.equal(rolesRes.status, 200);

    // 2. Register & Login Donor
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'E2E Donor',
        email: 'e2e@example.com',
        password: 'Password123!',
        phone: '+15551112222',
        address: '100 Frost Ave',
      }),
    });
    assert.equal(regRes.status, 201);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'e2e@example.com',
        password: 'Password123!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const token = (await loginRes.json()).data.token;
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 3. Verify /api/auth/me & Donor Profile GET + PATCH
    const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders });
    assert.equal(meRes.status, 200);

    const profileRes = await fetch(`${baseUrl}/api/donor/profile`, { headers: authHeaders });
    assert.equal(profileRes.status, 200);

    const updateProfileRes = await fetch(`${baseUrl}/api/donor/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ fullName: 'E2E Donor Updated' }),
    });
    assert.equal(updateProfileRes.status, 200);
    assert.equal((await updateProfileRes.json()).data.profile.fullName, 'E2E Donor Updated');

    // 4. Create, Edit, Drop-off, and Inspect Matching + Pickups
    const create1 = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Thermal Blankets',
        category: 'BLANKETS',
        quantity: 6,
        unit: 'blankets',
      }),
    });
    assert.equal(create1.status, 201);
    const donation1Id = (await create1.json()).data.donation.donationId;

    const edit1 = await fetch(`${baseUrl}/api/donor/donations/${donation1Id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ quantity: 8 }),
    });
    assert.equal(edit1.status, 200);
    assert.equal((await edit1.json()).data.donation.quantity, 8);

    const dropOff1 = await fetch(`${baseUrl}/api/donor/donations/${donation1Id}/drop-off`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dropOff1.status, 200);
    const dropData = (await dropOff1.json()).data;
    assert.equal(dropData.matched, true);

    // Edit must now be blocked because it is MATCHED
    const editAfterMatch = await fetch(`${baseUrl}/api/donor/donations/${donation1Id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ quantity: 9 }),
    });
    assert.equal(editAfterMatch.status, 400);

    // 5. Create second donation & cancel it without a request body
    const create2 = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Insulated Jackets',
        category: 'JACKETS',
        quantity: 10,
      }),
    });
    assert.equal(create2.status, 201);
    const donation2Id = (await create2.json()).data.donation.donationId;

    const cancel2 = await fetch(`${baseUrl}/api/donor/donations/${donation2Id}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(cancel2.status, 200);
    assert.equal((await cancel2.json()).data.donation.status, 'CANCELLED');

    // 6. Verify list, detail, matching-activity, pickups, and dashboard endpoints
    const listRes = await fetch(`${baseUrl}/api/donor/donations`, { headers: authHeaders });
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).data.total, 2);

    const detailRes = await fetch(`${baseUrl}/api/donor/donations/${donation1Id}`, {
      headers: authHeaders,
    });
    assert.equal(detailRes.status, 200);

    const matchListRes = await fetch(`${baseUrl}/api/donor/matching-activity`, {
      headers: authHeaders,
    });
    assert.equal(matchListRes.status, 200);
    assert.equal((await matchListRes.json()).data.total, 1);

    const matchDetailRes = await fetch(
      `${baseUrl}/api/donor/matching-activity/${dropData.matchingActivity.activityId}`,
      { headers: authHeaders }
    );
    assert.equal(matchDetailRes.status, 200);

    const pickupListRes = await fetch(`${baseUrl}/api/donor/pickups`, {
      headers: authHeaders,
    });
    assert.equal(pickupListRes.status, 200);
    assert.equal((await pickupListRes.json()).data.total, 1);

    const pickupDetailRes = await fetch(
      `${baseUrl}/api/donor/pickups/${dropData.pickup.pickupId}`,
      { headers: authHeaders }
    );
    assert.equal(pickupDetailRes.status, 200);

    const runMatchingRes = await fetch(`${baseUrl}/api/donor/matching/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(runMatchingRes.status, 200);
    assert.equal((await runMatchingRes.json()).data.processedCount, 0);

    const dashRes = await fetch(`${baseUrl}/api/donor/dashboard`, { headers: authHeaders });
    assert.equal(dashRes.status, 200);
    const dashData = (await dashRes.json()).data;
    assert.equal(dashData.stats.totalDonations, 2);
    assert.equal(dashData.stats.pendingRequests, 0);
    assert.equal(dashData.stats.activePickups, 1);
    assert.equal(dashData.stats.completedHandovers, 0);
    assert.equal(dashData.recentDonations.length, 2);
    assert.equal(dashData.recentMatchingActivity.length, 1);
    assert.equal(dashData.upcomingPickups.length, 1);
  });

  it('handles malformed JSON and empty POST bodies cleanly with 400 validation errors', async () => {
    const malformedJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(malformedJsonRes.status, 400);
    assert.equal((await malformedJsonRes.json()).message, 'Invalid JSON request body');

    const emptyBodyRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
    });
    assert.equal(emptyBodyRes.status, 400);
    const emptyBodyJson = await emptyBodyRes.json();
    assert.equal(emptyBodyJson.message, 'Validation failed');
    assert.ok(emptyBodyJson.errors.length >= 3);
  });
});
