import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { env } from './env.js';

let cachedClient = null;
let cachedDocClient = null;

/**
 * Resolves a full DynamoDB table name using the configured table prefix.
 *
 * @param {string} tableKey - Logical table suffix (e.g., 'users', 'donations').
 * @returns {string}
 */
export const getTableName = (tableKey) => {
  return `${env.dynamoDbTablePrefix}${tableKey}`;
};

/**
 * Lazily returns a singleton DynamoDBClient using the standard AWS credential
 * provider chain (no hardcoded credentials). Importing this module does not
 * initialize AWS clients or require credentials while STORAGE_BACKEND=memory.
 *
 * @param {object} [overrides]
 * @param {string} [overrides.region]
 * @param {string} [overrides.endpoint]
 * @returns {DynamoDBClient}
 */
export const getDynamoDbClient = (overrides = {}) => {
  const hasOverrides = Boolean(overrides.region || overrides.endpoint);
  if (!hasOverrides && cachedClient) {
    return cachedClient;
  }

  const clientConfig = {
    region: overrides.region || env.awsRegion,
  };

  const endpoint = overrides.endpoint ?? env.dynamoDbEndpoint;
  if (endpoint) {
    clientConfig.endpoint = endpoint;
  }

  const client = new DynamoDBClient(clientConfig);

  if (!hasOverrides) {
    cachedClient = client;
  }

  return client;
};

/**
 * Lazily returns a singleton DynamoDBDocumentClient wrapping DynamoDBClient.
 *
 * @param {object} [overrides]
 * @returns {DynamoDBDocumentClient}
 */
export const getDynamoDbDocumentClient = (overrides = {}) => {
  const hasOverrides = Boolean(overrides.region || overrides.endpoint);
  if (!hasOverrides && cachedDocClient) {
    return cachedDocClient;
  }

  const client = getDynamoDbClient(overrides);
  const docClient = DynamoDBDocumentClient.from(client, {
    marshallOptions: {
      removeUndefinedValues: true,
      convertClassInstanceToMap: false,
    },
    unmarshallOptions: {
      wrapNumbers: false,
    },
  });

  if (!hasOverrides) {
    cachedDocClient = docClient;
  }

  return docClient;
};

/**
 * Releases cached client instances (does not affect any AWS resources).
 */
export const resetDynamoDbClients = () => {
  if (cachedClient && typeof cachedClient.destroy === 'function') {
    cachedClient.destroy();
  }
  cachedDocClient = null;
  cachedClient = null;
};
