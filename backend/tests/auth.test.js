import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { clearUsers, createUser } from '../src/repositories/user.repository.js';
import { authorizeRoles } from '../src/middleware/role.middleware.js';
import { generateToken } from '../src/utils/generateToken.js';
import bcrypt from 'bcryptjs';

let server;
let baseUrl;

describe('Stage 3 - Authentication & Role Authorization', () => {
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
  });

  it('POST /api/auth/register registers a donor, returns JWT, and hides passwordHash', async () => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Alice Donor',
        email: 'alice@example.com',
        password: 'Password123!',
        phone: '+15551234567',
        address: '123 Frost Lane',
      }),
    });

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.user.email, 'alice@example.com');
    assert.equal(body.data.user.role, 'DONOR');
    assert.equal(body.data.user.passwordHash, undefined);
    assert.equal(body.data.user.password, undefined);
    assert.ok(body.data.token);
  });

  it('POST /api/auth/register rejects duplicate email with 409', async () => {
    const payload = {
      fullName: 'Alice Donor',
      email: 'alice@example.com',
      password: 'Password123!',
    };

    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const dupResponse = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    assert.equal(dupResponse.status, 409);
    const body = await dupResponse.json();
    assert.equal(body.success, false);
  });

  it('POST /api/auth/register blocks public registration as ADMIN, VOLUNTEER, or SHELTER', async () => {
    for (const role of ['ADMIN', 'VOLUNTEER', 'SHELTER']) {
      const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Blocked User',
          email: `${role.toLowerCase()}@example.com`,
          password: 'Password123!',
          role,
        }),
      });

      assert.equal(response.status, 400);
      const body = await response.json();
      assert.equal(body.success, false);
    }
  });

  it('POST /api/auth/register validates incoming fields and rejects weak password', async () => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'A',
        email: 'not-an-email',
        password: '123',
      }),
    });

    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.message, 'Validation failed');
    assert.ok(Array.isArray(body.errors));
  });

  it('POST /api/auth/login logs in registered donor and returns JWT without passwordHash', async () => {
    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Bob Donor',
        email: 'bob@example.com',
        password: 'Password123!',
      }),
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'Password123!',
      }),
    });

    assert.equal(loginRes.status, 200);
    const body = await loginRes.json();
    assert.equal(body.success, true);
    assert.equal(body.data.user.email, 'bob@example.com');
    assert.equal(body.data.user.passwordHash, undefined);
    assert.ok(body.data.token);
  });

  it('POST /api/auth/login rejects invalid credentials with 401', async () => {
    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Bob Donor',
        email: 'bob@example.com',
        password: 'Password123!',
      }),
    });

    const badPassRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'WrongPassword!',
      }),
    });

    assert.equal(badPassRes.status, 401);
  });

  it('GET /api/auth/me requires valid Bearer JWT and blocks unauthenticated/non-donor requests', async () => {
    const noAuthRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(noAuthRes.status, 401);

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Carol Donor',
        email: 'carol@example.com',
        password: 'Password123!',
      }),
    });
    const { data } = await regRes.json();

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${data.token}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.data.user.email, 'carol@example.com');
    assert.equal(meBody.data.user.passwordHash, undefined);

    // Verify role middleware rejects non-DONOR accounts (403)
    const passwordHash = await bcrypt.hash('Password123!', 10);
    const adminUser = await createUser({
      fullName: 'System Admin',
      email: 'admin@example.com',
      passwordHash,
      role: 'ADMIN',
    });
    const adminToken = generateToken({
      sub: adminUser.userId,
      email: adminUser.email,
      role: adminUser.role,
    });

    const forbiddenRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(forbiddenRes.status, 403);
  });

  it('authorizeRoles middleware rejects unauthorized role directly', () => {
    const middleware = authorizeRoles('DONOR');
    let passedError = null;
    middleware({ user: { role: 'VOLUNTEER' } }, {}, (err) => {
      passedError = err;
    });
    assert.equal(passedError.statusCode, 403);
  });

  it('Task A: supports login for APPROVED+ACTIVE Shelter and Volunteer, rejects PENDING/REJECTED/DEACTIVATED, and preserves Donor & Admin login', async () => {
    const passwordHash = await bcrypt.hash('Password123!', 10);

    const accounts = [
      { email: 'approved.shelter@example.com', role: 'SHELTER', approvalStatus: 'APPROVED', accountStatus: 'ACTIVE', expected: 200 },
      { email: 'approved.volunteer@example.com', role: 'VOLUNTEER', approvalStatus: 'APPROVED', accountStatus: 'ACTIVE', expected: 200 },
      { email: 'pending.shelter@example.com', role: 'SHELTER', approvalStatus: 'PENDING', accountStatus: 'ACTIVE', expected: 403 },
      { email: 'pending.volunteer@example.com', role: 'VOLUNTEER', approvalStatus: 'PENDING', accountStatus: 'ACTIVE', expected: 403 },
      { email: 'rejected.shelter@example.com', role: 'SHELTER', approvalStatus: 'REJECTED', accountStatus: 'ACTIVE', expected: 403 },
      { email: 'rejected.volunteer@example.com', role: 'VOLUNTEER', approvalStatus: 'REJECTED', accountStatus: 'ACTIVE', expected: 403 },
      { email: 'deactivated.shelter@example.com', role: 'SHELTER', approvalStatus: 'APPROVED', accountStatus: 'DEACTIVATED', expected: 403 },
      { email: 'deactivated.volunteer@example.com', role: 'VOLUNTEER', approvalStatus: 'APPROVED', accountStatus: 'DEACTIVATED', expected: 403 },
      { email: 'regression.admin@example.com', role: 'ADMIN', approvalStatus: 'APPROVED', accountStatus: 'ACTIVE', expected: 200 },
      { email: 'regression.donor@example.com', role: 'DONOR', approvalStatus: 'PENDING', accountStatus: 'ACTIVE', expected: 200 },
    ];

    for (const acc of accounts) {
      await createUser({
        fullName: `${acc.role} Test`,
        email: acc.email,
        passwordHash,
        role: acc.role,
        approvalStatus: acc.approvalStatus,
        accountStatus: acc.accountStatus,
      });

      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: acc.email, password: 'Password123!' }),
      });

      assert.equal(res.status, acc.expected, `Unexpected status for ${acc.email}`);
      if (acc.expected === 200) {
        const body = await res.json();
        assert.ok(body.data.token);
        assert.equal(body.data.user.role, acc.role);
        assert.equal(body.data.user.passwordHash, undefined);
      }
    }
  });
});
