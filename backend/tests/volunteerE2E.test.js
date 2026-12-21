import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';
import { clearShelterData } from '../src/repositories/shelter.repository.js';
import { clearVolunteerData } from '../src/repositories/volunteer.repository.js';
import { clearPrivateDocuments } from '../src/utils/documentStorage.js';
import { attachLiveTrackingWebSocket } from '../src/utils/liveTrackingWs.js';

let server;
let wsBridge;
let baseUrl;
let wsUrl;

const login = async (email, password) => {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, body: await res.json() };
};

const openWs = (token) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });

const nextMessage = (ws) =>
  new Promise((resolve) => {
    ws.addEventListener('message', (event) => resolve(JSON.parse(event.data)), {
      once: true,
    });
  });

describe('Volunteer Stage 4 - Full Cross-Module End-to-End Integration', () => {
  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        wsUrl = `ws://127.0.0.1:${port}/ws/tracking`;
        wsBridge = attachLiveTrackingWebSocket(server);
        resolve();
      });
    });
  });

  after(async () => {
    wsBridge.close();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(async () => {
    await clearUsers();
    await clearDonations();
    await clearShelterData();
    await clearVolunteerData();
    await clearPrivateDocuments();
  });

  it('verifies complete lifecycle across Admin, Donor, Shelter, Volunteer, Routing, WebSocket, Notifications & History', async () => {
    const pwHash = await bcrypt.hash('Password123!', 10);

    // Seed Admin + pending Shelter & pending Volunteer
    await createUser({
      fullName: 'Platform Admin',
      email: 'admin@fc.org',
      passwordHash: pwHash,
      role: 'ADMIN',
    });
    const shelterUser = await createUser({
      fullName: 'Hope Haven Shelter',
      email: 'hope@fc.org',
      passwordHash: pwHash,
      role: 'SHELTER',
      approvalStatus: 'PENDING',
    });
    const volUser = await createUser({
      fullName: 'Alex Volunteer',
      email: 'alex@fc.org',
      passwordHash: pwHash,
      role: 'VOLUNTEER',
      approvalStatus: 'PENDING',
    });
    const vol2User = await createUser({
      fullName: 'Sam Volunteer',
      email: 'sam@fc.org',
      passwordHash: pwHash,
      role: 'VOLUNTEER',
      approvalStatus: 'APPROVED',
    });

    // Pending Shelter & Volunteer cannot log in yet (403)
    assert.equal((await login('hope@fc.org', 'Password123!')).status, 403);
    assert.equal((await login('alex@fc.org', 'Password123!')).status, 403);

    // Admin logs in and approves both Shelter & Volunteer
    const adminToken = (await login('admin@fc.org', 'Password123!')).body.data.token;
    const hAdmin = { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` };

    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users/${shelterUser.userId}/approve`, { method: 'PATCH', headers: hAdmin })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users/${volUser.userId}/approve`, { method: 'PATCH', headers: hAdmin })).status,
      200
    );

    // Approved Shelter & Volunteer can now log in
    const shelterToken = (await login('hope@fc.org', 'Password123!')).body.data.token;
    const volToken = (await login('alex@fc.org', 'Password123!')).body.data.token;
    const vol2Token = (await login('sam@fc.org', 'Password123!')).body.data.token;
    const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelterToken}` };
    const hV = { 'Content-Type': 'application/json', Authorization: `Bearer ${volToken}` };
    const hV2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol2Token}` };

    // Donor registers, logs in, and posts 40 blankets
    const donorReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Donor Org',
        email: 'donor@fc.org',
        password: 'Password123!',
      }),
    });
    assert.equal(donorReg.status, 201);
    const donorToken = (await donorReg.json()).data.token;
    const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donorToken}` };

    const donation = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: hD,
          body: JSON.stringify({
            title: 'Thermal Blankets',
            category: 'BLANKETS',
            quantity: 40,
            unit: 'blankets',
            collectionPointId: 'cp-central-01',
          }),
        })
      ).json()
    ).data.donation;

    // Cross-role authorization check
    assert.equal((await fetch(`${baseUrl}/api/admin/dashboard`, { headers: hD })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/admin/dashboard`, { headers: hS })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/admin/dashboard`, { headers: hV })).status, 403);

    // Shelter creates request, discovers donation, and claims 20 blankets
    const req = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: hS,
          body: JSON.stringify({
            itemCategory: 'BLANKETS',
            itemName: 'Thermal Blankets',
            quantityRequired: 20,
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

    const discovered = (
      await (await fetch(`${baseUrl}/api/shelter/donations?category=BLANKETS`, { headers: hS })).json()
    ).data;
    assert.equal(discovered.donations[0].availableQuantity, 40);

    const claimData = (
      await (
        await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
          method: 'POST',
          headers: hS,
          body: JSON.stringify({ requestId: req.requestId, quantity: 20 }),
        })
      ).json()
    ).data;
    const deliveryId = claimData.deliveryTask.deliveryId;
    assert.equal(claimData.availableStockAfterClaim, 20);
    assert.equal(claimData.deliveryTask.volunteerId, null);

    // Volunteer discovers & accepts (concurrent volunteer gets 409)
    const [a1, a2] = await Promise.all([
      fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/accept`, { method: 'POST', headers: hV }),
      fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/accept`, { method: 'POST', headers: hV2 }),
    ]);
    assert.deepEqual([a1.status, a2.status].sort(), [200, 409]);
    const winnerHeaders = a1.status === 200 ? hV : hV2;
    const winnerToken = a1.status === 200 ? volToken : vol2Token;
    assert.ok(winnerToken);

    // Confirm pickup & move to IN_TRANSIT
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/pickup/confirm`, {
          method: 'POST',
          headers: winnerHeaders,
          body: JSON.stringify({ collectedQuantity: 20 }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/status`, {
          method: 'PATCH',
          headers: winnerHeaders,
          body: JSON.stringify({ status: 'IN_TRANSIT' }),
        })
      ).status,
      200
    );

    // Shelter subscribes over WebSocket and receives live location emitted via Volunteer REST API
    const wsShelter = await openWs(shelterToken);
    try {
      const subPromise = nextMessage(wsShelter);
      wsShelter.send(JSON.stringify({ type: 'subscribe', deliveryId }));
      const subAck = await subPromise;
      assert.equal(subAck.type, 'subscribed');

      const locPushPromise = nextMessage(wsShelter);
      const locRes = await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/location`, {
        method: 'POST',
        headers: winnerHeaders,
        body: JSON.stringify({
          latitude: 40.742,
          longitude: -73.988,
          routeProgressPercent: 35,
        }),
      });
      assert.equal(locRes.status, 200);

      const pushed = await locPushPromise;
      assert.equal(pushed.type, 'location_update');
      assert.equal(pushed.deliveryId, deliveryId);
      assert.equal(pushed.location.latitude, 40.742);
      assert.equal(pushed.location.volunteerEmail, undefined);
    } finally {
      wsShelter.close();
    }

    // Complete delivery & Shelter confirms receipt
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/status`, {
          method: 'PATCH',
          headers: winnerHeaders,
          body: JSON.stringify({ status: 'DELIVERED' }),
        })
      ).status,
      200
    );

    const receipt = await fetch(`${baseUrl}/api/shelter/deliveries/${deliveryId}/confirm-receipt`, {
      method: 'POST',
      headers: hS,
      body: JSON.stringify({ deliveredQuantity: 20 }),
    });
    assert.equal(receipt.status, 200);
    assert.equal((await receipt.json()).data.request.status, 'FULFILLED');

    // Verify Volunteer stats, history, notifications & Shelter notifications & Admin audit logs
    const volDash = (
      await (await fetch(`${baseUrl}/api/volunteer/dashboard`, { headers: winnerHeaders })).json()
    ).data;
    assert.equal(volDash.statistics.completedDeliveries, 1);
    assert.equal(volDash.statistics.totalBlanketsDelivered, 20);

    const volHistory = (
      await (await fetch(`${baseUrl}/api/volunteer/deliveries/history`, { headers: winnerHeaders })).json()
    ).data;
    assert.equal(volHistory.total, 1);

    const volNotifs = (
      await (await fetch(`${baseUrl}/api/volunteer/notifications`, { headers: winnerHeaders })).json()
    ).data;
    assert.ok(volNotifs.total >= 2);

    const shelterNotifs = (
      await (await fetch(`${baseUrl}/api/shelter/notifications`, { headers: hS })).json()
    ).data;
    assert.ok(shelterNotifs.total >= 2);

    const adminDash = (
      await (await fetch(`${baseUrl}/api/admin/dashboard`, { headers: hAdmin })).json()
    ).data.stats;
    assert.equal(adminDash.totalDonations, 1);
    assert.equal(adminDash.totalVolunteers, 2);
    assert.equal(adminDash.pendingShelterApprovals, 0);

    const adminAudit = (
      await (await fetch(`${baseUrl}/api/admin/audit-logs`, { headers: hAdmin })).json()
    ).data;
    assert.equal(adminAudit.total, 3);

    // Ensure unused variable lint cleanliness
    assert.ok(vol2User.userId);
  });
});
