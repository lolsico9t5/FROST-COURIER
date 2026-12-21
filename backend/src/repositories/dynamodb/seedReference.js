import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamoDbDocumentClient, getTableName } from '../../config/dynamodb.js';
import { isConditionalCheckFailed } from './itemHelpers.js';

/**
 * Idempotently seeds static reference catalog items (collection points,
 * initial shelters, and initial shelter requirements) into `frostcourier_reference`.
 *
 * - Uses `ConditionExpression: attribute_not_exists(PK)` so existing records
 *   are NEVER overwritten or deleted.
 * - Never auto-runs on server startup. Invoke explicitly via CLI or test.
 *
 * @param {object} options
 * @param {Array<object>} options.collectionPoints
 * @param {Array<object>} options.shelters
 * @param {Array<object>} [options.shelterRequirements]
 * @param {() => import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient} [options.getClient]
 * @param {() => string} [options.resolveTableName]
 */
export const seedReferenceData = async ({
  collectionPoints = [],
  shelters = [],
  shelterRequirements = [],
  getClient = getDynamoDbDocumentClient,
  resolveTableName = () => getTableName('reference'),
} = {}) => {
  const client = getClient();
  const tableName = resolveTableName();

  const items = [
    ...collectionPoints.map((cp) => ({
      PK: `CP#${cp.id}`,
      SK: 'META',
      entityType: 'COLLECTION_POINT',
      ...cp,
      acceptedCategories: [...(cp.acceptedCategories || [])],
    })),
    ...shelters.map((shelter) => ({
      PK: `SHELTER#${shelter.shelterId}`,
      SK: 'META',
      entityType: 'SHELTER_META',
      ...shelter,
    })),
    ...shelterRequirements.map((req) => ({
      PK: `REQ#${req.requirementId}`,
      SK: 'META',
      entityType: 'SHELTER_REQUIREMENT',
      ...req,
    })),
  ];

  const created = [];
  const skipped = [];

  for (const item of items) {
    try {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(PK)',
        })
      );
      created.push(item.PK);
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        skipped.push(item.PK);
      } else {
        throw error;
      }
    }
  }

  return {
    tableName,
    total: items.length,
    createdCount: created.length,
    skippedCount: skipped.length,
    created,
    skipped,
  };
};

// Explicit CLI entry point: `node src/repositories/dynamodb/seedReference.js`
const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const {
    COLLECTION_POINTS,
    INITIAL_SHELTERS,
    INITIAL_SHELTER_REQUIREMENTS,
  } = await import('../donation.repository.js');

  const result = await seedReferenceData({
    collectionPoints: COLLECTION_POINTS,
    shelters: INITIAL_SHELTERS,
    shelterRequirements: INITIAL_SHELTER_REQUIREMENTS,
  });
  console.log(JSON.stringify(result, null, 2));
}
