import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createShelterDynamoDbRepository } from '../src/repositories/dynamodb/shelter.dynamodb.repository.js';

const createMockDocClient = () => {
  const tables = new Map();
  const getTable = (name) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  };
  const keyOf = (pk, sk) => `${pk}::${sk}`;
  const clone = (v) => (v !== undefined ? structuredClone(v) : undefined);

  const checkCondition = (existing, expr, values = {}, names = {}) => {
    if (!expr) return true;
    if (expr.includes('attribute_not_exists(PK)') && existing) return false;
    if (expr.includes('attribute_exists(PK)') && !existing) return false;
    if (expr.includes('attribute_not_exists(volunteerId)') && existing?.volunteerId !== undefined) return false;
    if (expr.includes('availableQuantity >= :qty') && (existing?.availableQuantity ?? 0) < values[':qty']) return false;
    if (expr.includes('remainingToCommit >= :qty') && (existing?.remainingToCommit ?? 0) < values[':qty']) return false;
    if (expr.includes('committedQuantity >= :qty') && (existing?.committedQuantity ?? 0) < values[':qty']) return false;
    if (expr.includes('reservedQuantity >= :qty') && (existing?.reservedQuantity ?? 0) < values[':qty']) return false;
    if (expr.includes('#status = :confirmed') && existing?.status !== values[':confirmed']) return false;
    if (expr.includes('#status = :waiting') && existing?.status !== values[':waiting']) return false;
    if (expr.includes('#status IN (:waiting, :pendingVolunteer)')) {
      if (existing?.status !== values[':waiting'] && existing?.status !== values[':pendingVolunteer']) return false;
    }
    if (expr.includes('#ver = :expectedVersion') && existing?.version !== values[':expectedVersion']) return false;
    return true;
  };

  const applyUpdate = (existing, updateExpr, names = {}, values = {}) => {
    const next = clone(existing);
    const [setPart, removePart] = updateExpr.split(/\s+REMOVE\s+/);
    const body = setPart.replace(/^SET\s+/, '');
    const parts = body.split(/,(?![^()]*\))/).map((s) => s.trim());
    for (const part of parts) {
      let m = part.match(/^(#\w+|\w+)\s*=\s*list_append\(if_not_exists\((\w+),\s*(:\w+)\),\s*(:\w+)\)$/);
      if (m) {
        const field = names[m[1]] || m[1];
        const base = Array.isArray(next[m[2]]) ? next[m[2]] : values[m[3]];
        next[field] = [...clone(base), ...clone(values[m[4]])];
        continue;
      }
      m = part.match(/^(#\w+|\w+)\s*=\s*if_not_exists\((\w+),\s*(:\w+)\)$/);
      if (m) {
        const field = names[m[1]] || m[1];
        if (next[m[2]] === undefined) next[field] = clone(values[m[3]]);
        continue;
      }
      m = part.match(/^(#\w+|\w+)\s*=\s*(#\w+|\w+)\s*([+-])\s*(:\w+)$/);
      if (m) {
        const field = names[m[1]] || m[1];
        const delta = m[3] === '+' ? values[m[4]] : -values[m[4]];
        next[field] = (next[field] || 0) + delta;
        continue;
      }
      m = part.match(/^(#\w+|\w+)\s*=\s*(:\w+)$/);
      if (m) {
        const field = names[m[1]] || m[1];
        next[field] = clone(values[m[2]]);
      }
    }
    if (removePart) {
      for (const f of removePart.split(',').map((s) => s.trim())) {
        delete next[f];
      }
    }
    return next;
  };

  return {
    tables,
    seedItem(tableName, item) {
      getTable(tableName).set(keyOf(item.PK, item.SK), clone(item));
    },
    getItem(tableName, pk, sk) {
      return clone(getTable(tableName).get(keyOf(pk, sk)));
    },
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
        const reasons = input.TransactItems.map(() => ({ Code: 'None' }));
        let failed = false;
        input.TransactItems.forEach((op, idx) => {
          const sub = op.Put || op.Update;
          const st = getTable(sub.TableName);
          const k = op.Put ? keyOf(sub.Item.PK, sub.Item.SK) : keyOf(sub.Key.PK, sub.Key.SK);
          if (!checkCondition(st.get(k), sub.ConditionExpression, sub.ExpressionAttributeValues, sub.ExpressionAttributeNames)) {
            reasons[idx] = { Code: 'ConditionalCheckFailed' };
            failed = true;
          }
        });
        if (failed) {
          const err = new Error('Transaction canceled');
          err.name = 'TransactionCanceledException';
          err.CancellationReasons = reasons;
          throw err;
        }
        for (const op of input.TransactItems) {
          if (op.Put) {
            getTable(op.Put.TableName).set(keyOf(op.Put.Item.PK, op.Put.Item.SK), clone(op.Put.Item));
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
        if (input.IndexName === 'GSI_ShelterCreated') {
          items = items.filter((i) => i.shelterId === vals[':shelterId']);
        } else if (input.IndexName === 'GSI_StatusPriority' || input.IndexName === 'GSI_StatusCreated' || input.IndexName === 'GSI_StatusCategory') {
          items = items.filter((i) => i.status === vals[':status']);
        } else if (input.IndexName === 'GSI_NotificationId') {
          items = items.filter((i) => i.notificationId === vals[':nid']);
        } else {
          items = items.filter((i) => i.PK === vals[':pk']);
          if (vals[':prefix']) items = items.filter((i) => i.SK.startsWith(vals[':prefix']));
        }
        // Simulate 1-item page pagination
        const start = input.ExclusiveStartKey?.__i ?? 0;
        const page = items.slice(start, start + 1);
        const hasMore = start + 1 < items.length;
        return { Items: page.map(clone), ...(hasMore ? { LastEvaluatedKey: { __i: start + 1 } } : {}) };
      }
      throw new Error(`Unsupported mock command: ${name}`);
    },
  };
};

describe('Stage 3D - DynamoDB Shelter Repository Adapter (Isolated Mock)', () => {
  const createRepo = (mock) =>
    createShelterDynamoDbRepository({
      getClient: () => mock,
      resolveRequestsTable: () => 't_requests',
      resolveClaimsDeliveriesTable: () => 't_claims',
      resolveDonationsTable: () => 't_donations',
      resolveNotificationsTable: () => 't_notifs',
    });

  it('creates requests idempotently, reserves stock atomically, blocks duplicates & oversell, and cancels atomically', async () => {
    const mock = createMockDocClient();
    const repo = createRepo(mock);

    mock.seedItem('t_donations', {
      PK: 'DONATION#don-1',
      SK: 'META',
      entityType: 'DONATION',
      donationId: 'don-1',
      status: 'RECEIVED',
      quantity: 50,
      availableQuantity: 50,
      reservedQuantity: 0,
      deliveredQuantity: 0,
      version: 1,
    });

    const req1 = await repo.createShelterRequestRecord({
      shelterId: 'sh-1',
      itemCategory: 'BLANKETS',
      itemName: 'Thermal Blankets',
      quantityRequired: 30,
      unit: 'blankets',
      requiredByDate: '2026-12-30',
      receivingLocation: { address: '1 Shelter Rd' },
      contactPerson: 'Sam',
      contactNumber: '555-0101',
      idempotencyKey: 'req-key-1',
    });
    const req1Dup = await repo.createShelterRequestRecord({
      shelterId: 'sh-1',
      itemCategory: 'BLANKETS',
      itemName: 'Thermal Blankets',
      quantityRequired: 30,
      unit: 'blankets',
      requiredByDate: '2026-12-30',
      receivingLocation: { address: '1 Shelter Rd' },
      contactPerson: 'Sam',
      contactNumber: '555-0101',
      idempotencyKey: 'req-key-1',
    });
    assert.equal(req1Dup.requestId, req1.requestId);
    assert.equal(req1.remainingToCommit, 30);

    // Reserve 20 of 50
    const res = await repo.reserveDonationStockAtomically({
      shelterId: 'sh-1',
      requestId: req1.requestId,
      donationId: 'don-1',
      quantity: 20,
      unit: 'blankets',
      itemCategory: 'BLANKETS',
      itemName: 'Thermal Blankets',
      idempotencyKey: 'claim-key-1',
    });
    assert.equal(res.availableStockAfterClaim, 30);
    assert.equal(res.request.committedQuantity, 20);
    assert.equal(res.request.remainingToCommit, 10);
    assert.equal(await repo.getReservedQuantityByDonationId('don-1'), 20);

    // Duplicate idempotent claim returns DUPLICATE_CLAIM without double-reserving
    const dup = await repo.reserveDonationStockAtomically({
      shelterId: 'sh-1',
      requestId: req1.requestId,
      donationId: 'don-1',
      quantity: 20,
      unit: 'blankets',
      itemCategory: 'BLANKETS',
      itemName: 'Thermal Blankets',
      idempotencyKey: 'claim-key-1',
    });
    assert.equal(dup.errorCode, 'DUPLICATE_CLAIM');
    assert.equal(dup.claim.claimId, res.claim.claimId);
    assert.equal(await repo.getReservedQuantityByDonationId('don-1'), 20);

    // Oversell blocked
    const oversell = await repo.reserveDonationStockAtomically({
      shelterId: 'sh-1',
      requestId: req1.requestId,
      donationId: 'don-1',
      quantity: 40,
      unit: 'blankets',
      itemCategory: 'BLANKETS',
      itemName: 'Thermal Blankets',
    });
    assert.equal(oversell.errorCode, 'INSUFFICIENT_STOCK');
    assert.equal(oversell.availableStock, 30);

    // Atomic cancel restores stock & request counters
    const cancelled = await repo.cancelClaimAtomically({
      claimId: res.claim.claimId,
      actorId: 'sh-1',
      reason: 'Need changed',
    });
    assert.equal(cancelled.claim.status, 'CANCELLED');
    assert.equal(cancelled.deliveryTask.status, 'CANCELLED');
    assert.equal(await repo.getReservedQuantityByDonationId('don-1'), 0);
    assert.equal((await repo.findShelterRequestById(req1.requestId)).remainingToCommit, 30);

    // Duplicate cancel rejected
    const dupCancel = await repo.cancelClaimAtomically({
      claimId: res.claim.claimId,
      actorId: 'sh-1',
    });
    assert.equal(dupCancel.errorCode, 'CLAIM_NOT_CANCELLABLE');
  });

  it('prevents double volunteer acceptance, handles notifications/locations/prefs, and blocks live reset', async () => {
    const mock = createMockDocClient();
    const repo = createRepo(mock);

    const task = await repo.createDeliveryTaskRecord({
      claimId: 'c-1',
      donationId: 'd-1',
      requestId: 'r-1',
      shelterId: 'sh-1',
      itemCategory: 'BLANKETS',
      itemName: 'Blankets',
      quantity: 10,
      unit: 'blankets',
      status: 'WAITING_VOLUNTEER',
      volunteerId: null,
      timeline: [],
    });

    const first = await repo.acceptDeliveryTaskAtomically({
      deliveryId: task.deliveryId,
      volunteerId: 'vol-1',
      volunteerName: 'Alex',
      route: { distanceKm: 5 },
      nextStatus: 'VOLUNTEER_ASSIGNED',
      note: 'Accepted',
    });
    assert.equal(first.deliveryTask.volunteerId, 'vol-1');

    const second = await repo.acceptDeliveryTaskAtomically({
      deliveryId: task.deliveryId,
      volunteerId: 'vol-2',
      volunteerName: 'Sam',
      route: { distanceKm: 6 },
      nextStatus: 'VOLUNTEER_ASSIGNED',
      note: 'Race attempt',
    });
    assert.equal(second.errorCode, 'ALREADY_ACCEPTED');

    const n1 = await repo.createShelterNotification({
      shelterId: 'sh-1',
      category: 'CLAIM',
      message: 'Claim confirmed',
    });
    const marked = await repo.markNotificationRead(n1.notificationId);
    assert.equal(marked.isRead, true);

    const l1 = await repo.createReceivingLocation({ shelterId: 'sh-1', label: 'A', address: '1 St', isDefault: true });
    const l2 = await repo.createReceivingLocation({ shelterId: 'sh-1', label: 'B', address: '2 St', isDefault: true });
    const locs = await repo.findReceivingLocationsByShelterId('sh-1');
    assert.equal(locs[0].locationId, l2.locationId);
    assert.equal(locs[1].isDefault, false);

    await assert.rejects(() => repo.findReceivingLocationById(l1.locationId), (e) => e.statusCode === 501);
    assert.equal((await repo.findReceivingLocationById(l1.locationId, { shelterId: 'sh-1' })).label, 'A');

    const prefs = await repo.upsertShelterPreferences('sh-1', { language: 'es' });
    assert.equal(prefs.language, 'es');

    await assert.rejects(() => repo.clearShelterData(), /Refusing to execute reset helper/);
  });
});
