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

const setupClaimedDelivery = async (donorToken, shelterToken, quantity = 20) => {
  const hD = { 'Content-Type': 'application/json', Authorization: `Bearer ${donorToken}` };
  const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelterToken}` };

  const donation = (
    await (
      await fetch(`${baseUrl}/api/donor/donations`, {
        method: 'POST',
        headers: hD,
        body: JSON.stringify({
          title: 'Thermal Blankets',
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

  const claimData = (
    await (
      await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}/claim`, {
        method: 'POST',
        headers: hS,
        body: JSON.stringify({ requestId: request.requestId, quantity }),
      })
    ).json()
  ).data;

  return { donation, request, claim: claimData.claim, deliveryTask: claimData.deliveryTask };
};

describe('Volunteer Module - Stage 2 (Shared Delivery Management, Cancellation & Reassignment)', () => {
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

  it('handles shelter cancellation BEFORE pickup by releasing stock and cancelling delivery', async () => {
    const donor = await createUserWithToken({ email: 'd1@ex.com', fullName: 'D1', role: 'DONOR' });
    const shelter = await createUserWithToken({ email: 's1@ex.com', fullName: 'S1', role: 'SHELTER' });
    const vol = await createUserWithToken({ email: 'v1@ex.com', fullName: 'V1', role: 'VOLUNTEER' });
    const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter.token}` };
    const hV = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` };

    const { donation, claim, deliveryTask } = await setupClaimedDelivery(donor.token, shelter.token, 20);
    await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/accept`, {
      method: 'POST',
      headers: hV,
    });

    const cancelRes = await fetch(`${baseUrl}/api/volunteer/claims/${claim.claimId}/cancel-shared`, {
      method: 'POST',
      headers: hS,
      body: JSON.stringify({ reason: 'Changed schedule' }),
    });
    assert.equal(cancelRes.status, 200);
    const data = (await cancelRes.json()).data;
    assert.equal(data.outcome, 'CANCELLED_AND_RELEASED');
    assert.equal(data.stockReleased, true);

    const availAfter = (
      await (await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}`, { headers: hS })).json()
    ).data.donation.availableQuantity;
    assert.equal(availAfter, 20);
  });

  it('handles shelter cancellation AFTER pickup by preserving physical custody and NOT releasing stock', async () => {
    const donor = await createUserWithToken({ email: 'd2@ex.com', fullName: 'D2', role: 'DONOR' });
    const shelter = await createUserWithToken({ email: 's2@ex.com', fullName: 'S2', role: 'SHELTER' });
    const vol = await createUserWithToken({ email: 'v2@ex.com', fullName: 'V2', role: 'VOLUNTEER' });
    const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter.token}` };
    const hV = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` };

    const { donation, claim, deliveryTask } = await setupClaimedDelivery(donor.token, shelter.token, 20);
    await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/accept`, {
      method: 'POST',
      headers: hV,
    });
    await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/pickup/confirm`, {
      method: 'POST',
      headers: hV,
      body: JSON.stringify({ collectedQuantity: 20 }),
    });

    const cancelRes = await fetch(`${baseUrl}/api/volunteer/claims/${claim.claimId}/cancel-shared`, {
      method: 'POST',
      headers: hS,
      body: JSON.stringify({ reason: 'Unexpected closure' }),
    });
    assert.equal(cancelRes.status, 200);
    const data = (await cancelRes.json()).data;
    assert.equal(data.outcome, 'CUSTODY_RETAINED_REQUIRES_DISPOSITION');
    assert.equal(data.physicalQuantityHeld, 20);
    assert.equal(data.stockReleased, false);

    // Donation stock must remain unavailable (0) while volunteer holds blankets
    const availAfter = (
      await (await fetch(`${baseUrl}/api/shelter/donations/${donation.donationId}`, { headers: hS })).json()
    ).data.donation.availableQuantity;
    assert.equal(availAfter, 0);
  });

  it('splits delivery for partial fulfillment (20 -> 12 original + 8 child) with exact accounting', async () => {
    const donor = await createUserWithToken({ email: 'd3@ex.com', fullName: 'D3', role: 'DONOR' });
    const shelter = await createUserWithToken({ email: 's3@ex.com', fullName: 'S3', role: 'SHELTER' });
    const hS = { 'Content-Type': 'application/json', Authorization: `Bearer ${shelter.token}` };

    const { deliveryTask } = await setupClaimedDelivery(donor.token, shelter.token, 20);
    const splitRes = await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/split`, {
      method: 'POST',
      headers: hS,
      body: JSON.stringify({ keepQuantity: 12, reason: 'Shelter space reduced' }),
    });
    assert.equal(splitRes.status, 200);
    const data = (await splitRes.json()).data;
    assert.equal(data.parentDelivery.quantity, 12);
    assert.equal(data.parentDelivery.originalAllocatedQuantity, 20);
    assert.equal(data.childDelivery.quantity, 8);
    assert.equal(data.childDelivery.parentDeliveryId, deliveryTask.deliveryId);
    assert.equal(data.accounting.keptForOriginalShelter + data.accounting.splitRemainder, 20);
  });

  it('finds alternative shelters, supports proposal approval/rejection, and runs full return-to-collection-point flow', async () => {
    const donor = await createUserWithToken({ email: 'd4@ex.com', fullName: 'D4', role: 'DONOR' });
    const s1 = await createUserWithToken({ email: 's4a@ex.com', fullName: 'Shelter One', role: 'SHELTER' });
    const s2 = await createUserWithToken({ email: 's4b@ex.com', fullName: 'Shelter Two', role: 'SHELTER' });
    const vol = await createUserWithToken({ email: 'v4@ex.com', fullName: 'Vol Four', role: 'VOLUNTEER' });
    const admin = await createUserWithToken({ email: 'admin4@ex.com', fullName: 'Admin', role: 'ADMIN' });

    const hS2 = { 'Content-Type': 'application/json', Authorization: `Bearer ${s2.token}` };
    const hV = { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` };
    const hAdmin = { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` };

    const { deliveryTask } = await setupClaimedDelivery(donor.token, s1.token, 20);
    await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/accept`, {
      method: 'POST',
      headers: hV,
    });
    await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/pickup/confirm`, {
      method: 'POST',
      headers: hV,
      body: JSON.stringify({ collectedQuantity: 20 }),
    });

    // No suitable alternative shelter yet
    const noAlt = (
      await (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/alternatives`, {
          headers: hV,
        })
      ).json()
    ).data;
    assert.equal(noAlt.total, 0);
    assert.equal(noAlt.returnOptionAvailable, true);

    // Add Shelter Two with an open BLANKETS request
    const req2 = (
      await (
        await fetch(`${baseUrl}/api/shelter/requests`, {
          method: 'POST',
          headers: hS2,
          body: JSON.stringify({
            itemCategory: 'BLANKETS',
            itemName: 'Emergency Blankets',
            quantityRequired: 25,
            unit: 'blankets',
            priority: 'URGENT',
            requiredByDate: '2026-12-30T18:00:00.000Z',
            receivingLocation: {
              address: '220 Market St, Eastside',
              latitude: 40.7282,
              longitude: -73.984,
            },
            contactPerson: 'Leo Grant',
            contactNumber: '+15554445555',
          }),
        })
      ).json()
    ).data.request;

    const alts = (
      await (
        await fetch(`${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/alternatives`, {
          headers: hV,
        })
      ).json()
    ).data;
    assert.equal(alts.total, 1);
    assert.equal(alts.alternatives[0].shelterId, s2.user.userId);
    assert.equal(alts.alternatives[0].canFullyAbsorb, true);

    // Propose & approve alternative destination
    const propRes = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/alternatives/propose`,
      {
        method: 'POST',
        headers: hV,
        body: JSON.stringify({
          targetShelterId: s2.user.userId,
          targetRequestId: req2.requestId,
          quantity: 20,
          reason: 'Original shelter closed',
        }),
      }
    );
    assert.equal(propRes.status, 201);
    const proposalId = (await propRes.json()).data.proposal.proposalId;

    const approveRes = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/alternatives/${proposalId}/approve`,
      { method: 'POST', headers: hS2 }
    );
    assert.equal(approveRes.status, 200);
    assert.equal((await approveRes.json()).data.delivery.shelterId, s2.user.userId);

    // Return workflow: request -> approve -> confirm
    const retReq = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/return/request`,
      {
        method: 'POST',
        headers: hV,
        body: JSON.stringify({ reason: 'Road blocked', returnQuantity: 20 }),
      }
    );
    assert.equal(retReq.status, 200);
    assert.equal((await retReq.json()).data.delivery.status, 'RETURN_PENDING');

    const retApprove = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/return/approve`,
      { method: 'POST', headers: hAdmin }
    );
    assert.equal(retApprove.status, 200);
    assert.equal((await retApprove.json()).data.delivery.status, 'RETURNING_TO_COLLECTION_POINT');

    const retConfirm = await fetch(
      `${baseUrl}/api/volunteer/deliveries/${deliveryTask.deliveryId}/return/confirm`,
      {
        method: 'POST',
        headers: hV,
        body: JSON.stringify({ returnedQuantity: 20, note: 'Handed back at front desk' }),
      }
    );
    assert.equal(retConfirm.status, 200);
    const confirmed = (await retConfirm.json()).data.delivery;
    assert.equal(confirmed.status, 'RETURNED_TO_COLLECTION_POINT');
    assert.equal(confirmed.returnedQuantity, 20);
  });
});
