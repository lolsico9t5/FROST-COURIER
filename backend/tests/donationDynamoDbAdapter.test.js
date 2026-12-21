import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDonationDynamoDbRepository } from '../src/repositories/dynamodb/donation.dynamodb.repository.js';
import { seedReferenceData } from '../src/repositories/dynamodb/seedReference.js';
import {
  COLLECTION_POINTS,
  DEFAULT_COLLECTION_POINT,
  INITIAL_SHELTERS,
  INITIAL_SHELTER_REQUIREMENTS,
} from '../src/repositories/donation.repository.js';

const createMockDocClient = () => {
  const tables = new Map(); // tableName -> Map(`${PK}::${SK}` -> item)
  const getTable = (name) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  };
  const keyOf = (pk, sk) => `${pk}::${sk}`;
  const clone = (v) => (v !== undefined ? structuredClone(v) : undefined);

  const checkCondition = (existing, expr, values = {}, names = {}) => {
    if (!expr) return true;
    const resolveName = (k) => names[k] || k;
    if (expr.includes('attribute_not_exists(PK)') && existing) return false;
    if (expr.includes('attribute_exists(PK)') && !existing) return false;
    if (expr.includes('#status = :pending') && existing?.status !== values[':pending']) return false;
    if (expr.includes('reservedQuantity = :zero') && existing?.reservedQuantity !== values[':zero']) return false;
    if (expr.includes('deliveredQuantity = :zero') && existing?.deliveredQuantity !== values[':zero']) return false;
    if (expr.includes('#ver = :expectedVersion') && existing?.version !== values[':expectedVersion']) return false;
    return true;
  };

  const applyUpdate = (existing, updateExpr, names = {}, values = {}) => {
    const next = clone(existing);
    const body = updateExpr.replace(/^SET\s+/, '');
    for (const part of body.split(',').map((s) => s.trim())) {
      const incMatch = part.match(/^(#\w+|\w+)\s*=\s*(#\w+|\w+)\s*\+\s*(:[\w]+)$/);
      if (incMatch) {
        const field = names[incMatch[1]] || incMatch[1];
        next[field] = (next[field] || 0) + values[incMatch[3]];
        continue;
      }
      const assignMatch = part.match(/^(#\w+|\w+)\s*=\s*(:[\w]+)$/);
      if (assignMatch) {
        const field = names[assignMatch[1]] || assignMatch[1];
        next[field] = clone(values[assignMatch[2]]);
      }
    }
    return next;
  };

  return {
    tables,
    async send(command) {
      const name = command.constructor?.name;
      const input = command.input;
      const t = getTable(input.TableName);

      if (name === 'PutCommand') {
        const k = keyOf(input.Item.PK, input.Item.SK);
        if (!checkCondition(t.get(k), input.ConditionExpression, input.ExpressionAttributeValues, input.ExpressionAttributeNames)) {
          const err = new Error('Conditional check failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        t.set(k, clone(input.Item));
        return {};
      }

      if (name === 'GetCommand') {
        return { Item: clone(t.get(keyOf(input.Key.PK, input.Key.SK))) };
      }

      if (name === 'DeleteCommand') {
        const k = keyOf(input.Key.PK, input.Key.SK);
        if (!checkCondition(t.get(k), input.ConditionExpression)) {
          const err = new Error('Conditional check failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        t.delete(k);
        return {};
      }

      if (name === 'UpdateCommand') {
        const k = keyOf(input.Key.PK, input.Key.SK);
        const existing = t.get(k);
        if (!checkCondition(existing, input.ConditionExpression, input.ExpressionAttributeValues, input.ExpressionAttributeNames)) {
          const err = new Error('Conditional check failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        const next = applyUpdate(existing, input.UpdateExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
        t.set(k, next);
        return { Attributes: clone(next) };
      }

      if (name === 'TransactWriteCommand') {
        for (const op of input.TransactItems) {
          const sub = op.Put || op.Update;
          const st = getTable(sub.TableName);
          const k = op.Put ? keyOf(sub.Item.PK, sub.Item.SK) : keyOf(sub.Key.PK, sub.Key.SK);
          if (!checkCondition(st.get(k), sub.ConditionExpression, sub.ExpressionAttributeValues, sub.ExpressionAttributeNames)) {
            const err = new Error('Transaction canceled');
            err.name = 'TransactionCanceledException';
            throw err;
          }
        }
        for (const op of input.TransactItems) {
          if (op.Put) {
            const st = getTable(op.Put.TableName);
            st.set(keyOf(op.Put.Item.PK, op.Put.Item.SK), clone(op.Put.Item));
          } else if (op.Update) {
            const st = getTable(op.Update.TableName);
            const k = keyOf(op.Update.Key.PK, op.Update.Key.SK);
            st.set(k, applyUpdate(st.get(k), op.Update.UpdateExpression, op.Update.ExpressionAttributeNames, op.Update.ExpressionAttributeValues));
          }
        }
        return {};
      }

      if (name === 'QueryCommand') {
        let items = [...t.values()];
        const vals = input.ExpressionAttributeValues || {};
        if (input.IndexName === 'GSI_DonorCreated') {
          items = items.filter((i) => i.donorId === vals[':donorId']);
        } else if (input.IndexName === 'GSI_StatusCategory') {
          const st = vals[':status'] || vals[':completed'];
          items = items.filter((i) => i.status === st);
          if (vals[':category']) items = items.filter((i) => i.category === vals[':category']);
        } else if (input.IndexName === 'GSI_CategoryStatus') {
          items = items.filter((i) => i.category === vals[':category']);
          if (vals[':status']) items = items.filter((i) => i.status === vals[':status']);
        } else {
          items = items.filter((i) => i.PK === vals[':pk']);
          if (vals[':prefix']) items = items.filter((i) => i.SK.startsWith(vals[':prefix']));
        }

        // Simulate 1-item pagination to prove LastEvaluatedKey looping works
        const start = input.ExclusiveStartKey?.__i ?? 0;
        const page = items.slice(start, start + 1);
        const hasMore = start + 1 < items.length;
        return {
          Items: page.map(clone),
          ...(hasMore ? { LastEvaluatedKey: { __i: start + 1 } } : {}),
        };
      }

      throw new Error(`Unsupported mock command: ${name}`);
    },
  };
};

describe('Stage 3C - DynamoDB Donation Repository Adapter & Seed (Isolated Mock)', () => {
  it('supports donation CRUD, exact inventory invariant, quantity-edit guards, and GSI pagination', async () => {
    const mockClient = createMockDocClient();
    const repo = createDonationDynamoDbRepository({
      getClient: () => mockClient,
      resolveDonationsTable: () => 'test_donations',
      resolveReferenceTable: () => 'test_reference',
      defaultCollectionPoint: DEFAULT_COLLECTION_POINT,
    });

    const d1 = await repo.createDonation({
      donorId: 'donor-1',
      title: 'Thermal Blankets',
      category: 'BLANKETS',
      quantity: 30,
      unit: 'blankets',
    });
    const d2 = await repo.createDonation({
      donorId: 'donor-1',
      title: 'Winter Jackets',
      category: 'JACKETS',
      quantity: 10,
      unit: 'jackets',
    });

    assert.equal(d1.availableQuantity, 30);
    assert.equal(d1.reservedQuantity, 0);
    assert.equal(d1.deliveredQuantity, 0);
    assert.equal(d1.version, 1);
    assert.equal(d1.PK, undefined);

    const byDonor = await repo.findDonationsByDonorId('donor-1');
    assert.equal(byDonor.length, 2);

    const byCat = await repo.findAllDonations({ status: 'PENDING', category: 'BLANKETS' });
    assert.equal(byCat.length, 1);
    assert.equal(byCat[0].donationId, d1.donationId);

    // Quantity edit succeeds with matching version on unreserved PENDING donation
    const edited = await repo.updateDonationById(
      d1.donationId,
      { quantity: 40 },
      { expectedVersion: 1 }
    );
    assert.equal(edited.quantity, 40);
    assert.equal(edited.availableQuantity, 40);
    assert.equal(edited.version, 2);

    // Stale version rejected with 409
    await assert.rejects(
      () => repo.updateDonationById(d1.donationId, { quantity: 50 }, { expectedVersion: 1 }),
      (err) => err.statusCode === 409 && err.code === 'DONATION_QUANTITY_EDIT_CONFLICT'
    );

    // Negative quantity rejected
    await assert.rejects(
      () => repo.updateDonationById(d2.donationId, { quantity: -5 }),
      (err) => err.statusCode === 400
    );
  });

  it('handles saved addresses (atomic default switch), matching, pickups, and explicit lookup guards', async () => {
    const mockClient = createMockDocClient();
    const repo = createDonationDynamoDbRepository({
      getClient: () => mockClient,
      resolveDonationsTable: () => 'test_donations',
      resolveReferenceTable: () => 'test_reference',
      defaultCollectionPoint: DEFAULT_COLLECTION_POINT,
    });

    const a1 = await repo.createSavedAddress({
      donorId: 'donor-1',
      label: 'Home',
      addressLine: '1 Main St',
      latitude: 40.71,
      longitude: -74.0,
      isDefault: true,
    });
    const a2 = await repo.createSavedAddress({
      donorId: 'donor-1',
      label: 'Office',
      addressLine: '2 Work Ave',
      latitude: 40.72,
      longitude: -74.01,
      isDefault: true,
    });

    const addrs = await repo.findSavedAddressesByDonorId('donor-1');
    assert.equal(addrs.length, 2);
    assert.equal(addrs[0].addressId, a2.addressId);
    assert.equal(addrs[0].isDefault, true);
    assert.equal(addrs[1].addressId, a1.addressId);
    assert.equal(addrs[1].isDefault, false);

    // Without donorId -> explicit 501 (no silent full-table scan)
    await assert.rejects(
      () => repo.findSavedAddressById(a1.addressId),
      (err) => err.statusCode === 501 && err.code === 'SAVED_ADDRESS_LOOKUP_REQUIRES_DONOR_ID'
    );

    const fetched = await repo.findSavedAddressById(a1.addressId, { donorId: 'donor-1' });
    assert.equal(fetched.label, 'Home');
    assert.equal(await repo.deleteSavedAddressById(a1.addressId, { donorId: 'donor-1' }), true);

    const act = await repo.createMatchingActivity({
      donorId: 'donor-1',
      donationId: 'don-1',
      donationTitle: 'Blankets',
      category: 'BLANKETS',
      quantity: 20,
      unit: 'blankets',
      status: 'MATCHED',
      reason: 'Matched',
    });
    const acts = await repo.findMatchingActivitiesByDonorId('donor-1');
    assert.equal(acts.length, 1);
    assert.equal((await repo.findMatchingActivityById(act.activityId, { donorId: 'donor-1' })).activityId, act.activityId);

    const pickup = await repo.createPickupRecord({
      donorId: 'donor-1',
      donationId: 'don-1',
      donationTitle: 'Blankets',
      category: 'BLANKETS',
      quantity: 20,
      unit: 'blankets',
      status: 'SCHEDULED',
      scheduledPickupAt: '2026-12-20T10:00:00.000Z',
    });
    const pickups = await repo.findPickupsByDonorId('donor-1');
    assert.equal(pickups.length, 1);
    const updatedPickup = await repo.updatePickupById(
      pickup.pickupId,
      { status: 'IN_TRANSIT' },
      { donationId: 'don-1' }
    );
    assert.equal(updatedPickup.status, 'IN_TRANSIT');

    // Global unscoped scans explicitly rejected
    await assert.rejects(() => repo.findAllMatchingActivities(), (e) => e.statusCode === 501);
    await assert.rejects(() => repo.findAllPickups(), (e) => e.statusCode === 501);
    await assert.rejects(() => repo.clearDonations(), /Refusing to execute reset helper/);
  });

  it('seeds reference data idempotently without overwriting existing records', async () => {
    const mockClient = createMockDocClient();
    const first = await seedReferenceData({
      collectionPoints: COLLECTION_POINTS,
      shelters: INITIAL_SHELTERS,
      shelterRequirements: INITIAL_SHELTER_REQUIREMENTS,
      getClient: () => mockClient,
      resolveTableName: () => 'test_reference',
    });
    assert.equal(
      first.createdCount,
      COLLECTION_POINTS.length + INITIAL_SHELTERS.length + INITIAL_SHELTER_REQUIREMENTS.length
    );
    assert.equal(first.skippedCount, 0);

    const second = await seedReferenceData({
      collectionPoints: COLLECTION_POINTS,
      shelters: INITIAL_SHELTERS,
      shelterRequirements: INITIAL_SHELTER_REQUIREMENTS,
      getClient: () => mockClient,
      resolveTableName: () => 'test_reference',
    });
    assert.equal(second.createdCount, 0);
    assert.equal(second.skippedCount, first.total);

    const repo = createDonationDynamoDbRepository({
      getClient: () => mockClient,
      resolveDonationsTable: () => 'test_donations',
      resolveReferenceTable: () => 'test_reference',
      knownCollectionPointIds: COLLECTION_POINTS.map((c) => c.id),
      knownShelterIds: INITIAL_SHELTERS.map((s) => s.shelterId),
    });
    assert.equal((await repo.findAllCollectionPoints()).length, COLLECTION_POINTS.length);
    assert.equal((await repo.findAllShelters()).length, INITIAL_SHELTERS.length);
    assert.ok((await repo.findOpenShelterRequirements({ category: 'BLANKETS' })).length >= 1);
  });
});
