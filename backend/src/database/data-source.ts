import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { validateDatabaseEnv } from '../config/env.validation';
import { buildTypeOrmOptions } from './database.config';
import { FileEntity } from './entities/file.entity';
import { FolderEntity } from './entities/folder.entity';
import { UserEntity } from './entities/user.entity';
import { CreateFoldersAndFiles1700000000000 } from './migrations/1700000000000-CreateFoldersAndFiles';
import { CreateUsersAndClearLegacyData1700000001000 } from './migrations/1700000001000-CreateUsersAndClearLegacyData';

const env = validateDatabaseEnv(process.env);
const typeOrmOptions = buildTypeOrmOptions(env) as DataSourceOptions;

export const AppDataSource = new DataSource({
  ...typeOrmOptions,
  entities: [UserEntity, FolderEntity, FileEntity],
  migrations: [
    CreateFoldersAndFiles1700000000000,
    CreateUsersAndClearLegacyData1700000001000,
  ],
});
