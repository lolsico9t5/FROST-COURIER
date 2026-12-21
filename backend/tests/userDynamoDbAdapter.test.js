import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createUserDynamoDbRepository } from '../src/repositories/dynamodb/user.dynamodb.repository.js';

/**
 * Minimal in-memory DynamoDB DocumentClient mock strictly for unit-testing
 * `user.dynamodb.repository.js` without touching AWS.
 */
const createMockDocClient = () => {
  const items = new Map(); // `${PK}::${SK}` -> item
  const sentCommands = [];

  const keyOf = (pk, sk) => `${pk}::${sk}`;

  const clone = (obj) => (obj ? structuredClone(obj) : undefined);

  const client = {
    sentCommands,
    async send(command) {
      const name = command.constructor?.name;
      const input = command.input;
      sentCommands.push({ name, input: clone(input) });

      if (name === 'TransactWriteCommand') {
        // First pass: check conditions
        const reasons = input.TransactItems.map(() => ({ Code: 'None' }));
        let hasFailure = false;
        input.TransactItems.forEach((op, idx) => {
          if (op.Put) {
            const k = keyOf(op.Put.Item.PK, op.Put.Item.SK);
            if (
              op.Put.ConditionExpression === 'attribute_not_exists(PK)' &&
              items.has(k)
            ) {
              reasons[idx] = { Code: 'ConditionalCheckFailed' };
              hasFailure = true;
            }
          }
        });
        if (hasFailure) {
          const err = new Error('Transaction canceled');
          err.name = 'TransactionCanceledException';
          err.CancellationReasons = reasons;
          throw err;
        }
        // Second pass: commit
        for (const op of input.TransactItems) {
          if (op.Put) {
            items.set(keyOf(op.Put.Item.PK, op.Put.Item.SK), clone(op.Put.Item));
          }
        }
        return {};
      }

      if (name === 'GetCommand') {
        const found = items.get(keyOf(input.Key.PK, input.Key.SK));
        return { Item: clone(found) };
      }

      if (name === 'PutCommand') {
        items.set(keyOf(input.Item.PK, input.Item.SK), clone(input.Item));
        return {};
      }

      if (name === 'UpdateCommand') {
        const k = keyOf(input.Key.PK, input.Key.SK);
        const existing = items.get(k);
        if (!existing) {
          const err = new Error('Conditional check failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        if (
          input.ConditionExpression?.includes('approvalStatus = :expectedApprovalStatus') &&
          existing.approvalStatus !== input.ExpressionAttributeValues[':expectedApprovalStatus']
        ) {
          const err = new Error('Conditional check failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        const next = clone(existing);
        for (const [alias, realKey] of Object.entries(input.ExpressionAttributeNames || {})) {
          const valKey = alias.replace('#', ':');
          if (Object.hasOwn(input.ExpressionAttributeValues || {}, valKey)) {
            next[realKey] = clone(input.ExpressionAttributeValues[valKey]);
          }
        }
        items.set(k, next);
        return { Attributes: clone(next) };
      }

      if (name === 'QueryCommand') {
        let matched = [...items.values()];
        if (input.IndexName === 'GSI_RoleCreated') {
          const role = input.ExpressionAttributeValues[':role'];
          matched = matched.filter((i) => i.role === role);
          matched.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
        } else if (input.IndexName === 'GSI_ApprovalCreated') {
          const approvalStatus = input.ExpressionAttributeValues[':approvalStatus'];
          matched = matched.filter((i) => i.approvalStatus === approvalStatus);
          matched.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
        } else {
          const pk = input.ExpressionAttributeValues[':pk'];
          matched = matched.filter((i) => i.PK === pk);
          matched.sort((a, b) =>
            input.ScanIndexForward === false
              ? a.SK < b.SK ? 1 : -1
              : a.SK > b.SK ? 1 : -1
          );
        }

        // Simulate pagination with page size 1 when ExclusiveStartKey/Limit test triggers
        const startIdx = input.ExclusiveStartKey?.__idx ?? 0;
        const pageSize = input.Limit ?? matched.length;
        const slice = matched.slice(startIdx, startIdx + pageSize);
        const hasMore = startIdx + pageSize < matched.length;

        return {
          Items: slice.map(clone),
          ...(hasMore ? { LastEvaluatedKey: { __idx: startIdx + pageSize } } : {}),
        };
      }

      throw new Error(`Unsupported mock command: ${name}`);
    },
  };

  return client;
};

describe('Stage 3B - DynamoDB User Repository Adapter (Isolated Mock)', () => {
  it('creates user + email lock transactionally, strips internal keys, and rejects duplicate email', async () => {
    const mockClient = createMockDocClient();
    const repo = createUserDynamoDbRepository(() => mockClient, () => 'test_users');

    const created = await repo.createUser({
      fullName: 'Alice Donor',
      email: 'Alice@Example.com',
      passwordHash: '$2b$10$mockhash',
      role: 'DONOR',
      phone: '555-0100',
    });

    assert.equal(created.email, 'alice@example.com');
    assert.equal(created.role, 'DONOR');
    assert.equal(created.PK, undefined);
    assert.equal(created.SK, undefined);
    assert.equal(created.entityType, undefined);

    await assert.rejects(
      () =>
        repo.createUser({
          fullName: 'Alice Duplicate',
          email: 'alice@example.com',
          passwordHash: '$2b$10$mockhash2',
          role: 'DONOR',
        }),
      (err) => err.statusCode === 409 && err.code === 'EMAIL_ALREADY_EXISTS'
    );

    const byEmail = await repo.findUserByEmail('ALICE@example.com');
    assert.equal(byEmail.userId, created.userId);
    const byId = await repo.findUserById(created.userId);
    assert.equal(byId.email, 'alice@example.com');
  });

  it('supports GSI queries, updates, conditional approval guard, and immutable role/userId', async () => {
    const mockClient = createMockDocClient();
    const repo = createUserDynamoDbRepository(() => mockClient, () => 'test_users');

    const shelter = await repo.createUser({
      fullName: 'Warm Shelter',
      email: 'shelter@example.com',
      passwordHash: '$2b$10$mockhash',
      role: 'SHELTER',
    });

    const pending = await repo.findAllUsers({ approvalStatus: 'PENDING' });
    assert.equal(pending.length, 1);
    assert.equal(pending[0].userId, shelter.userId);

    const byRole = await repo.findAllUsers({ role: 'SHELTER', search: 'warm' });
    assert.equal(byRole.length, 1);

    const updated = await repo.updateUserById(shelter.userId, {
      fullName: 'Warm Shelter Updated',
      role: 'ADMIN', // must stay immutable
      userId: 'hacked-id', // must stay immutable
    });
    assert.equal(updated.fullName, 'Warm Shelter Updated');
    assert.equal(updated.role, 'SHELTER');
    assert.equal(updated.userId, shelter.userId);

    const approved = await repo.updateUserAdminFields(
      shelter.userId,
      { approvalStatus: 'APPROVED', approvedBy: 'admin-1' },
      { expectedApprovalStatus: 'PENDING' }
    );
    assert.equal(approved.approvalStatus, 'APPROVED');

    await assert.rejects(
      () =>
        repo.updateUserAdminFields(
          shelter.userId,
          { approvalStatus: 'REJECTED' },
          { expectedApprovalStatus: 'PENDING' }
        ),
      (err) => err.statusCode === 409 && err.code === 'INVALID_APPROVAL_STATE'
    );

    const missing = await repo.updateUserById('non-existent', { fullName: 'Ghost' });
    assert.equal(missing, null);
  });

  it('records sign-in events, scoped audit logs, rejects unscoped audit logs, and blocks reset', async () => {
    const mockClient = createMockDocClient();
    const repo = createUserDynamoDbRepository(() => mockClient, () => 'test_users');

    const e1 = await repo.recordSignInEvent({
      email: 'User@Example.com',
      accountType: 'DONOR',
      loginStatus: 'SUCCESS',
    });
    await new Promise((resolve) => setTimeout(resolve, 2));
    const e2 = await repo.recordSignInEvent({
      email: 'User@Example.com',
      accountType: 'DONOR',
      loginStatus: 'FAILED',
    });

    const events = await repo.findRecentSignInEvents({ limit: 2 });
    assert.equal(events.length, 2);
    assert.equal(events[0].eventId, e2.eventId);
    assert.equal(events[1].eventId, e1.eventId);
    assert.equal(events[0].PK, undefined);

    const log = await repo.createAuditLog({
      adminId: 'admin-1',
      targetUserId: 'user-1',
      action: 'APPROVE_USER',
      previousStatus: 'PENDING',
      newStatus: 'APPROVED',
    });
    const scopedLogs = await repo.findAuditLogs({ targetUserId: 'user-1', limit: 10 });
    assert.equal(scopedLogs.length, 1);
    assert.equal(scopedLogs[0].auditId, log.auditId);

    await assert.rejects(
      () => repo.findAuditLogs({ limit: 10 }),
      (err) => err.code === 'AUDIT_LOG_GLOBAL_QUERY_UNSUPPORTED' && err.statusCode === 501
    );

    await assert.rejects(
      () => repo.clearUsers(),
      /Refusing to execute reset helper/
    );
  });
});
