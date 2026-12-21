import { env } from '../../config/env.js';

const INTERNAL_KEYS = new Set(['PK', 'SK', 'entityType']);

/**
 * Removes internal DynamoDB keys (`PK`, `SK`, `entityType`) before returning
 * domain objects to services/controllers so API shapes stay identical to memory mode.
 *
 * @template T
 * @param {object|null|undefined} item
 * @returns {T|null}
 */
export const stripKeys = (item) => {
  if (!item) return null;
  const result = {};
  for (const [key, value] of Object.entries(item)) {
    if (!INTERNAL_KEYS.has(key)) {
      result[key] = value;
    }
  }
  return result;
};

/**
 * Checks whether an AWS SDK error represents a ConditionalCheckFailedException.
 *
 * @param {any} error
 * @returns {boolean}
 */
export const isConditionalCheckFailed = (error) => {
  return error?.name === 'ConditionalCheckFailedException';
};

/**
 * Checks whether a TransactionCanceledException failed because of a condition check
 * on a specific item index (if provided) or any item in the transaction.
 *
 * @param {any} error
 * @param {number} [itemIndex]
 * @returns {boolean}
 */
export const isTransactionConditionFailed = (error, itemIndex) => {
  if (error?.name !== 'TransactionCanceledException') return false;
  const reasons = error?.CancellationReasons;
  if (!Array.isArray(reasons)) return false;
  if (typeof itemIndex === 'number') {
    return reasons[itemIndex]?.Code === 'ConditionalCheckFailed';
  }
  return reasons.some((reason) => reason?.Code === 'ConditionalCheckFailed');
};

/**
 * Guards test-reset helpers so they never wipe live AWS DynamoDB tables.
 *
 * @param {string} repositoryName
 */
export const assertSafeForDynamoDbReset = (repositoryName) => {
  const endpoint = env.dynamoDbEndpoint || '';
  const isLocalEndpoint =
    endpoint.startsWith('http://localhost') ||
    endpoint.startsWith('http://127.0.0.1');

  if (!isLocalEndpoint) {
    throw new Error(
      `Refusing to execute reset helper for "${repositoryName}" against live AWS DynamoDB. ` +
        'Test resets are restricted to STORAGE_BACKEND=memory or a local DYNAMODB_ENDPOINT.'
    );
  }
};

/**
 * Paginates a DynamoDB QueryCommand across all `LastEvaluatedKey` pages.
 * Optionally stops once `maxItems` items have been collected.
 *
 * @param {import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient} docClient
 * @param {object} QueryCommandClass
 * @param {object} params
 * @param {number} [maxItems]
 * @returns {Promise<object[]>}
 */
export const queryAllPages = async (
  docClient,
  QueryCommandClass,
  params,
  maxItems
) => {
  const items = [];
  let exclusiveStartKey = undefined;

  do {
    const response = await docClient.send(
      new QueryCommandClass({
        ...params,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      })
    );

    if (Array.isArray(response?.Items)) {
      items.push(...response.Items);
    }

    if (typeof maxItems === 'number' && items.length >= maxItems) {
      return items.slice(0, maxItems);
    }

    exclusiveStartKey = response?.LastEvaluatedKey;
  } while (exclusiveStartKey);

  return items;
};
