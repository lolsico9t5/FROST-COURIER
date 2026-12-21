import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createVolunteerDynamoDbRepository } from '../src/repositories/dynamodb/volunteer.dynamodb.repository.js';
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
    if (expr.includes('physicalCustodyStatus <> :heldByVol') && existing?.physicalCustodyStatus === values[':heldByVol']) return false;
    if (expr.includes('#status = :confirmed') && existing?.status !== values[':confirmed']) return false;
    const inMatch = expr.match(/#status IN \(([^)]+)\)/);
    if (inMatch) {
      const allowed = inMatch[1].split(',').map((token) => values[token.trim()]);
      if (!allowed.includes(existing?.status)) return false;
    }
    if (expr.includes('quantity = :origQty') && existing?.quantity !== values[':origQty']) return false;
    if (expr.includes('reservedQuantity >= :deliveredQty') && (existing?.reservedQuantity ?? 0) < values[':deliveredQty']) return false;
    if (expr.includes('committedQuantity >= :deliveredQty') && (existing?.committedQuantity ?? 0) < values[':deliveredQty']) return false;
    if (expr.includes('reservedQuantity >= :qty') && (existing?.reservedQuantity ?? 0) < values[':qty']) return false;
    if (expr.includes('committedQuantity >= :qty') && (existing?.committedQuantity ?? 0) < values[':qty']) return false;
    return true;
  };

  const applyUpdate = (existing, updateExpr, names = {}, values = {}) => {
    const next = clone(existing);
    const [setPart, removePart] = updateExpr.split(/\s+REMOVE\s+/);
    const body = setPart.replace(/^SET\s+/, '');
    for (const part of body.split(/,(?![^()]*\))/).map((s) => s.trim())) {
      let m = part.match(/^(#\w+|\w+)\s*=\s*list_append\(if_not_exists\((\w+),\s*(:\w+)\),\s*(:\w+)\)$/);
      if (m) {
        const field = names[m[1]] || m[1];
        const base = Array.isArray(next[m[2]]) ? next[m[2]] : values[m[3]];
        next[field] = [...clone(base), ...clone(values[m[4]])];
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
      for (const f of removePart.split(',').map((s) => s.trim())) delete next[f];
    }
    return next;
  };

  return {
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
        if (!checkCondition(t.get(k), input.ConditionExpression)) {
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
        if (input.IndexName === 'GSI_NotificationId') {
          items = items.filter((i) => i.notificationId === vals[':nid']);
        } else {
          items = items.filter((i) => i.PK === vals[':pk']);
          if (vals[':prefix']) items = items.filter((i) => i.SK.startsWith(vals[':prefix']));
        }
        items.sort((a, b) => (input.ScanIndexForward === false ? (a.SK < b.SK ? 1 : -1) : a.SK > b.SK ? 1 : -1));
        return { Items: items.map(clone) };
      }
      throw new Error(`Unsupported mock command: ${name}`);
    },
  };
};

describe('Stage 3E - Volunteer Adapter & Partial Delivery Lifecycle (Isolated Mock)', () => {
  it('manages volunteer settings, events, notifications, sparse lookup, and blocks live reset', async () => {
    const mock = createMockDocClient();
    const volRepo = createVolunteerDynamoDbRepository({
      getClient: () => mock,
      resolveSettingsTable: () => 't_vol_settings',
      resolveNotificationsTable: () => 't_notifs',
    });

    const defaults = await volRepo.findVolunteerSettings('vol-1');
    assert.equal(defaults.availability, 'AVAILABLE');
    assert.equal(defaults.maxTravelDistanceKm, 25);

    const updated = await volRepo.upsertVolunteerSettings('vol-1', {
      availability: 'UNAVAILABLE',
      preferredServiceAreas: ['Northside'],
      maxTravelDistanceKm: 15,
    });
    assert.equal(updated.availability, 'UNAVAILABLE');
    assert.deepEqual(updated.preferredServiceAreas, ['Northside']);

    const ev = await volRepo.createVolunteerEvent({
      volunteerId: 'vol-1',
      deliveryId: 'del-1',
      eventType: 'TASK_ACCEPTED',
      message: 'Accepted delivery',
    });
    const events = await volRepo.findVolunteerEventsByVolunteerId('vol-1');
    assert.equal(events.length, 1);
    assert.equal(events[0].eventId, ev.eventId);
    assert.equal(events[0].PK, undefined);

    const notif = await volRepo.createVolunteerNotification({
      volunteerId: 'vol-1',
      category: 'TASK_ACCEPTED',
      message: 'Head to collection point',
      relatedDeliveryId: 'del-1',
    });
    assert.equal((await volRepo.findVolunteerNotificationById(notif.notificationId)).isRead, false);
    const read = await volRepo.markVolunteerNotificationReadById(notif.notificationId);
    assert.equal(read.isRead, true);

    await volRepo.createVolunteerNotification({
      volunteerId: 'vol-1',
      category: 'DELIVERY_UPDATE',
      message: 'Second unread',
      relatedDeliveryId: 'del-2',
    });
    const filteredCat = await volRepo.findVolunteerNotificationsById('vol-1', { category: 'DELIVERY_UPDATE' });
    assert.equal(filteredCat.length, 1);
    const filteredUnread = await volRepo.findVolunteerNotificationsById('vol-1', { unreadOnly: true });
    assert.equal(filteredUnread.length, 1);
    const markedCount = await volRepo.markAllVolunteerNotificationsReadById('vol-1');
    assert.equal(markedCount, 1);
    assert.equal((await volRepo.findVolunteerNotificationsById('vol-1', { unreadOnly: true })).length, 0);

    await assert.rejects(() => volRepo.clearVolunteerData(), /Refusing to execute reset helper/);
  });

  it('Case A (HELD_BY_VOLUNTEER): splits 30 -> 20 delivered + 10 REROUTE_PENDING, preserves volunteer, blocks duplicate & unassign', async () => {
    const mock = createMockDocClient();
    const shelterRepo = createShelterDynamoDbRepository({
      getClient: () => mock,
      resolveRequestsTable: () => 't_requests',
      resolveClaimsDeliveriesTable: () => 't_claims',
      resolveDonationsTable: () => 't_donations',
      resolveNotificationsTable: () => 't_notifs',
    });

    mock.seedItem('t_donations', {
      PK: 'DONATION#don-1', SK: 'META', entityType: 'DONATION',
      donationId: 'don-1', quantity: 50, availableQuantity: 20, reservedQuantity: 30, deliveredQuantity: 0, version: 1,
    });
    mock.seedItem('t_requests', {
      PK: 'REQ#req-1', SK: 'META', entityType: 'SHELTER_REQUEST',
      requestId: 'req-1', quantityRequired: 30, committedQuantity: 30, receivedQuantity: 0, remainingToCommit: 0, version: 1,
    });
    mock.seedItem('t_claims', {
      PK: 'CLAIM#c-1', SK: 'META', entityType: 'CLAIM',
      claimId: 'c-1', shelterId: 'sh-1', requestId: 'req-1', donationId: 'don-1', deliveryId: 'd-1',
      itemCategory: 'BLANKETS', itemName: 'Thermal', quantity: 30, unit: 'blankets', status: 'CONFIRMED',
    });
    mock.seedItem('t_claims', {
      PK: 'DELIVERY#d-1', SK: 'META', entityType: 'DELIVERY_TASK',
      deliveryId: 'd-1', claimId: 'c-1', shelterId: 'sh-1', requestId: 'req-1', donationId: 'don-1',
      itemCategory: 'BLANKETS', itemName: 'Thermal', quantity: 30, unit: 'blankets',
      volunteerId: 'vol-1', volunteerName: 'Alex', status: 'IN_TRANSIT', timeline: [],
    });

    const split = await shelterRepo.splitPartialDeliveryAtomically({
      claimId: 'c-1',
      deliveryId: 'd-1',
      originalQuantity: 30,
      deliveredQuantity: 20,
      hasPickedUp: true,
      actorId: 'vol-1',
      idempotencyKey: 'partial-key-1',
    });

    assert.equal(split.parentClaim.quantity, 20);
    assert.equal(split.parentClaim.status, 'COMPLETED');
    assert.equal(split.parentDelivery.quantity, 20);
    assert.equal(split.parentDelivery.status, 'DELIVERED');

    // Child keeps volunteer & custody as REROUTE_PENDING / HELD_BY_VOLUNTEER
    assert.equal(split.childClaim.parentClaimId, 'c-1');
    assert.equal(split.childClaim.quantity, 10);
    assert.equal(split.childDelivery.status, 'REROUTE_PENDING');
    assert.equal(split.childDelivery.physicalCustodyStatus, 'HELD_BY_VOLUNTEER');
    assert.equal(split.childDelivery.volunteerId, 'vol-1');

    // Inventory conservation: 20 available + 10 reserved + 20 delivered === 50
    const don = mock.getItem('t_donations', 'DONATION#don-1', 'META');
    assert.equal(don.availableQuantity, 20);
    assert.equal(don.reservedQuantity, 10);
    assert.equal(don.deliveredQuantity, 20);

    // Request conservation: 20 received + 10 committed + 0 remaining === 30
    const req = mock.getItem('t_requests', 'REQ#req-1', 'META');
    assert.equal(req.receivedQuantity, 20);
    assert.equal(req.committedQuantity, 10);
    assert.equal(req.remainingToCommit, 0);

    // Duplicate partial split blocked via idempotency
    const dup = await shelterRepo.splitPartialDeliveryAtomically({
      claimId: 'c-1',
      deliveryId: 'd-1',
      originalQuantity: 30,
      deliveredQuantity: 20,
      hasPickedUp: true,
      actorId: 'vol-1',
      idempotencyKey: 'partial-key-1',
    });
    assert.equal(dup.errorCode, 'DUPLICATE_PARTIAL_DELIVERY');
    assert.equal(dup.childDeliveryId, split.childDelivery.deliveryId);

    // Cannot unassign volunteer while HELD_BY_VOLUNTEER
    await assert.rejects(
      () => shelterRepo.updateDeliveryTaskRecord(split.childDelivery.deliveryId, { volunteerId: null }),
      (err) => err.statusCode === 409 && err.code === 'CANNOT_UNASSIGN_WHILE_IN_CUSTODY'
    );
  });

  it('Case B (AT_COLLECTION_POINT): unpicked child omits volunteerId (sparse GSI) and allows cancellation', async () => {
    const mock = createMockDocClient();
    const shelterRepo = createShelterDynamoDbRepository({
      getClient: () => mock,
      resolveRequestsTable: () => 't_requests',
      resolveClaimsDeliveriesTable: () => 't_claims',
      resolveDonationsTable: () => 't_donations',
      resolveNotificationsTable: () => 't_notifs',
    });

    mock.seedItem('t_donations', {
      PK: 'DONATION#don-2', SK: 'META', entityType: 'DONATION',
      donationId: 'don-2', quantity: 30, availableQuantity: 0, reservedQuantity: 30, deliveredQuantity: 0, version: 1,
    });
    mock.seedItem('t_requests', {
      PK: 'REQ#req-2', SK: 'META', entityType: 'SHELTER_REQUEST',
      requestId: 'req-2', quantityRequired: 30, committedQuantity: 30, receivedQuantity: 0, remainingToCommit: 0, version: 1,
    });
    mock.seedItem('t_claims', {
      PK: 'CLAIM#c-2', SK: 'META', entityType: 'CLAIM',
      claimId: 'c-2', shelterId: 'sh-1', requestId: 'req-2', donationId: 'don-2', deliveryId: 'd-2',
      itemCategory: 'BLANKETS', itemName: 'Thermal', quantity: 30, unit: 'blankets', status: 'CONFIRMED',
    });
    mock.seedItem('t_claims', {
      PK: 'DELIVERY#d-2', SK: 'META', entityType: 'DELIVERY_TASK',
      deliveryId: 'd-2', claimId: 'c-2', shelterId: 'sh-1', requestId: 'req-2', donationId: 'don-2',
      itemCategory: 'BLANKETS', itemName: 'Thermal', quantity: 30, unit: 'blankets',
      status: 'WAITING_VOLUNTEER', timeline: [],
    });

    const split = await shelterRepo.splitPartialDeliveryAtomically({
      claimId: 'c-2',
      deliveryId: 'd-2',
      originalQuantity: 30,
      deliveredQuantity: 20,
      hasPickedUp: false,
      actorId: 'sh-1',
    });

    const rawChild = mock.getItem('t_claims', `DELIVERY#${split.childDelivery.deliveryId}`, 'META');
    assert.equal(rawChild.status, 'PENDING_VOLUNTEER');
    assert.equal(rawChild.physicalCustodyStatus, 'AT_COLLECTION_POINT');
    assert.equal('volunteerId' in rawChild, false); // Sparse GSI hygiene

    // Unpicked PENDING_VOLUNTEER child can be accepted via acceptDeliveryTaskAtomically
    const accepted = await shelterRepo.acceptDeliveryTaskAtomically({
      deliveryId: split.childDelivery.deliveryId,
      volunteerId: 'vol-99',
      volunteerName: 'Taylor',
      route: { distanceKm: 4 },
      nextStatus: 'VOLUNTEER_ASSIGNED',
      note: 'Accepted child task',
    });
    assert.equal(accepted.deliveryTask.volunteerId, 'vol-99');

    // Cancellation now fails because volunteer is assigned
    const blockedCancel = await shelterRepo.cancelClaimAtomically({
      claimId: split.childClaim.claimId,
      actorId: 'sh-1',
    });
    assert.equal(blockedCancel.errorCode, 'DELIVERY_ALREADY_STARTED');
  });

  it('validates invalid split quantities, missing volunteer custody, different idempotency keys, and all allowed parent statuses', async () => {
    const mock = createMockDocClient();
    const shelterRepo = createShelterDynamoDbRepository({
      getClient: () => mock,
      resolveRequestsTable: () => 't_requests',
      resolveClaimsDeliveriesTable: () => 't_claims',
      resolveDonationsTable: () => 't_donations',
      resolveNotificationsTable: () => 't_notifs',
    });

    // Invalid quantities
    assert.equal((await shelterRepo.splitPartialDeliveryAtomically({
      claimId: 'x', deliveryId: 'y', originalQuantity: 10, deliveredQuantity: 0, hasPickedUp: false, actorId: 'a',
    })).errorCode, 'INVALID_SPLIT_QUANTITIES');
    assert.equal((await shelterRepo.splitPartialDeliveryAtomically({
      claimId: 'x', deliveryId: 'y', originalQuantity: 10, deliveredQuantity: 10, hasPickedUp: false, actorId: 'a',
    })).errorCode, 'INVALID_SPLIT_QUANTITIES');

    // Missing volunteerId with hasPickedUp=true
    mock.seedItem('t_claims', { PK: 'CLAIM#cm', SK: 'META', entityType: 'CLAIM', claimId: 'cm', quantity: 10, status: 'CONFIRMED', donationId: 'dm', requestId: 'rm' });
    mock.seedItem('t_claims', { PK: 'DELIVERY#dm', SK: 'META', entityType: 'DELIVERY_TASK', deliveryId: 'dm', claimId: 'cm', quantity: 10, status: 'PICKED_UP', timeline: [] });
    const missingVol = await shelterRepo.splitPartialDeliveryAtomically({
      claimId: 'cm', deliveryId: 'dm', originalQuantity: 10, deliveredQuantity: 4, hasPickedUp: true, actorId: 'vol-x',
    });
    assert.equal(missingVol.errorCode, 'MISSING_VOLUNTEER_FOR_CUSTODY');

    // Legitimate parent statuses when hasPickedUp=true: PICKED_UP, IN_TRANSIT, REROUTED
    for (const [idx, st] of ['PICKED_UP', 'IN_TRANSIT', 'REROUTED'].entries()) {
      const id = `s${idx}`;
      mock.seedItem('t_donations', { PK: `DONATION#${id}`, SK: 'META', entityType: 'DONATION', donationId: id, quantity: 20, availableQuantity: 0, reservedQuantity: 20, deliveredQuantity: 0, version: 1 });
      mock.seedItem('t_requests', { PK: `REQ#${id}`, SK: 'META', entityType: 'SHELTER_REQUEST', requestId: id, quantityRequired: 20, committedQuantity: 20, receivedQuantity: 0, remainingToCommit: 0, version: 1 });
      mock.seedItem('t_claims', { PK: `CLAIM#${id}`, SK: 'META', entityType: 'CLAIM', claimId: id, shelterId: 'sh-1', requestId: id, donationId: id, deliveryId: id, itemCategory: 'BLANKETS', itemName: 'B', quantity: 20, unit: 'blankets', status: 'CONFIRMED' });
      mock.seedItem('t_claims', { PK: `DELIVERY#${id}`, SK: 'META', entityType: 'DELIVERY_TASK', deliveryId: id, claimId: id, shelterId: 'sh-1', requestId: id, donationId: id, itemCategory: 'BLANKETS', itemName: 'B', quantity: 20, unit: 'blankets', volunteerId: 'vol-1', volunteerName: 'A', status: st, timeline: [] });

      const ok = await shelterRepo.splitPartialDeliveryAtomically({
        claimId: id, deliveryId: id, originalQuantity: 20, deliveredQuantity: 12, hasPickedUp: true, actorId: 'vol-1', idempotencyKey: `k1-${id}`,
      });
      assert.equal(ok.childDelivery.status, 'REROUTE_PENDING');

      // Different idempotency key on already-split delivery must still fail cleanly
      const diffKey = await shelterRepo.splitPartialDeliveryAtomically({
        claimId: id, deliveryId: id, originalQuantity: 20, deliveredQuantity: 12, hasPickedUp: true, actorId: 'vol-1', idempotencyKey: `k2-${id}`,
      });
      assert.equal(diffKey.errorCode, 'PARTIAL_DELIVERY_CONFLICT');
    }

    // Cancellation blocked when physicalCustodyStatus is HELD_BY_VOLUNTEER
    mock.seedItem('t_claims', { PK: 'CLAIM#ch', SK: 'META', entityType: 'CLAIM', claimId: 'ch', deliveryId: 'dh', donationId: 'dnh', requestId: 'rqh', quantity: 5, status: 'CONFIRMED' });
    mock.seedItem('t_claims', { PK: 'DELIVERY#dh', SK: 'META', entityType: 'DELIVERY_TASK', deliveryId: 'dh', claimId: 'ch', status: 'REROUTE_PENDING', physicalCustodyStatus: 'HELD_BY_VOLUNTEER', volunteerId: 'vol-1', timeline: [] });
    const heldCancel = await shelterRepo.cancelClaimAtomically({ claimId: 'ch', actorId: 'sh-1' });
    assert.equal(heldCancel.errorCode, 'DELIVERY_ALREADY_STARTED');
  });
});
