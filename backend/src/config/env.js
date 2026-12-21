import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from backend root if present; in AWS Lambda, env vars are injected directly.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CORS_ORIGIN: z.string().min(1).default('*'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET environment variable is required'),
  JWT_EXPIRES_IN: z.string().min(1).default('1d'),
  OPENROUTESERVICE_API_KEY: z.string().optional().default(''),
  OPENROUTESERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  DEV_ADMIN_EMAIL: z.string().optional().default(''),
  DEV_ADMIN_PASSWORD: z.string().optional().default(''),
  DEV_ADMIN_NAME: z.string().optional().default(''),
  STORAGE_BACKEND: z.enum(['memory', 'dynamodb']).default('memory'),
  AWS_REGION: z.string().min(1).default('ap-southeast-2'),
  DYNAMODB_TABLE_PREFIX: z.string().min(1).default('frostcourier_'),
  DYNAMODB_ENDPOINT: z.string().optional().default(''),
  DOCUMENT_STORAGE_DIR: z.string().optional().default(''),
  S3_DOCUMENTS_BUCKET: z.string().optional().default(''),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const config = parsed.data;

export const env = Object.freeze({
  nodeEnv: config.NODE_ENV,
  port: config.PORT,
  corsOrigin: config.CORS_ORIGIN,
  jwtSecret: config.JWT_SECRET,
  jwtExpiresIn: config.JWT_EXPIRES_IN,
  openRouteServiceApiKey: config.OPENROUTESERVICE_API_KEY,
  openRouteServiceTimeoutMs: config.OPENROUTESERVICE_TIMEOUT_MS,
  devAdminEmail: config.DEV_ADMIN_EMAIL,
  devAdminPassword: config.DEV_ADMIN_PASSWORD,
  devAdminName: config.DEV_ADMIN_NAME,
  storageBackend: config.STORAGE_BACKEND,
  awsRegion: config.AWS_REGION,
  dynamoDbTablePrefix: config.DYNAMODB_TABLE_PREFIX,
  dynamoDbEndpoint: config.DYNAMODB_ENDPOINT,
  documentStorageDir: config.DOCUMENT_STORAGE_DIR,
  s3DocumentsBucket: config.S3_DOCUMENTS_BUCKET,
  isDynamoDbEnabled: config.STORAGE_BACKEND === 'dynamodb',
  isProduction: config.NODE_ENV === 'production',
  isDevelopment: config.NODE_ENV === 'development',
});
