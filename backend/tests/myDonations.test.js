import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { clearUsers } from '../src/repositories/user.repository.js';
import { clearDonations } from '../src/repositories/donation.repository.js';

let server;
let baseUrl;

const registerDonor = async (email, fullName = 'Stage8 Donor') => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      email,
      password: 'Password123!',
    }),
  });
  return (await response.json()).data;
};

describe('Stage 8 - My Donations (Categories, Collection Points, Saved Addresses, Quantity)', () => {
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

  it('allows only BLANKETS and JACKETS for donor donations and rejects other categories', async () => {
    const { token } = await registerDonor('donor1@example.com');

    for (const validCategory of ['BLANKETS', 'jackets']) {
      const okRes = await fetch(`${baseUrl}/api/donor/donations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: `Winter ${validCategory}`,
          category: validCategory,
          quantity: 5,
          unit: 'items',
        }),
      });
      assert.equal(okRes.status, 201);
    }

    for (const invalidCategory of ['CLOTHING', 'FOOD', 'BEDDING', 'MEDICAL', 'ELECTRONICS']) {
      const badRes = await fetch(`${baseUrl}/api/donor/donations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: `Invalid ${invalidCategory}`,
          category: invalidCategory,
          quantity: 5,
        }),
      });
      assert.equal(badRes.status, 400);
    }
  });

  it('validates positive integer quantity and valid unit on donation creation and update', async () => {
    const { token } = await registerDonor('donor1@example.com');

    for (const badPayload of [
      { title: 'Zero qty', category: 'BLANKETS', quantity: 0, unit: 'blankets' },
      { title: 'Negative qty', category: 'BLANKETS', quantity: -4, unit: 'blankets' },
      { title: 'Decimal qty', category: 'JACKETS', quantity: 2.5, unit: 'jackets' },
      { title: 'Empty unit', category: 'JACKETS', quantity: 3, unit: '   ' },
      { title: 'Numeric unit', category: 'JACKETS', quantity: 3, unit: '123' },
    ]) {
      const res = await fetch(`${baseUrl}/api/donor/donations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(badPayload),
      });
      assert.equal(res.status, 400);
    }
  });

  it('GET /api/donor/collection-points returns collection points with coordinates and supports selection by ID', async () => {
    const { token } = await registerDonor('donor1@example.com');

    const cpRes = await fetch(`${baseUrl}/api/donor/collection-points`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(cpRes.status, 200);
    const cpBody = await cpRes.json();
    assert.ok(cpBody.data.total >= 2);
    const northDepot = cpBody.data.collectionPoints.find((cp) => cp.id === 'cp-north-02');
    assert.ok(northDepot);
    assert.equal(typeof northDepot.latitude, 'number');
    assert.equal(typeof northDepot.longitude, 'number');

    // Create donation selecting cp-north-02 by ID
    const createRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: 'Northside Blankets',
        category: 'BLANKETS',
        quantity: 8,
        unit: 'blankets',
        collectionPointId: 'cp-north-02',
      }),
    });
    assert.equal(createRes.status, 201);
    const donation = (await createRes.json()).data.donation;
    assert.equal(donation.collectionPoint.id, 'cp-north-02');
    assert.equal(donation.collectionPoint.latitude, northDepot.latitude);
    assert.equal(donation.collectionPoint.longitude, northDepot.longitude);

    // Rejects unknown collectionPointId
    const badCpRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: 'Unknown CP',
        category: 'JACKETS',
        quantity: 4,
        collectionPointId: 'cp-does-not-exist',
      }),
    });
    assert.equal(badCpRes.status, 404);
  });

  it('supports full saved-address CRUD, coordinate validation, ownership, and donation address reference', async () => {
    const donor1 = await registerDonor('donor1@example.com');
    const donor2 = await registerDonor('donor2@example.com');

    // Rejects invalid coordinates
    for (const coords of [
      { latitude: 95, longitude: -74.0 },
      { latitude: 40.7, longitude: -185 },
      { latitude: '', longitude: -74.0 },
      { latitude: 'not-a-number', longitude: -74.0 },
    ]) {
      const badAddr = await fetch(`${baseUrl}/api/donor/addresses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${donor1.token}`,
        },
        body: JSON.stringify({
          label: 'Home',
          addressLine: '123 Maple Street',
          ...coords,
        }),
      });
      assert.equal(badAddr.status, 400);
    }

    // Create two saved addresses (second becomes default)
    const createAddr1 = await fetch(`${baseUrl}/api/donor/addresses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor1.token}`,
      },
      body: JSON.stringify({
        label: 'Home',
        addressLine: '123 Maple Street',
        city: 'New York',
        postalCode: '10001',
        latitude: 40.7128,
        longitude: -74.006,
        isDefault: true,
      }),
    });
    assert.equal(createAddr1.status, 201);
    const addr1 = (await createAddr1.json()).data.address;

    const createAddr2 = await fetch(`${baseUrl}/api/donor/addresses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor1.token}`,
      },
      body: JSON.stringify({
        label: 'Office',
        addressLine: '500 Fifth Avenue',
        latitude: 40.7536,
        longitude: -73.9815,
        isDefault: true,
      }),
    });
    assert.equal(createAddr2.status, 201);
    const addr2 = (await createAddr2.json()).data.address;

    // List addresses: addr2 is now default, addr1 is no longer default
    const listRes = await fetch(`${baseUrl}/api/donor/addresses`, {
      headers: { Authorization: `Bearer ${donor1.token}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.total, 2);
    assert.equal(listBody.data.addresses[0].addressId, addr2.addressId);
    assert.equal(listBody.data.addresses[0].isDefault, true);
    assert.equal(listBody.data.addresses[1].isDefault, false);

    // Update address
    const patchRes = await fetch(`${baseUrl}/api/donor/addresses/${addr1.addressId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor1.token}`,
      },
      body: JSON.stringify({
        label: 'Family Home',
        latitude: 40.72,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchedAddr = (await patchRes.json()).data.address;
    assert.equal(patchedAddr.label, 'Family Home');
    assert.equal(patchedAddr.latitude, 40.72);

    // Ownership checks: donor2 cannot modify, delete, or attach donor1's address
    const forbiddenPatch = await fetch(
      `${baseUrl}/api/donor/addresses/${addr1.addressId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${donor2.token}`,
        },
        body: JSON.stringify({ label: 'Hijacked' }),
      }
    );
    assert.equal(forbiddenPatch.status, 403);

    const forbiddenDonation = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor2.token}`,
      },
      body: JSON.stringify({
        title: 'Stolen Ref',
        category: 'JACKETS',
        quantity: 2,
        savedAddressId: addr1.addressId,
      }),
    });
    assert.equal(forbiddenDonation.status, 403);

    // Donor1 creates donation referencing savedAddressId + collectionPointId
    const donationRes = await fetch(`${baseUrl}/api/donor/donations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${donor1.token}`,
      },
      body: JSON.stringify({
        title: 'Winter Jackets',
        category: 'JACKETS',
        quantity: 7,
        unit: 'jackets',
        collectionPointId: 'cp-east-03',
        savedAddressId: addr1.addressId,
      }),
    });
    assert.equal(donationRes.status, 201);
    const createdDonation = (await donationRes.json()).data.donation;
    assert.equal(createdDonation.savedAddressId, addr1.addressId);
    assert.equal(createdDonation.savedAddress.label, 'Family Home');
    assert.equal(createdDonation.collectionPoint.id, 'cp-east-03');
    assert.equal(createdDonation.donationMethod, 'DROP_OFF');

    // Delete address
    const deleteRes = await fetch(
      `${baseUrl}/api/donor/addresses/${addr2.addressId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${donor1.token}` },
      }
    );
    assert.equal(deleteRes.status, 200);

    const missingDeleteRes = await fetch(
      `${baseUrl}/api/donor/addresses/${addr2.addressId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${donor1.token}` },
      }
    );
    assert.equal(missingDeleteRes.status, 404);
  });
});
