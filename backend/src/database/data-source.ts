import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { validateDatabaseEnv } from '../config/env.validation';
import { buildTypeOrmOptions } from './database.config';
import { FileEntity } from './entities/file.entity';
import { FolderEntity } from './entities/folder.entity';
import { CreateFoldersAndFiles1700000000000 } from './migrations/1700000000000-CreateFoldersAndFiles';

const env = validateDatabaseEnv(process.env);
const typeOrmOptions = buildTypeOrmOptions(env) as DataSourceOptions;

export const AppDataSource = new DataSource({
  ...typeOrmOptions,
  entities: [FolderEntity, FileEntity],
  migrations: [CreateFoldersAndFiles1700000000000],
});
