import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DeleteCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamoDbDocumentClient, getTableName, resetDynamoDbClients } from '../src/config/dynamodb.js';
import { env } from '../src/config/env.js';

const SHOULD_RUN = process.env.RUN_DYNAMODB_LOCAL_TESTS === '1';
const LOCAL_ENDPOINT = env.dynamoDbEndpoint || '';
const IS_SAFE_LOCAL =
  LOCAL_ENDPOINT.startsWith('http://127.0.0.1') ||
  LOCAL_ENDPOINT.startsWith('http://localhost');

if (SHOULD_RUN && !IS_SAFE_LOCAL) {
  throw new Error(
    `SAFETY STOP: Refusing to run DynamoDB Local runtime test without a local DYNAMODB_ENDPOINT (got "${LOCAL_ENDPOINT}")`
  );
}

const PORT = 5099;
const BASE = `http://127.0.0.1:${PORT}`;

const makeValidPdfBase64 = (sizeBytes = 25 * 1024) => {
  const header = Buffer.from('%PDF-1.4\n% FrostCourier Stage 4 test document\n');
  const padding = Buffer.alloc(Math.max(0, sizeBytes - header.length), 0x20);
  return Buffer.concat([header, padding]).toString('base64');
};

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
};

const waitForHealth = async (timeoutMs = 10000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};

describe(
  'Stage 4 - Live Backend Runtime E2E against DynamoDB Local (http://127.0.0.1:8000)',
  { skip: !SHOULD_RUN },
  () => {
    const runId = randomUUID().slice(0, 8);
    const adminEmail = `admin-s4-${runId}@example.com`;
    const adminPassword = 'AdminPassword123!';
    const donorEmail = `donor-s4-${runId}@example.com`;
    const shelterEmail = `shelter-s4-${runId}@example.com`;
    const volunteerEmail = `vol-s4-${runId}@example.com`;
    const userPass = 'Password123!';

    let serverProc = null;
    const serverLogs = [];

    after(async () => {
      if (serverProc && !serverProc.killed) {
        serverProc.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 300));
      }

      // Clean up ALL non-reference test records created in local tables during this run
      const docClient = getDynamoDbDocumentClient();
      const tablesToClean = [
        'users',
        'donations',
        'shelter_requests',
        'claims_deliveries',
        'notifications',
        'volunteer_settings',
      ];
      for (const suffix of tablesToClean) {
        const tableName = getTableName(suffix);
        let lastKey = undefined;
        do {
          const scan = await docClient.send(
            new ScanCommand({
              TableName: tableName,
              ProjectionExpression: 'PK, SK',
              ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
            })
          );
          for (const item of scan.Items || []) {
            await docClient.send(
              new DeleteCommand({
                TableName: tableName,
                Key: { PK: item.PK, SK: item.SK },
              })
            );
          }
          lastKey = scan.LastEvaluatedKey;
        } while (lastKey);
      }
      resetDynamoDbClients();
    });

    it('starts Node.js server against DynamoDB Local and exercises full multi-role HTTP workflows', async () => {
      serverProc = spawn(process.execPath, ['src/server.js'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PORT: String(PORT),
          NODE_ENV: 'development',
          STORAGE_BACKEND: 'dynamodb',
          DYNAMODB_ENDPOINT: LOCAL_ENDPOINT,
          AWS_REGION: 'ap-southeast-2',
          AWS_ACCESS_KEY_ID: 'local',
          AWS_SECRET_ACCESS_KEY: 'local',
          DEV_ADMIN_EMAIL: adminEmail,
          DEV_ADMIN_PASSWORD: adminPassword,
          DEV_ADMIN_NAME: 'Stage4 Admin',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      serverProc.stdout.on('data', (d) => serverLogs.push(d.toString()));
      serverProc.stderr.on('data', (d) => serverLogs.push(d.toString()));

      const healthy = await waitForHealth();
      assert.equal(healthy, true, `Server failed to start. Logs:\n${serverLogs.join('')}`);

      // Give dev-admin seed a moment after listen callback
      await new Promise((r) => setTimeout(r, 400));

      // 1. Public & Health
      const health = await api('GET', '/api/health');
      assert.equal(health.status, 200);
      const hp = await api('GET', '/api/public/homepage');
      assert.equal(hp.status, 200);

      // 2. Admin login (proves seedDevAdmin persisted directly into DynamoDB Local!)
      const adminLogin = await api('POST', '/api/auth/login', {
        body: { email: adminEmail, password: adminPassword },
      });
      assert.equal(adminLogin.status, 200, `Admin login failed: ${JSON.stringify(adminLogin.body)}`);
      const adminToken = adminLogin.body.data.token;

      // 3. Donor register, duplicate reject (409), wrong password (401), login, /me
      const donorReg = await api('POST', '/api/auth/register', {
        body: { fullName: 'Stage4 Donor', email: donorEmail, password: userPass, phone: '555-1111' },
      });
      assert.equal(donorReg.status, 201, JSON.stringify(donorReg.body));
      const donorToken = donorReg.body.data.token;

      const dupDonor = await api('POST', '/api/auth/register', {
        body: { fullName: 'Dup Donor', email: donorEmail, password: userPass },
      });
      assert.equal(dupDonor.status, 409);

      const badLogin = await api('POST', '/api/auth/login', {
        body: { email: donorEmail, password: 'WrongPassword!' },
      });
      assert.equal(badLogin.status, 401);

      const me = await api('GET', '/api/auth/me', { token: donorToken });
      assert.equal(me.status, 200);
      assert.equal(me.body.data.user.email, donorEmail);

      // 4. Shelter register (valid 25KB PDF), blocked before approval, Admin approves, then login
      const docBase64 = makeValidPdfBase64();
      const shelterReg = await api('POST', '/api/auth/register/shelter', {
        body: {
          shelterName: 'Stage4 Shelter',
          contactPerson: 'Shelter Lead',
          email: shelterEmail,
          phone: '555-2222',
          password: userPass,
          address: '100 Hope St',
          city: 'Metro',
          state: 'NY',
          verificationDocument: {
            fileName: 'shelter-cert.pdf',
            mimeType: 'application/pdf',
            contentBase64: docBase64,
          },
        },
      });
      assert.equal(shelterReg.status, 201, JSON.stringify(shelterReg.body));
      const shelterId = shelterReg.body.data.user.userId;

      const preApproveShelterLogin = await api('POST', '/api/auth/login', {
        body: { email: shelterEmail, password: userPass },
      });
      assert.equal(preApproveShelterLogin.status, 403);

      const approveShelter = await api('PATCH', `/api/admin/users/${shelterId}/approve`, {
        token: adminToken,
      });
      assert.equal(approveShelter.status, 200, JSON.stringify(approveShelter.body));

      // Repeat approve must return 409
      const repeatApprove = await api('PATCH', `/api/admin/users/${shelterId}/approve`, {
        token: adminToken,
      });
      assert.equal(repeatApprove.status, 409);

      const shelterLogin = await api('POST', '/api/auth/login', {
        body: { email: shelterEmail, password: userPass },
      });
      assert.equal(shelterLogin.status, 200);
      const shelterToken = shelterLogin.body.data.token;

      // 5. Volunteer register, Admin approves, login, availability update
      const volReg = await api('POST', '/api/auth/register/volunteer', {
        body: {
          fullName: 'Stage4 Volunteer',
          email: volunteerEmail,
          phone: '555-3333',
          password: userPass,
          address: '200 Helper Ave',
          preferredServiceAreas: ['North District'],
          maxTravelDistanceKm: 20,
          verificationDocument: {
            fileName: 'vol-id.pdf',
            mimeType: 'application/pdf',
            contentBase64: docBase64,
          },
        },
      });
      assert.equal(volReg.status, 201, JSON.stringify(volReg.body));
      const volunteerId = volReg.body.data.user.userId;

      const approveVol = await api('PATCH', `/api/admin/users/${volunteerId}/approve`, {
        token: adminToken,
      });
      assert.equal(approveVol.status, 200);

      const volLogin = await api('POST', '/api/auth/login', {
        body: { email: volunteerEmail, password: userPass },
      });
      assert.equal(volLogin.status, 200);
      const volToken = volLogin.body.data.token;

      const avail = await api('PATCH', '/api/volunteer/availability', {
        token: volToken,
        body: { availability: 'AVAILABLE' },
      });
      assert.equal(avail.status, 200, JSON.stringify(avail.body));

      // 6. Reference data retrieval from frostcourier_reference (28 seeded items)
      const cps = await api('GET', '/api/donor/collection-points', { token: donorToken });
      assert.equal(cps.status, 200);
      assert.equal(cps.body.data.collectionPoints.length, 4);

      const sheltersCat = await api('GET', '/api/donor/shelters?category=BLANKETS', { token: donorToken });
      assert.equal(sheltersCat.status, 200, JSON.stringify(sheltersCat.body));
      assert.ok(sheltersCat.body.data.shelters.length >= 1);
      console.log('SHELTERS_CAT_STATUS=' + sheltersCat.status + ' COUNT=' + sheltersCat.body.data.shelters.length);
      const adminDash = await api('GET', '/api/admin/dashboard', { token: adminToken });
      assert.equal(adminDash.status, 501);
      console.log('ADMIN_DASH_STATUS=' + adminDash.status + ' CODE=' + (adminDash.body?.message || ''));

      // 7. Donor creates donation & drops off at collection point (triggers auto-match via frostcourier_reference!)
      const donationRes = await api('POST', '/api/donor/donations', {
        token: donorToken,
        body: {
          title: 'Warm Blankets',
          category: 'BLANKETS',
          quantity: 30,
          unit: 'blankets',
          collectionPointId: 'cp-central-01',
        },
      });
      assert.equal(donationRes.status, 201, JSON.stringify(donationRes.body));
      const donationId = donationRes.body.data.donation?.donationId ?? donationRes.body.data.donationId;

      const dropOff = await api('POST', `/api/donor/donations/${donationId}/drop-off`, {
        token: donorToken,
        body: { notes: 'Dropped off at hub' },
      });
      assert.equal(dropOff.status, 200, JSON.stringify(dropOff.body));

      // Create a second PENDING donation for direct Shelter claim + Volunteer delivery workflow
      const claimDonationRes = await api('POST', '/api/donor/donations', {
        token: donorToken,
        body: {
          title: 'Claimable Blankets',
          category: 'BLANKETS',
          quantity: 30,
          unit: 'blankets',
          collectionPointId: 'cp-central-01',
        },
      });
      assert.equal(claimDonationRes.status, 201, JSON.stringify(claimDonationRes.body));
      const claimDonationId =
        claimDonationRes.body.data.donation?.donationId ?? claimDonationRes.body.data.donationId;

      // 8. Shelter creates request, discovers donations, claims 20 of 30
      const reqRes = await api('POST', '/api/shelter/requests', {
        token: shelterToken,
        body: {
          itemCategory: 'BLANKETS',
          itemName: 'Warm Blankets',
          quantityRequired: 20,
          unit: 'blankets',
          priority: 'HIGH',
          requiredByDate: '2026-12-30',
          receivingLocation: { address: '100 Hope St', latitude: 40.75, longitude: -73.99 },
          contactPerson: 'Shelter Lead',
          contactNumber: '555-2222',
        },
      });
      assert.equal(reqRes.status, 201, JSON.stringify(reqRes.body));
      const requestId = reqRes.body.data.request?.requestId ?? reqRes.body.data.requestId;

      const claimRes = await api('POST', `/api/shelter/donations/${claimDonationId}/claim`, {
        token: shelterToken,
        body: { requestId, quantity: 20 },
      });
      assert.equal(claimRes.status, 201, JSON.stringify(claimRes.body));
      const deliveryId = claimRes.body.data.deliveryTask.deliveryId;

      // 9. Volunteer discovers task, accepts, confirms pickup
      const tasks = await api('GET', '/api/volunteer/tasks', { token: volToken });
      assert.equal(tasks.status, 200);
      assert.ok(tasks.body.data.tasks.some((t) => t.deliveryId === deliveryId));

      const acceptRes = await api('POST', `/api/volunteer/deliveries/${deliveryId}/accept`, {
        token: volToken,
        body: {},
      });
      assert.equal(acceptRes.status, 200, JSON.stringify(acceptRes.body));

      const pickupRes = await api('POST', `/api/volunteer/deliveries/${deliveryId}/pickup/confirm`, {
        token: volToken,
        body: { collectedQuantity: 20 },
      });
      assert.equal(pickupRes.status, 200, JSON.stringify(pickupRes.body));

      // 10. Notifications persisted in DynamoDB Local
      const sNotifs = await api('GET', '/api/shelter/notifications', { token: shelterToken });
      assert.equal(sNotifs.status, 200);
      assert.ok(sNotifs.body.data.notifications.length >= 1);

      const vNotifs = await api('GET', '/api/volunteer/notifications', { token: volToken });
      assert.equal(vNotifs.status, 200);
      assert.ok(vNotifs.body.data.notifications.length >= 1);

      // 11. Admin sign-in events & audit logs (scoped by targetUserId)
      const signIns = await api('GET', '/api/admin/sign-in-events?limit=10', { token: adminToken });
      assert.equal(signIns.status, 200);
      assert.ok(signIns.body.data.events.length >= 1);

      const audits = await api('GET', `/api/admin/audit-logs?targetUserId=${shelterId}`, { token: adminToken });
      console.log('ADMIN_AUDITS_STATUS=' + audits.status + ' MSG=' + (audits.body?.message || ''));

      // 12. Verify real persistence directly via DynamoDB Local item check
      const docClient = getDynamoDbDocumentClient();
      const userCount = await docClient.send(
        new ScanCommand({ TableName: getTableName('users'), Select: 'COUNT' })
      );
      assert.ok(userCount.Count >= 4, `Expected >=4 user items in DynamoDB Local, got ${userCount.Count}`);
      console.log('REAL_DYNAMODB_USERS_COUNT=' + userCount.Count);
      console.log('STAGE4_RUNTIME_E2E=PASS');
    });
  }
);
