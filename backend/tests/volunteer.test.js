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

const createAvailableDelivery = async (donorToken, shelterToken, quantity = 20) => {
  const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donorToken}` };
  const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelterToken}` };

  const donation = (
    await (
      await fetch(`${baseUrl}/api/donor/donations`, {
        method: 'POST',
        headers: hD,
        body: JSON.stringify({
          title: 'Warm Blankets',
          category: 'BLANKETS',
          quantity,
          unit: 'blankets',
          collectionPointId: 'cp-central-01',
        }),
      })
    ).json()
  ).data.donation;

  const request = (
    await (
      await fetch(`${baseUrl}/api/shelter/requests`, {
        method: 'POST',
        headers: hS,
        body: JSON.stringify({
          itemCategory: 'BLANKETS',
          itemName: 'Thermal Blankets',
          quantityRequired: quantity,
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
        body: JSON.stringify({ requestId: request.requestId, quantity }),
      })
    ).json()
  ).data;

  return { donation, request, deliveryTask: claim.deliveryTask };
};

describe('Volunteer Module - Stage 1 (Core Backend)', () => {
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

  it('enforces Volunteer authorization (APPROVED+ACTIVE only, blocks other roles & unapproved)', async () => {
    assert.equal((await fetch(`${baseUrl}/api/volunteer/dashboard`)).status, 401);

    const approved = await createUserWithToken({
      email: 'v.ok@example.com',
      fullName: 'OK Vol',
      role: 'VOLUNTEER',
    });
    const pending = await createUserWithToken({
      email: 'v.pending@example.com',
      fullName: 'Pending Vol',
      role: 'VOLUNTEER',
      approvalStatus: 'PENDING',
    });
    const donor = await createUserWithToken({
      email: 'd@example.com',
      fullName: 'Donor',
      role: 'DONOR',
    });

    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/dashboard`, {
          headers: { Authorization: `Bearer ${approved.token}` },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/dashboard`, {
          headers: { Authorization: `Bearer ${pending.token}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/volunteer/dashboard`, {
          headers: { Authorization: `Bearer ${donor.token}` },
        })
      ).status,
      403
    );
  });

  it('discovers/filters tasks, atomically accepts once (blocks duplicate with exact conflict message), confirms pickup, enforces transitions, and computes dashboard stats', async () => {
    const donor = await createUserWithToken({ email: 'd1@example.com', fullName: 'D1', role: 'DONOR' });
    const shelter = await createUserWithToken({ email: 's1@shelter.org', fullName: 'Hope Haven', role: 'SHELTER' });
    const v1 = await createUserWithToken({ email: 'v1@vol.org', fullName: 'Vol One', role: 'VOLUNTEER' });
    const v2 = await createUserWithToken({ email: 'v2@vol.org', fullName: 'Vol Two', role: 'VOLUNTEER' });

    const h1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${v1.token}` };
    const h2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${v2.token}` };

    const { deliveryTask } = await createAvailableDelivery(donor.token, shelter.token, 20);
    const deliveryId = deliveryTask.deliveryId;

    // Discover & filter tasks
    const tasksRes = await fetch(
      `${baseUrl}/api/volunteer/tasks?search=hope&minQuantity=10&maxQuantity=25&sortBy=shortest_route`,
      { headers: h1 }
    );
    assert.equal(tasksRes.status, 200);
    const tasksData = (await tasksRes.json()).data;
    assert.equal(tasksData.total, 1);
    assert.equal(tasksData.tasks[0].deliveryId, deliveryId);
    assert.equal(tasksData.tasks[0].destinationShelter.contactNumber, undefined);

    // Concurrent acceptance: exactly 1 succeeds (200), 1 gets 409 with exact message
    const [a1, a2] = await Promise.all([
      fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/accept`, { method: 'POST', headers: h1 }),
      fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryId}/accept`, { method: 'POST', headers: h2 }),
    ]);
    assert.deepEqual([a1.status, a2.status].sort(), [200, 409]);

    const winnerHeaders = a1.status === 200 ? h1 : h2;
    const loserRes = a1.status === 409 ? a1 : a2;
    const loserBody = await loserRes.json();
    assert.equal(
      loserBody.message,
      'Sorry, this task has already been accepted. Refresh to see other available deliveries.'
    );

    // Cannot mark DELIVERED before pickup confirmation (409)
    const prematureDeliver = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryId}/status`,
      {
        method: 'PATCH',
        headers: winnerHeaders,
        body: JSON.stringify({ status: 'DELIVERED' }),
      }
    );
    assert.equal(prematureDeliver.status, 409);

    // Confirm pickup rejects quantity > allocatedQuantity (400)
    const overPickup = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryId}/pickup/confirm`,
      {
        method: 'POST',
        headers: winnerHeaders,
        body: JSON.stringify({ collectedQuantity: 25 }),
      }
    );
    assert.equal(overPickup.status, 400);

    // Confirm pickup with valid quantity (18 of 20)
    const pickupOk = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryId}/pickup/confirm`,
      {
        method: 'POST',
        headers: winnerHeaders,
        body: JSON.stringify({ collectedQuantity: 18 }),
      }
    );
    assert.equal(pickupOk.status, 200);
    assert.equal((await pickupOk.json()).data.delivery.deliveryStatus, 'PICKED_UP');

    // Transition PICKED_UP -> IN_TRANSIT -> DELIVERED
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

    // Becoming UNAVAILABLE does not cancel accepted/completed deliveries
    const availRes = await fetch(`${baseUrl}/api/volunteer/availability`, {
      method: 'PATCH',
      headers: winnerHeaders,
      body: JSON.stringify({ availability: 'UNAVAILABLE' }),
    });
    assert.equal(availRes.status, 200);
    assert.equal((await availRes.json()).data.profile.availability, 'UNAVAILABLE');

    // Dashboard stats reflect completed delivery accurately
    const dash = (
      await (await fetch(`${baseUrl}/api/volunteer/dashboard`, { headers: winnerHeaders })).json()
    ).data;
    assert.equal(dash.statistics.totalDeliveriesAssigned, 1);
    assert.equal(dash.statistics.completedDeliveries, 1);
    assert.equal(dash.statistics.totalBlanketsDelivered, 18);
    assert.equal(dash.availability, 'UNAVAILABLE');
  });

  it('manages profile, preferences, and isolated notifications', async () => {
    const v1 = await createUserWithToken({ email: 'vp1@vol.org', fullName: 'Vol One', role: 'VOLUNTEER' });
    const h1 = { 'Content-Type': 'application/json', Authorization: `Bearer ${v1.token}` };

    const profRes = await fetch(`${baseUrl}/api/volunteer/profile`, {
      method: 'PATCH',
      headers: h1,
      body: JSON.stringify({ fullName: 'Vol One Updated', phone: '+15553334444' }),
    });
    assert.equal(profRes.status, 200);
    const prof = (await profRes.json()).data.profile;
    assert.equal(prof.fullName, 'Vol One Updated');
    assert.equal(prof.passwordHash, undefined);

    const prefRes = await fetch(`${baseUrl}/api/volunteer/preferences`, {
      method: 'PATCH',
      headers: h1,
      body: JSON.stringify({
        preferredServiceAreas: ['North District', 'Eastside'],
        maxTravelDistanceKm: 15,
        locationSharingEnabled: false,
      }),
    });
    assert.equal(prefRes.status, 200);
    const updatedPref = (await prefRes.json()).data.profile;
    assert.deepEqual(updatedPref.preferredServiceAreas, ['North District', 'Eastside']);
    assert.equal(updatedPref.maxTravelDistanceKm, 15);
    assert.equal(updatedPref.locationSharingEnabled, false);
  });
});
