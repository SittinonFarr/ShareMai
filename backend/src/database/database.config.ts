import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { EnvConfig } from '../config/env.validation';

export type DatabaseEnv = Pick<
  EnvConfig,
  | 'DB_HOST'
  | 'DB_PORT'
  | 'DB_USERNAME'
  | 'DB_PASSWORD'
  | 'DB_NAME'
  | 'DB_SOCKET_PATH'
>;

export function buildTypeOrmOptions(env: DatabaseEnv): TypeOrmModuleOptions {
  const base = {
    type: 'postgres' as const,
    username: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    synchronize: false,
    autoLoadEntities: true,
  };

  if (env.DB_SOCKET_PATH) {
    return {
      ...base,
      host: env.DB_SOCKET_PATH,
    };
  }

  return {
    ...base,
    host: env.DB_HOST,
    port: env.DB_PORT,
  };
}
