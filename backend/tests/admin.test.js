import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import {
  clearUsers,
  createUser,
  findUserById,
} from '../src/repositories/user.repository.js';
import {
  clearDonations,
  updateDonationById,
  DONATION_STATUSES,
} from '../src/repositories/donation.repository.js';
import { clearPrivateDocuments } from '../src/utils/documentStorage.js';
import { generateToken } from '../src/utils/generateToken.js';

let server;
let baseUrl;

const makePdfBuffer = (sizeBytes) => {
  const buf = Buffer.alloc(sizeBytes, 0x20);
  Buffer.from('%PDF-1.4\n').copy(buf, 0);
  return buf;
};

const makePngBuffer = (sizeBytes) => {
  const buf = Buffer.alloc(sizeBytes, 0x00);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  return buf;
};

const createSeededAdminAndLogin = async () => {
  const passwordHash = await bcrypt.hash('AdminPass123!', 10);
  const admin = await createUser({
    fullName: 'Platform Admin',
    email: 'admin@frostcourier.org',
    passwordHash,
    role: 'ADMIN',
  });

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@frostcourier.org',
      password: 'AdminPass123!',
    }),
  });
  const body = await loginRes.json();
  return { admin, token: body.data.token };
};

const registerDonor = async (email, fullName = 'Test Donor') => {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      email,
      password: 'Password123!',
    }),
  });
  return (await res.json()).data;
};

describe('Admin Module (Stages 1, 2 & 3)', () => {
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
    await clearPrivateDocuments();
  });

  it('enforces Admin-only authorization and blocks Donor, Volunteer, and Shelter roles', async () => {
    const unauth = await fetch(`${baseUrl}/api/admin/dashboard`);
    assert.equal(unauth.status, 401);

    const donor = await registerDonor('donor@example.com');
    const donorForbidden = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { Authorization: `Bearer ${donor.token}` },
    });
    assert.equal(donorForbidden.status, 403);

    const passwordHash = await bcrypt.hash('Password123!', 10);
    for (const role of ['VOLUNTEER', 'SHELTER']) {
      const user = await createUser({
        fullName: `${role} User`,
        email: `${role.toLowerCase()}@example.com`,
        passwordHash,
        role,
      });
      const token = generateToken({ sub: user.userId, email: user.email, role });
      const res = await fetch(`${baseUrl}/api/admin/users`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 403);
    }
  });

  it('Stage 1: dynamically calculates dashboard stats, recent registrations, and sign-in events without secrets', async () => {
    const { token: adminToken } = await createSeededAdminAndLogin();
    const passwordHash = await bcrypt.hash('Password123!', 10);

    // Seed volunteer and shelter accounts + register a donor
    const donor = await registerDonor('jane@example.com', 'Jane Donor');
    await createUser({
      fullName: 'Sam Volunteer',
      email: 'sam.vol@example.com',
      passwordHash,
      role: 'VOLUNTEER',
    });
    await createUser({
      fullName: 'Hope Shelter',
      email: 'hope.shelter@example.com',
      passwordHash,
      role: 'SHELTER',
    });

    // Trigger a failed login attempt for sign-in event tracking
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jane@example.com', password: 'WrongPassword!' }),
    });

    // Create 2 donations: 1 MATCHED (active match), 1 COMPLETED (delivery)
    const d1 = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${donor.token}`,
          },
          body: JSON.stringify({ title: 'Blankets', category: 'BLANKETS', quantity: 5 }),
        })
      ).json()
    ).data.donation;
    await fetch(`${baseUrl}/api/donor/donations/${d1.donationId}/drop-off`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${donor.token}` },
    });

    const d2 = (
      await (
        await fetch(`${baseUrl}/api/donor/donations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${donor.token}`,
          },
          body: JSON.stringify({ title: 'Jackets', category: 'JACKETS', quantity: 4 }),
        })
      ).json()
    ).data.donation;
    await updateDonationById(d2.donationId, { status: DONATION_STATUSES.COMPLETED });

    const adminHeaders = { Authorization: `Bearer ${adminToken}` };

    const dashRes = await fetch(`${baseUrl}/api/admin/dashboard`, { headers: adminHeaders });
    assert.equal(dashRes.status, 200);
    const { stats } = (await dashRes.json()).data;
    assert.equal(stats.totalDonations, 2);
    assert.equal(stats.totalShelters, 10);
    assert.equal(stats.totalDeliveries, 1);
    assert.equal(stats.totalVolunteers, 1);
    assert.equal(stats.pendingDonorApprovals, 1);
    assert.equal(stats.pendingShelterApprovals, 1);
    assert.equal(stats.activeMatches, 1);
    assert.equal(stats.deactivatedAccounts, 0);

    const regRes = await fetch(`${baseUrl}/api/admin/registrations/recent?limit=5`, {
      headers: adminHeaders,
    });
    assert.equal(regRes.status, 200);
    const { registrations } = (await regRes.json()).data;
    assert.equal(registrations.length, 3);
    assert.equal(registrations[0].passwordHash, undefined);

    const signInRes = await fetch(`${baseUrl}/api/admin/sign-in-events?limit=10`, {
      headers: adminHeaders,
    });
    assert.equal(signInRes.status, 200);
    const { events } = (await signInRes.json()).data;
    assert.ok(events.some((e) => e.loginStatus === 'SUCCESS'));
    assert.ok(events.some((e) => e.loginStatus === 'FAILED'));
    for (const evt of events) {
      assert.equal(evt.password, undefined);
      assert.equal(evt.passwordHash, undefined);
      assert.equal(evt.token, undefined);
    }
  });

  it('Stage 2: supports user listing, search, filtering, pagination, and verification document validation (20 KB - 50 KB + magic bytes)', async () => {
    const { token: adminToken } = await createSeededAdminAndLogin();
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    const donor1 = await registerDonor('alice@example.com', 'Alice Frost');
    await registerDonor('bob@example.com', 'Bob Winter');
    const passwordHash = await bcrypt.hash('Password123!', 10);
    await createUser({
      fullName: 'Clara Volunteer',
      email: 'clara@example.com',
      passwordHash,
      role: 'VOLUNTEER',
    });

    // Search + filter + pagination
    const searchRes = await fetch(
      `${baseUrl}/api/admin/users?search=alice&accountType=DONOR&approvalStatus=PENDING&page=1&limit=2`,
      { headers: adminHeaders }
    );
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.data.users.length, 1);
    assert.equal(searchBody.data.users[0].email, 'alice@example.com');
    assert.equal(searchBody.data.pagination.total, 1);

    const targetId = donor1.user.userId;

    // Reject < 20 KB
    const tooSmall = await fetch(`${baseUrl}/api/admin/users/${targetId}/document`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        fileName: 'id.pdf',
        contentBase64: makePdfBuffer(10 * 1024).toString('base64'),
      }),
    });
    assert.equal(tooSmall.status, 400);

    // Reject > 50 KB
    const tooLarge = await fetch(`${baseUrl}/api/admin/users/${targetId}/document`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        fileName: 'id.pdf',
        contentBase64: makePdfBuffer(55 * 1024).toString('base64'),
      }),
    });
    assert.equal(tooLarge.status, 400);

    // Reject unsupported extension
    const badExt = await fetch(`${baseUrl}/api/admin/users/${targetId}/document`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        fileName: 'id.txt',
        contentBase64: Buffer.alloc(25 * 1024, 0x41).toString('base64'),
      }),
    });
    assert.equal(badExt.status, 400);

    // Reject spoofed extension (plain text pretending to be .pdf)
    const spoofed = await fetch(`${baseUrl}/api/admin/users/${targetId}/document`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        fileName: 'fake.pdf',
        contentBase64: Buffer.alloc(25 * 1024, 0x41).toString('base64'),
      }),
    });
    assert.equal(spoofed.status, 400);

    // Accept valid 25 KB PNG
    const validUpload = await fetch(`${baseUrl}/api/admin/users/${targetId}/document`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        fileName: 'gov-id.png',
        contentBase64: makePngBuffer(25 * 1024).toString('base64'),
      }),
    });
    assert.equal(validUpload.status, 201);
    const uploadedMeta = (await validUpload.json()).data.document;
    assert.equal(uploadedMeta.storageKey, undefined);
    assert.equal(uploadedMeta.mimeType, 'image/png');
    assert.equal(uploadedMeta.sizeBytes, 25 * 1024);

    // Retrieve securely (no storageKey or public URL)
    const docGet = await fetch(`${baseUrl}/api/admin/users/${targetId}/document`, {
      headers: adminHeaders,
    });
    assert.equal(docGet.status, 200);
    const docData = (await docGet.json()).data;
    assert.equal(docData.document.storageKey, undefined);
    assert.ok(docData.contentBase64);
  });

  it('Stage 3: approval/rejection/deactivation update original user record, log audits, update dashboard counts, and block deactivated auth', async () => {
    const { admin, token: adminToken } = await createSeededAdminAndLogin();
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    const donor1 = await registerDonor('approve@example.com', 'Approve Me');
    const donor2 = await registerDonor('reject@example.com', 'Reject Me');

    // Approve donor1
    const approveRes = await fetch(
      `${baseUrl}/api/admin/users/${donor1.user.userId}/approve`,
      { method: 'PATCH', headers: adminHeaders }
    );
    assert.equal(approveRes.status, 200);
    const approveData = (await approveRes.json()).data;
    assert.equal(approveData.user.approvalStatus, 'APPROVED');
    assert.equal(approveData.auditLog.adminId, admin.userId);
    assert.equal(approveData.auditLog.action, 'APPROVE_USER');
    assert.equal(approveData.auditLog.previousStatus, 'PENDING');
    assert.equal(approveData.auditLog.newStatus, 'APPROVED');

    // Confirm original user record in repository was updated
    const storedDonor1 = await findUserById(donor1.user.userId);
    assert.equal(storedDonor1.approvalStatus, 'APPROVED');

    // Reject donor2
    const rejectRes = await fetch(
      `${baseUrl}/api/admin/users/${donor2.user.userId}/reject`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ reason: 'Blurry document image' }),
      }
    );
    assert.equal(rejectRes.status, 200);
    assert.equal((await rejectRes.json()).data.user.approvalStatus, 'REJECTED');

    // Deactivate donor1 -> updates dashboard count & blocks both existing JWT and new login
    const deactivateRes = await fetch(
      `${baseUrl}/api/admin/users/${donor1.user.userId}/deactivate`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ reason: 'Policy review' }),
      }
    );
    assert.equal(deactivateRes.status, 200);
    assert.equal((await deactivateRes.json()).data.user.accountStatus, 'DEACTIVATED');

    const dashAfter = (
      await (await fetch(`${baseUrl}/api/admin/dashboard`, { headers: adminHeaders })).json()
    ).data.stats;
    assert.equal(dashAfter.pendingDonorApprovals, 0);
    assert.equal(dashAfter.deactivatedAccounts, 1);

    // Existing JWT must now be blocked (403)
    const blockedMe = await fetch(`${baseUrl}/api/donor/profile`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(blockedMe.status, 403);

    // Future login must also be blocked (403)
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'approve@example.com',
        password: 'Password123!',
      }),
    });
    assert.equal(blockedLogin.status, 403);

    // Audit logs contain all 3 admin actions
    const logsRes = await fetch(`${baseUrl}/api/admin/audit-logs`, {
      headers: adminHeaders,
    });
    assert.equal(logsRes.status, 200);
    assert.equal((await logsRes.json()).data.total, 3);
  });

  it('rejects invalid approval state transitions with 409 Conflict', async () => {
    const { token: adminToken } = await createSeededAdminAndLogin();
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    const donorApproved = await registerDonor('already.approved@example.com', 'Approved Donor');
    const donorRejected = await registerDonor('already.rejected@example.com', 'Rejected Donor');

    // Move donorApproved to APPROVED and donorRejected to REJECTED
    const initApprove = await fetch(
      `${baseUrl}/api/admin/users/${donorApproved.user.userId}/approve`,
      { method: 'PATCH', headers: adminHeaders }
    );
    assert.equal(initApprove.status, 200);

    const initReject = await fetch(
      `${baseUrl}/api/admin/users/${donorRejected.user.userId}/reject`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ reason: 'Invalid verification document' }),
      }
    );
    assert.equal(initReject.status, 200);

    // 1. APPROVED -> APPROVED must fail with 409
    const approveAgain = await fetch(
      `${baseUrl}/api/admin/users/${donorApproved.user.userId}/approve`,
      { method: 'PATCH', headers: adminHeaders }
    );
    assert.equal(approveAgain.status, 409);

    // 2. APPROVED -> REJECTED must fail with 409
    const rejectApproved = await fetch(
      `${baseUrl}/api/admin/users/${donorApproved.user.userId}/reject`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ reason: 'Cannot reject after approval' }),
      }
    );
    assert.equal(rejectApproved.status, 409);

    // 3. REJECTED -> APPROVED must fail with 409
    const approveRejected = await fetch(
      `${baseUrl}/api/admin/users/${donorRejected.user.userId}/approve`,
      { method: 'PATCH', headers: adminHeaders }
    );
    assert.equal(approveRejected.status, 409);

    // 4. REJECTED -> REJECTED must fail with 409
    const rejectAgain = await fetch(
      `${baseUrl}/api/admin/users/${donorRejected.user.userId}/reject`,
      {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ reason: 'Duplicate rejection' }),
      }
    );
    assert.equal(rejectAgain.status, 409);

    // Verify original records remained unchanged
    assert.equal((await findUserById(donorApproved.user.userId)).approvalStatus, 'APPROVED');
    assert.equal((await findUserById(donorRejected.user.userId)).approvalStatus, 'REJECTED');
  });
});
