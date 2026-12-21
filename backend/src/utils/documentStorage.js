import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from './apiResponse.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STORAGE_DIR = path.resolve(__dirname, '../../.data/private-documents');

const getStorageRootDir = () =>
  env.documentStorageDir ? path.resolve(env.documentStorageDir) : DEFAULT_STORAGE_DIR;

const resolveSafeStoragePath = (storageKey) => {
  const root = getStorageRootDir();
  const normalizedKey = String(storageKey || '').replace(/^\/+/, '');
  const fullPath = path.resolve(root, normalizedKey);
  if (!fullPath.startsWith(root + path.sep)) {
    throw new ApiError(400, 'Invalid document storage key');
  }
  return fullPath;
};

export const MIN_DOCUMENT_BYTES = 20 * 1024; // 20 KB
export const MAX_DOCUMENT_BYTES = 50 * 1024; // 50 KB

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);

const EXTENSION_MIME_TYPES = Object.freeze({
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
});

/**
 * Verifies actual file signature (magic bytes) to prevent spoofed extensions.
 */
const matchesFileSignature = (buffer, extension) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return false;
  }

  if (extension === '.pdf') {
    // %PDF-
    return (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46 &&
      buffer[4] === 0x2d
    );
  }

  if (extension === '.png') {
    // 89 50 4E 47 0D 0A 1A 0A
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (extension === '.jpg' || extension === '.jpeg') {
    // FF D8 FF
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  return false;
};

/**
 * Validates verification document extension, byte size (20 KB - 50 KB), and file content signature.
 */
export const validateVerificationDocument = ({ originalFileName, contentBase64 }) => {
  if (!originalFileName || typeof originalFileName !== 'string') {
    throw new ApiError(400, 'Verification document file name is required');
  }

  if (!contentBase64 || typeof contentBase64 !== 'string') {
    throw new ApiError(400, 'Verification document content is required');
  }

  const sanitizedName = path.basename(originalFileName.trim());
  const extension = path.extname(sanitizedName).toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new ApiError(
      400,
      `Unsupported document format. Permitted extensions: ${[...ALLOWED_EXTENSIONS].join(', ')}`
    );
  }

  const base64Payload = contentBase64.includes(',')
    ? contentBase64.split(',').pop().trim()
    : contentBase64.trim();

  if (!base64Payload || !/^[A-Za-z0-9+/=]+$/.test(base64Payload)) {
    throw new ApiError(400, 'Invalid base64 document content');
  }

  const buffer = Buffer.from(base64Payload, 'base64');

  if (buffer.length < MIN_DOCUMENT_BYTES) {
    throw new ApiError(
      400,
      `Document file size must be at least 20 KB (${MIN_DOCUMENT_BYTES} bytes). Received ${buffer.length} bytes.`
    );
  }

  if (buffer.length > MAX_DOCUMENT_BYTES) {
    throw new ApiError(
      400,
      `Document file size must not exceed 50 KB (${MAX_DOCUMENT_BYTES} bytes). Received ${buffer.length} bytes.`
    );
  }

  if (!matchesFileSignature(buffer, extension)) {
    throw new ApiError(
      400,
      `Document content does not match the declared ${extension} file format`
    );
  }

  return {
    buffer,
    originalFileName: sanitizedName,
    extension,
    mimeType: EXTENSION_MIME_TYPES[extension],
    sizeBytes: buffer.length,
  };
};

/**
 * Persistent local private document storage adapter.
 * Stores encrypted/private binary objects outside public static roots so files
 * survive backend restarts. S3 integration can swap into this same interface
 * when @aws-sdk/client-s3 and S3_DOCUMENTS_BUCKET are configured.
 */
const testCreatedKeys = new Set();

export const storePrivateDocument = async ({
  userId,
  originalFileName,
  contentBase64,
}) => {
  const validated = validateVerificationDocument({
    originalFileName,
    contentBase64,
  });

  const documentId = randomUUID();
  const safeUserId = String(userId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
  const storageKey = `verification-docs/${safeUserId}/${documentId}${validated.extension}`;
  const uploadedAt = new Date().toISOString();
  const filePath = resolveSafeStoragePath(storageKey);

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, validated.buffer);

  if (env.nodeEnv === 'test') {
    testCreatedKeys.add(storageKey);
  }

  // Return safe metadata only (never expose private paths or public URLs)
  return {
    documentId,
    storageKey,
    originalFileName: validated.originalFileName,
    mimeType: validated.mimeType,
    extension: validated.extension,
    sizeBytes: validated.sizeBytes,
    uploadedAt,
  };
};

export const retrievePrivateDocument = async (storageKey) => {
  if (!storageKey) return null;
  try {
    const filePath = resolveSafeStoragePath(storageKey);
    const buffer = await fs.readFile(filePath);
    return {
      storageKey,
      buffer,
    };
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
};

export const deletePrivateDocument = async (storageKey) => {
  if (!storageKey) return false;
  try {
    const filePath = resolveSafeStoragePath(storageKey);
    await fs.unlink(filePath);
    testCreatedKeys.delete(storageKey);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
};

export const clearPrivateDocuments = async () => {
  const keys = [...testCreatedKeys];
  testCreatedKeys.clear();
  await Promise.all(keys.map((key) => deletePrivateDocument(key).catch(() => false)));
};

/**
 * Strips internal storageKey before returning metadata in API responses.
 */
export const sanitizeDocumentMetadata = (doc) => {
  if (!doc) return null;
  const { storageKey: _hidden, ...safeMetadata } = doc;
  return safeMetadata;
};
