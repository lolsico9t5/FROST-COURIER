import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import {
  clearUsers,
  findUserByEmail,
  findUserById,
} from '../src/repositories/user.repository.js';
import { clearPrivateDocuments } from '../src/utils/documentStorage.js';
import { clearVolunteerData, findVolunteerSettings } from '../src/repositories/volunteer.repository.js';
import { seedDevAdmin } from '../src/services/auth.service.js';

let server;
let baseUrl;

const makePdfBase64 = (sizeBytes = 25 * 1024) => {
  const buf = Buffer.alloc(sizeBytes, 0x20);
  Buffer.from('%PDF-1.4\n').copy(buf, 0);
  return buf.toString('base64');
};

const makePngBase64 = (sizeBytes = 25 * 1024) => {
  const buf = Buffer.alloc(sizeBytes, 0x00);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  return buf.toString('base64');
};

const validShelterPayload = (overrides = {}) => ({
  shelterName: 'Hope Haven Shelter',
  contactPerson: 'Maya Lin',
  email: 'hope.register@shelter.org',
  phone: '+15552223333',
  password: 'Password123!',
  address: '410 Pine St, North District',
  city: 'New York',
  state: 'NY',
  latitude: 40.7812,
  longitude: -73.9735,
  verificationDocument: {
    fileName: 'shelter-cert.pdf',
    contentBase64: makePdfBase64(),
  },
  ...overrides,
});

const validVolunteerPayload = (overrides = {}) => ({
  fullName: 'Alex Runner',
  email: 'alex.register@vol.org',
  phone: '+15554445555',
  password: 'Password123!',
  address: '120 Oak Avenue, Eastside',
  preferredServiceAreas: ['North District', 'Eastside'],
  maxTravelDistanceKm: 20,
  transportNotes: 'Compact SUV',
  verificationDocument: {
    fileName: 'gov-id.png',
    contentBase64: makePngBase64(),
  },
  ...overrides,
});

describe('Stage 5 - Shelter & Volunteer Registration + Dev Admin Seed', () => {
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
    await clearPrivateDocuments();
    await clearVolunteerData();
  });

  it('Shelter: registers pending approval, validates fields/email/duplicates/docs, blocks login before approval, allows login after Admin approval', async () => {
    // Missing required fields & invalid email
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/shelter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shelterName: 'Incomplete' }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/shelter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(validShelterPayload({ email: 'not-an-email' })),
        })
      ).status,
      400
    );

    // Invalid document (< 20 KB)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/shelter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            validShelterPayload({
              verificationDocument: {
                fileName: 'tiny.pdf',
                contentBase64: makePdfBase64(5 * 1024),
              },
            })
          ),
        })
      ).status,
      400
    );

    // Valid registration
    const regRes = await fetch(`${baseUrl}/api/auth/register/shelter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validShelterPayload()),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.equal(regBody.data.token, undefined);
    assert.equal(regBody.data.user.role, 'SHELTER');
    assert.equal(regBody.data.user.approvalStatus, 'PENDING');
    assert.equal(regBody.data.user.passwordHash, undefined);
    assert.equal(regBody.data.user.verificationDocument.storageKey, undefined);

    // Duplicate email rejected
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/shelter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(validShelterPayload()),
        })
      ).status,
      409
    );

    // Login before approval blocked (403)
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'hope.register@shelter.org',
        password: 'Password123!',
      }),
    });
    assert.equal(blockedLogin.status, 403);

    // Seed dev Admin, log in, approve shelter -> login now succeeds (200)
    await seedDevAdmin({
      nodeEnv: 'development',
      email: 'dev.admin@fc.org',
      password: 'AdminPassword123!',
      name: 'Dev Admin',
    });
    const adminToken = (
      await (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'dev.admin@fc.org', password: 'AdminPassword123!' }),
        })
      ).json()
    ).data.token;

    const approveRes = await fetch(
      `${baseUrl}/api/admin/users/${regBody.data.user.userId}/approve`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(approveRes.status, 200);

    const okLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'hope.register@shelter.org',
        password: 'Password123!',
      }),
    });
    assert.equal(okLogin.status, 200);
    assert.ok((await okLogin.json()).data.token);
  });

  it('Volunteer: registers pending approval with UNAVAILABLE availability, validates fields/duplicates/docs, blocks login before approval, allows after approval', async () => {
    // Missing fields & invalid doc
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/volunteer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName: 'Only Name' }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/volunteer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            validVolunteerPayload({
              verificationDocument: {
                fileName: 'fake.png',
                contentBase64: Buffer.alloc(25 * 1024, 0x41).toString('base64'),
              },
            })
          ),
        })
      ).status,
      400
    );

    // Valid Volunteer registration
    const regRes = await fetch(`${baseUrl}/api/auth/register/volunteer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validVolunteerPayload()),
    });
    assert.equal(regRes.status, 201);
    const regData = (await regRes.json()).data;
    assert.equal(regData.user.role, 'VOLUNTEER');
    assert.equal(regData.user.approvalStatus, 'PENDING');
    assert.equal(regData.availability, 'UNAVAILABLE');
    assert.equal(regData.token, undefined);

    const settings = await findVolunteerSettings(regData.user.userId);
    assert.equal(settings.availability, 'UNAVAILABLE');

    // Duplicate email rejected
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/register/volunteer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(validVolunteerPayload()),
        })
      ).status,
      409
    );

    // Login blocked before approval
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'alex.register@vol.org', password: 'Password123!' }),
        })
      ).status,
      403
    );

    // Approve via Admin & verify login succeeds
    await seedDevAdmin({
      nodeEnv: 'development',
      email: 'dev.admin@fc.org',
      password: 'AdminPassword123!',
      name: 'Dev Admin',
    });
    const adminToken = (
      await (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'dev.admin@fc.org', password: 'AdminPassword123!' }),
        })
      ).json()
    ).data.token;

    await fetch(`${baseUrl}/api/admin/users/${regData.user.userId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    const okLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alex.register@vol.org', password: 'Password123!' }),
    });
    assert.equal(okLogin.status, 200);
    assert.ok((await okLogin.json()).data.token);
  });

  it('Admin seed: creates in development, prevents duplicates, skips missing env, and never runs in production', async () => {
    const prodRes = await seedDevAdmin({
      nodeEnv: 'production',
      email: 'admin@fc.org',
      password: 'AdminPassword123!',
      name: 'Prod Admin',
    });
    assert.equal(prodRes.status, 'SKIPPED');
    assert.equal(await findUserByEmail('admin@fc.org'), null);

    const missingRes = await seedDevAdmin({
      nodeEnv: 'development',
      email: '',
      password: '',
      name: '',
    });
    assert.equal(missingRes.status, 'SKIPPED');

    const firstSeed = await seedDevAdmin({
      nodeEnv: 'development',
      email: 'admin@fc.org',
      password: 'AdminPassword123!',
      name: 'First Admin',
    });
    assert.equal(firstSeed.status, 'CREATED');
    const created = await findUserByEmail('admin@fc.org');
    assert.ok(created);
    assert.equal(created.fullName, 'First Admin');

    // Duplicate seed skipped and existing Admin preserved
    const secondSeed = await seedDevAdmin({
      nodeEnv: 'development',
      email: 'admin@fc.org',
      password: 'OtherPassword123!',
      name: 'Overwrite Attempt',
    });
    assert.equal(secondSeed.status, 'SKIPPED');
    const stillSame = await findUserById(created.userId);
    assert.equal(stillSame.fullName, 'First Admin');
  });
});
