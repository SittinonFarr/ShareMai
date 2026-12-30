import { DEFAULT_TRASH_RETENTION_MINUTES } from '../common/constants';

export type StorageDriver = 'local' | 'gcs';

export interface DatabaseEnvConfig {
  DB_HOST: string;
  DB_PORT: number;
  DB_USERNAME: string;
  DB_PASSWORD: string;
  DB_NAME: string;
  DB_SOCKET_PATH: string;
}

export interface EnvConfig extends DatabaseEnvConfig {
  NODE_ENV: string;
  PORT: number;
  STORAGE_DRIVER: StorageDriver;
  LOCAL_STORAGE_DIR: string;
  GCS_BUCKET_NAME: string;
  JWT_SECRET: string;
  CLEANUP_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  FRONTEND_ORIGIN: string;
  PUBLIC_API_URL: string;
  ENABLE_LOCAL_CRON: boolean;
  TRASH_RETENTION_MINUTES: number;
}

function readString(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  return typeof value === 'string' ? value.trim() : '';
}

function requireString(raw: Record<string, unknown>, key: string): string {
  const value = readString(raw, key);
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function parsePort(
  raw: Record<string, unknown>,
  key: string,
  defaultPort: number,
): number {
  const value = readString(raw, key);
  if (!value) {
    return defaultPort;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`Invalid port number for ${key}: "${value}"`);
  }
  const parsed = Number(value);
  if (parsed < 1 || parsed > 65535) {
    throw new Error(`Port ${key} out of range (1-65535): ${parsed}`);
  }
  return parsed;
}

function parsePositiveInt(
  raw: Record<string, unknown>,
  key: string,
  defaultValue: number,
  maxValue: number,
): number {
  const value = readString(raw, key);
  if (!value) {
    return defaultValue;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`Invalid integer for ${key}: "${value}"`);
  }
  const parsed = Number(value);
  if (parsed < 1 || parsed > maxValue) {
    throw new Error(`${key} out of range (1-${maxValue}): ${parsed}`);
  }
  return parsed;
}

function validateUrl(value: string, key: string): void {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
  } catch {
    throw new Error(`Invalid URL for ${key}: "${value}"`);
  }
}

export function validateDatabaseEnv(
  raw: Record<string, unknown>,
): DatabaseEnvConfig {
  const dbSocketPath = readString(raw, 'DB_SOCKET_PATH');
  const dbHost = readString(raw, 'DB_HOST');
  if (!dbSocketPath && !dbHost) {
    throw new Error(
      'Missing database connection target: set either DB_HOST or DB_SOCKET_PATH',
    );
  }
  const dbPort = parsePort(raw, 'DB_PORT', 5432);
  const dbUsername = requireString(raw, 'DB_USERNAME');
  const dbPassword = requireString(raw, 'DB_PASSWORD');
  const dbName = requireString(raw, 'DB_NAME');

  return {
    DB_HOST: dbHost,
    DB_PORT: dbPort,
    DB_USERNAME: dbUsername,
    DB_PASSWORD: dbPassword,
    DB_NAME: dbName,
    DB_SOCKET_PATH: dbSocketPath,
  };
}

export function validateEnv(raw: Record<string, unknown>): EnvConfig {
  const nodeEnv = readString(raw, 'NODE_ENV') || 'development';
  const port = parsePort(raw, 'PORT', 3000);
  const db = validateDatabaseEnv(raw);

  const rawDriver = readString(raw, 'STORAGE_DRIVER');
  if (rawDriver !== 'local' && rawDriver !== 'gcs') {
    throw new Error(
      `Invalid STORAGE_DRIVER: "${rawDriver}". Expected "local" or "gcs"`,
    );
  }
  const storageDriver: StorageDriver = rawDriver;

  const localStorageDir = readString(raw, 'LOCAL_STORAGE_DIR');
  const gcsBucketName = readString(raw, 'GCS_BUCKET_NAME');
  const publicApiUrl = readString(raw, 'PUBLIC_API_URL');

  if (storageDriver === 'local') {
    if (!localStorageDir) {
      throw new Error(
        'Missing required environment variable for local storage: LOCAL_STORAGE_DIR',
      );
    }
    if (!publicApiUrl) {
      throw new Error(
        'Missing required environment variable for local storage: PUBLIC_API_URL',
      );
    }
    validateUrl(publicApiUrl, 'PUBLIC_API_URL');
  } else if (!gcsBucketName) {
    throw new Error(
      'Missing required environment variable for GCS storage: GCS_BUCKET_NAME',
    );
  }

  const jwtSecret = requireString(raw, 'JWT_SECRET');
  const cleanupSecret = requireString(raw, 'CLEANUP_SECRET');
  const googleClientId = readString(raw, 'GOOGLE_CLIENT_ID');
  if (nodeEnv === 'production' && !googleClientId) {
    throw new Error(
      'Missing required environment variable in production: GOOGLE_CLIENT_ID',
    );
  }
  const frontendOrigin = requireString(raw, 'FRONTEND_ORIGIN');
  validateUrl(frontendOrigin, 'FRONTEND_ORIGIN');

  const enableLocalCron =
    readString(raw, 'ENABLE_LOCAL_CRON').toLowerCase() === 'true';
  const trashRetentionMinutes = parsePositiveInt(
    raw,
    'TRASH_RETENTION_MINUTES',
    DEFAULT_TRASH_RETENTION_MINUTES,
    43_200,
  );

  return {
    NODE_ENV: nodeEnv,
    PORT: port,
    ...db,
    STORAGE_DRIVER: storageDriver,
    LOCAL_STORAGE_DIR: localStorageDir,
    GCS_BUCKET_NAME: gcsBucketName,
    JWT_SECRET: jwtSecret,
    CLEANUP_SECRET: cleanupSecret,
    GOOGLE_CLIENT_ID: googleClientId,
    FRONTEND_ORIGIN: frontendOrigin,
    PUBLIC_API_URL: publicApiUrl,
    ENABLE_LOCAL_CRON: enableLocalCron,
    TRASH_RETENTION_MINUTES: trashRetentionMinutes,
  };
}
