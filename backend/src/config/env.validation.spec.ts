import { buildTypeOrmOptions } from '../database/database.config';
import { validateDatabaseEnv, validateEnv } from './env.validation';

const baseLocalEnv: Record<string, unknown> = {
  NODE_ENV: 'development',
  PORT: '3000',
  DB_HOST: 'postgres',
  DB_PORT: '5432',
  DB_USERNAME: 'sharemai',
  DB_PASSWORD: 'sharemai_dev_password',
  DB_NAME: 'sharemai',
  STORAGE_DRIVER: 'local',
  LOCAL_STORAGE_DIR: '/app/storage',
  JWT_SECRET: 'super_secret_jwt_key_for_testing_123456',
  CLEANUP_SECRET: 'super_secret_cleanup_key_123456',
  FRONTEND_ORIGIN: 'http://localhost:5173',
  PUBLIC_API_URL: 'http://localhost:3000',
  ENABLE_LOCAL_CRON: 'true',
};

describe('validateEnv', () => {
  it('parses a valid local TCP environment into typed config', () => {
    const config = validateEnv(baseLocalEnv);

    expect(config.NODE_ENV).toBe('development');
    expect(config.PORT).toBe(3000);
    expect(config.DB_HOST).toBe('postgres');
    expect(config.DB_PORT).toBe(5432);
    expect(config.DB_SOCKET_PATH).toBe('');
    expect(config.STORAGE_DRIVER).toBe('local');
    expect(config.ENABLE_LOCAL_CRON).toBe(true);
  });

  it('defaults PORT to 3000, ENABLE_LOCAL_CRON to false, and TRASH_RETENTION_MINUTES to 5 when omitted', () => {
    const { PORT, ENABLE_LOCAL_CRON, ...rest } = baseLocalEnv;
    const config = validateEnv(rest);

    expect(config.PORT).toBe(3000);
    expect(config.ENABLE_LOCAL_CRON).toBe(false);
    expect(config.TRASH_RETENTION_MINUTES).toBe(5);

    const custom = validateEnv({
      ...baseLocalEnv,
      TRASH_RETENTION_MINUTES: '15',
    });
    expect(custom.TRASH_RETENTION_MINUTES).toBe(15);

    expect(() =>
      validateEnv({ ...baseLocalEnv, TRASH_RETENTION_MINUTES: '0' }),
    ).toThrow(/TRASH_RETENTION_MINUTES/);
  });

  it.each([
    'JWT_SECRET',
    'CLEANUP_SECRET',
    'FRONTEND_ORIGIN',
    'DB_USERNAME',
    'DB_PASSWORD',
    'DB_NAME',
  ])('throws when required variable %s is missing', (key) => {
    const env = { ...baseLocalEnv };
    delete env[key];

    expect(() => validateEnv(env)).toThrow(key);
  });

  it('throws when both DB_HOST and DB_SOCKET_PATH are missing', () => {
    const env = { ...baseLocalEnv };
    delete env.DB_HOST;

    expect(() => validateEnv(env)).toThrow(/DB_HOST.*DB_SOCKET_PATH/);
  });

  it('allows DB_HOST to be omitted when DB_SOCKET_PATH is provided', () => {
    const { DB_HOST, ...rest } = baseLocalEnv;
    const config = validateEnv({
      ...rest,
      DB_SOCKET_PATH: '/cloudsql/my-proj:us-central1:my-db',
    });

    expect(config.DB_SOCKET_PATH).toBe('/cloudsql/my-proj:us-central1:my-db');
  });

  it('requires LOCAL_STORAGE_DIR and valid PUBLIC_API_URL when STORAGE_DRIVER=local', () => {
    expect(() =>
      validateEnv({ ...baseLocalEnv, LOCAL_STORAGE_DIR: '' }),
    ).toThrow(/LOCAL_STORAGE_DIR/);

    expect(() =>
      validateEnv({ ...baseLocalEnv, PUBLIC_API_URL: 'not-a-url' }),
    ).toThrow(/PUBLIC_API_URL/);
  });

  it('requires GCS_BUCKET_NAME when STORAGE_DRIVER=gcs', () => {
    const gcsEnv = {
      ...baseLocalEnv,
      STORAGE_DRIVER: 'gcs',
      LOCAL_STORAGE_DIR: '',
      PUBLIC_API_URL: '',
    };

    expect(() => validateEnv(gcsEnv)).toThrow(/GCS_BUCKET_NAME/);

    const validGcs = validateEnv({
      ...gcsEnv,
      GCS_BUCKET_NAME: 'sharemai-private-bucket',
    });
    expect(validGcs.STORAGE_DRIVER).toBe('gcs');
    expect(validGcs.GCS_BUCKET_NAME).toBe('sharemai-private-bucket');
  });

  it('rejects unsupported STORAGE_DRIVER values', () => {
    expect(() =>
      validateEnv({ ...baseLocalEnv, STORAGE_DRIVER: 's3' }),
    ).toThrow(/STORAGE_DRIVER/);
  });

  it('rejects invalid PORT values', () => {
    expect(() => validateEnv({ ...baseLocalEnv, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...baseLocalEnv, PORT: '99999' })).toThrow(
      /PORT/,
    );
  });

  it('allows GOOGLE_CLIENT_ID to be empty in development and test modes', () => {
    const devConfig = validateEnv(baseLocalEnv);
    expect(devConfig.GOOGLE_CLIENT_ID).toBe('');

    const testConfig = validateEnv({ ...baseLocalEnv, NODE_ENV: 'test' });
    expect(testConfig.GOOGLE_CLIENT_ID).toBe('');
  });

  it('requires GOOGLE_CLIENT_ID and INTERNAL_CALLBACK_SECRET when NODE_ENV=production', () => {
    expect(() =>
      validateEnv({
        ...baseLocalEnv,
        NODE_ENV: 'production',
        INTERNAL_CALLBACK_SECRET: 'internal-secret-123',
      }),
    ).toThrow(/GOOGLE_CLIENT_ID/);

    expect(() =>
      validateEnv({
        ...baseLocalEnv,
        NODE_ENV: 'production',
        GOOGLE_CLIENT_ID: '123456-abc.apps.googleusercontent.com',
      }),
    ).toThrow(/INTERNAL_CALLBACK_SECRET/);

    const prodConfig = validateEnv({
      ...baseLocalEnv,
      NODE_ENV: 'production',
      GOOGLE_CLIENT_ID: '123456-abc.apps.googleusercontent.com',
      INTERNAL_CALLBACK_SECRET: 'internal-secret-123',
    });
    expect(prodConfig.GOOGLE_CLIENT_ID).toBe(
      '123456-abc.apps.googleusercontent.com',
    );
    expect(prodConfig.INTERNAL_CALLBACK_SECRET).toBe('internal-secret-123');
    expect(prodConfig.INSPECTOR_MODE).toBe('local');
  });
});

describe('buildTypeOrmOptions', () => {
  it('builds TCP options with synchronize disabled when DB_SOCKET_PATH is empty', () => {
    const config = validateEnv(baseLocalEnv);
    const options = buildTypeOrmOptions(config) as Record<string, unknown>;

    expect(options.type).toBe('postgres');
    expect(options.host).toBe('postgres');
    expect(options.port).toBe(5432);
    expect(options.username).toBe('sharemai');
    expect(options.password).toBe('sharemai_dev_password');
    expect(options.database).toBe('sharemai');
    expect(options.synchronize).toBe(false);
  });

  it('builds Unix socket options without port when DB_SOCKET_PATH is set', () => {
    const socketPath = '/cloudsql/my-proj:us-central1:my-db';
    const config = validateEnv({
      ...baseLocalEnv,
      DB_SOCKET_PATH: socketPath,
    });
    const options = buildTypeOrmOptions(config) as Record<string, unknown>;

    expect(options.type).toBe('postgres');
    expect(options.host).toBe(socketPath);
    expect(options.port).toBeUndefined();
    expect(options.synchronize).toBe(false);
  });
});

describe('validateDatabaseEnv', () => {
  it('parses DB-only TCP env without requiring app/storage/secret variables', () => {
    const config = validateDatabaseEnv({
      DB_HOST: '127.0.0.1',
      DB_PORT: '5432',
      DB_USERNAME: 'sharemai',
      DB_PASSWORD: 'secret',
      DB_NAME: 'sharemai',
    });

    expect(config).toEqual({
      DB_HOST: '127.0.0.1',
      DB_PORT: 5432,
      DB_USERNAME: 'sharemai',
      DB_PASSWORD: 'secret',
      DB_NAME: 'sharemai',
      DB_SOCKET_PATH: '',
    });
  });

  it('parses DB-only Unix socket env and defaults DB_PORT to 5432', () => {
    const config = validateDatabaseEnv({
      DB_SOCKET_PATH: '/cloudsql/my-proj:us-central1:sharemai-db',
      DB_USERNAME: 'sharemai',
      DB_PASSWORD: 'secret',
      DB_NAME: 'sharemai',
    });

    expect(config.DB_SOCKET_PATH).toBe(
      '/cloudsql/my-proj:us-central1:sharemai-db',
    );
    expect(config.DB_PORT).toBe(5432);
    expect(config.DB_HOST).toBe('');
  });

  it('throws when both DB_HOST and DB_SOCKET_PATH are missing', () => {
    expect(() =>
      validateDatabaseEnv({
        DB_USERNAME: 'sharemai',
        DB_PASSWORD: 'secret',
        DB_NAME: 'sharemai',
      }),
    ).toThrow(/DB_HOST.*DB_SOCKET_PATH/);
  });

  it.each(['DB_USERNAME', 'DB_PASSWORD', 'DB_NAME'])(
    'throws when %s is missing',
    (key) => {
      const env: Record<string, unknown> = {
        DB_HOST: '127.0.0.1',
        DB_USERNAME: 'sharemai',
        DB_PASSWORD: 'secret',
        DB_NAME: 'sharemai',
      };
      delete env[key];

      expect(() => validateDatabaseEnv(env)).toThrow(key);
    },
  );
});
