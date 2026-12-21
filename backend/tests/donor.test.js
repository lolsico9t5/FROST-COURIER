import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import {
  clearDonations,
  updateDonationById,
  DONATION_STATUSES,
} from '../src/repositories/donation.repository.js';
import { generateToken } from '../src/utils/generateToken.js';

let server;
let baseUrl;

const registerDonorAndGetToken = async (email, fullName = 'Test Donor') => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      email,
      password: 'Password123!',
      phone: '+15550001111',
      address: '100 Main St',
    }),
  });
  const body = await response.json();
  return body.data;
};

describe('Stage 4 - Donor Donation APIs & Donor Profile', () => {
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

  it('rejects unauthenticated and non-donor requests to donor routes', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/donor/donations`);
    assert.equal(unauthRes.status, 401);

    const passwordHash = await bcrypt.hash('Password123!', 10);
    const volunteer = await createUser({
      fullName: 'Val Volunteer',
      email: 'volunteer@example.com',
      passwordHash,
      role: 'VOLUNTEER',
    });
    const volunteerToken = generateToken({
      sub: volunteer.userId,
      email: volunteer.email,
      role: volunteer.role,
    });

    const forbiddenRes = await fetch(`${baseUrl}/api/donor/profile`, {
      headers: { Authorization: `Bearer ${volunteerToken}` },
    });
    assert.equal(forbiddenRes.status, 403);
  });

  it('POST /api/donor/donations creates a PENDING DROP_OFF donation and rejects home pickup', async () => {
    const { token, user } = await registerDonorAndGetToken('donor1@example.com');

    const createRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: 'Winter Jackets',
        category: 'jackets',
        quantity: 12,
        unit: 'jackets',
        description: 'Clean gently used adult winter jackets',
      }),
    });

    assert.equal(createRes.status, 201);
    const createBody = await createRes.json();
    const donation = createBody.data.donation;
    assert.equal(donation.donorId, user.userId);
    assert.equal(donation.status, 'PENDING');
    assert.equal(donation.donationMethod, 'DROP_OFF');
    assert.equal(donation.isMatched, false);
    assert.equal(donation.category, 'JACKETS');
    assert.ok(donation.collectionPoint.name);

    const pickupRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: 'Thermal Blankets',
        category: 'BLANKETS',
        quantity: 20,
        donationMethod: 'PICKUP',
      }),
    });

    assert.equal(pickupRes.status, 400);
  });

  it('GET /api/donor/donations lists only donor-owned donations and supports status filtering', async () => {
    const donor1 = await registerDonorAndGetToken('donor1@example.com');
    const donor2 = await registerDonorAndGetToken('donor2@example.com');

    const d1Create = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor1.token}`,
      },
      body: JSON.stringify({
        title: 'Blankets Pack',
        category: 'BLANKETS',
        quantity: 5,
      }),
    });
    const d1Id = (await d1Create.json()).data.donation.donationId;

    await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor2.token}`,
      },
      body: JSON.stringify({
        title: 'Winter Jackets',
        category: 'JACKETS',
        quantity: 10,
      }),
    });

    const listRes = await fetch(`${baseUrl}/api/donor/donations`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.total, 1);
    assert.equal(listBody.data.donations[0].donationId, d1Id);

    const completedRes = await fetch(`${baseUrl}/api/donor/donations?status=COMPLETED`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(completedRes.status, 200);
    assert.equal((await completedRes.json()).data.total, 0);
  });

  it('GET /api/donor/donations/:id enforces ownership and handles missing IDs', async () => {
    const donor1 = await registerDonorAndGetToken('donor1@example.com');
    const donor2 = await registerDonorAndGetToken('donor2@example.com');

    const createRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor1.token}`,
      },
      body: JSON.stringify({
        title: 'Fleece Blankets',
        category: 'BLANKETS',
        quantity: 4,
      }),
    });
    const donationId = (await createRes.json()).data.donation.donationId;

    const ownerRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(ownerRes.status, 200);

    const otherRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}`, {
      headers: { Authorization: `Bearer ${donor2.token}` },
    });
    assert.equal(otherRes.status, 403);

    const notFoundRes = await fetch(`${baseUrl}/api/donor/donations/non-existent-id`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(notFoundRes.status, 404);
  });

  it('PATCH /api/donor/donations/:id edits only PENDING and unmatched donations', async () => {
    const donor = await registerDonorAndGetToken('donor1@example.com');

    const createRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({
        title: 'Insulated Jackets',
        category: 'JACKETS',
        quantity: 6,
      }),
    });
    const donationId = (await createRes.json()).data.donation.donationId;

    // Editable while PENDING & unmatched
    const editRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({
        quantity: 10,
        description: 'Sealed infant formula tins',
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()).data.donation;
    assert.equal(edited.quantity, 10);
    assert.equal(edited.description, 'Sealed infant formula tins');

    // Blocked if matched even while PENDING
    await updateDonationById(donationId, { isMatched: true });
    const matchedEditRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({ quantity: 12 }),
    });
    assert.equal(matchedEditRes.status, 400);

    // Blocked if status moved past PENDING (e.g., RECEIVED)
    await updateDonationById(donationId, {
      isMatched: false,
      status: DONATION_STATUSES.RECEIVED,
    });
    const receivedEditRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({ quantity: 15 }),
    });
    assert.equal(receivedEditRes.status, 400);
  });

  it('PATCH /api/donor/donations/:id/cancel cancels PENDING donations and rejects ineligible statuses', async () => {
    const donor = await registerDonorAndGetToken('donor1@example.com');

    const createRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({
        title: 'Thermal Blankets',
        category: 'BLANKETS',
        quantity: 8,
        unit: 'blankets',
      }),
    });
    const donationId = (await createRes.json()).data.donation.donationId;

    const cancelRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}/cancel`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({ reason: 'Unable to drop off this week' }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelled = (await cancelRes.json()).data.donation;
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.cancellationReason, 'Unable to drop off this week');

    // Cannot cancel twice
    const doubleCancelRes = await fetch(`${baseUrl}/api/donor/donations/${donationId}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${donor.token}` },
    });
    assert.equal(doubleCancelRes.status, 400);

    // Cannot cancel a donation in IN_TRANSIT status
    const createRes2 = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({
        title: 'Sleeping Blankets',
        category: 'BLANKETS',
        quantity: 3,
      }),
    });
    const donationId2 = (await createRes2.json()).data.donation.donationId;
    await updateDonationById(donationId2, { status: DONATION_STATUSES.IN_TRANSIT });

    const inTransitCancelRes = await fetch(`${baseUrl}/api/donor/donations/${donationId2}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${donor.token}` },
    });
    assert.equal(inTransitCancelRes.status, 400);
  });

  it('GET & PATCH /api/donor/profile view and update donor profile without exposing passwordHash', async () => {
    const donor = await registerDonorAndGetToken('donor1@example.com', 'Original Name');

    const getRes = await fetch(`${baseUrl}/api/donor/profile`, {
      headers: { Authorization: `Bearer ${donor.token}` },
    });
    assert.equal(getRes.status, 200);
    const profileBody = await getRes.json();
    assert.equal(profileBody.data.profile.fullName, 'Original Name');
    assert.equal(profileBody.data.profile.passwordHash, undefined);

    const patchRes = await fetch(`${baseUrl}/api/donor/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor.token}`,
      },
      body: JSON.stringify({
        fullName: 'Updated Donor Name',
        phone: '+15559998888',
        address: '250 Oak Avenue',
      }),
    });
    assert.equal(patchRes.status, 200);
    const updatedBody = await patchRes.json();
    assert.equal(updatedBody.data.profile.fullName, 'Updated Donor Name');
    assert.equal(updatedBody.data.profile.phone, '+15559998888');
    assert.equal(updatedBody.data.profile.address, '250 Oak Avenue');
    assert.equal(updatedBody.data.profile.role, 'DONOR');
    assert.equal(updatedBody.data.profile.passwordHash, undefined);
  });
});
