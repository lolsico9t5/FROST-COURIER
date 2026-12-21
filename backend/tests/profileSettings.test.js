import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';
import { generateToken } from '../src/utils/generateToken.js';

let server;
let baseUrl;

const registerDonor = async (email, fullName = 'Stage10 Donor') => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      email,
      password: 'Password123!',
      phone: '+15551002000',
    }),
  });
  return (await response.json()).data;
};

describe('Stage 10 - Donor Profile Settings', () => {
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

  it('rejects unauthenticated and non-donor requests to profile endpoints', async () => {
    const unauth = await fetch(`${baseUrl}/api/donor/profile`);
    assert.equal(unauth.status, 401);

    const passwordHash = await bcrypt.hash('Password123!', 10);
    const admin = await createUser({
      fullName: 'Admin User',
      email: 'admin@example.com',
      passwordHash,
      role: 'ADMIN',
    });
    const adminToken = generateToken({
      sub: admin.userId,
      email: admin.email,
      role: admin.role,
    });

    const forbidden = await fetch(`${baseUrl}/api/donor/profile`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(forbidden.status, 403);
  });

  it('returns complete profile including accountStatus, createdAt, and integrated savedAddresses without passwordHash', async () => {
    const donor = await registerDonor('donor1@example.com', 'Jane Settings');
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${donor.token}`,
    };

    // Add a saved default address
    const addrRes = await fetch(`${baseUrl}/api/donor/addresses`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        label: 'Home',
        addressLine: '42 Maple Lane',
        latitude: 40.7128,
        longitude: -74.006,
        isDefault: true,
      }),
    });
    assert.equal(addrRes.status, 201);
    const createdAddr = (await addrRes.json()).data.address;

    const getRes = await fetch(`${baseUrl}/api/donor/profile`, { headers });
    assert.equal(getRes.status, 200);
    const profile = (await getRes.json()).data.profile;

    assert.equal(profile.fullName, 'Jane Settings');
    assert.equal(profile.email, 'donor1@example.com');
    assert.equal(profile.phone, '+15551002000');
    assert.equal(profile.accountStatus, 'ACTIVE');
    assert.equal(profile.role, 'DONOR');
    assert.ok(profile.createdAt);
    assert.equal(profile.passwordHash, undefined);
    assert.equal(profile.password, undefined);
    assert.equal(profile.savedAddresses.length, 1);
    assert.equal(profile.defaultAddress.addressId, createdAddr.addressId);
  });

  it('updates allowed fields and rejects protected fields (userId, role, permissions, accountStatus, email, passwordHash)', async () => {
    const donor = await registerDonor('donor1@example.com', 'Old Name');
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${donor.token}`,
    };

    const okRes = await fetch(`${baseUrl}/api/donor/profile`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        fullName: 'New Name',
        phone: '+15559997777',
      }),
    });
    assert.equal(okRes.status, 200);
    const updated = (await okRes.json()).data.profile;
    assert.equal(updated.fullName, 'New Name');
    assert.equal(updated.phone, '+15559997777');
    assert.equal(updated.accountStatus, 'ACTIVE');

    for (const forbiddenPayload of [
      { userId: 'fake-id' },
      { role: 'ADMIN' },
      { permissions: ['ALL'] },
      { accountStatus: 'SUSPENDED' },
      { email: 'hijack@example.com' },
      { passwordHash: 'fakehash' },
      { fullName: 'A' },
      { phone: '123' },
      {},
    ]) {
      const badRes = await fetch(`${baseUrl}/api/donor/profile`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(forbiddenPayload),
      });
      assert.equal(badRes.status, 400);
    }
  });
});
