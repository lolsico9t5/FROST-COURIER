import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';

let server;
let baseUrl;

describe('Stage 2 - Public Homepage APIs', () => {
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

  it('GET /api/public/homepage returns platform overview, workflow, and four role options without auth', async () => {
    const response = await fetch(`${baseUrl}/api/public/homepage`);
    assert.equal(response.status, 200);

    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.platform.donationMethod, 'DROP_OFF');
    assert.equal(body.data.roles.length, 4);

    const roleNames = body.data.roles.map((r) => r.name);
    assert.deepEqual(roleNames, ['Donor', 'Admin', 'Volunteer', 'Shelter']);
    assert.ok(Array.isArray(body.data.workflow));
    assert.equal(body.data.workflow.length, 5);
  });

  it('GET /api/public/roles returns the four role options with only Donor eligible for self-registration', async () => {
    const response = await fetch(`${baseUrl}/api/public/roles`);
    assert.equal(response.status, 200);

    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.roles.length, 4);

    const selfRegisterable = body.data.roles.filter((r) => r.canSelfRegister).map((r) => r.key);
    assert.deepEqual(selfRegisterable, ['DONOR']);
  });
});
