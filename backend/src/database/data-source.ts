import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { validateDatabaseEnv } from '../config/env.validation';
import { buildTypeOrmOptions } from './database.config';
import { FileEntity } from './entities/file.entity';
import { FolderEntity } from './entities/folder.entity';
import { FolderMemberEntity } from './entities/folder-member.entity';
import { UserEntity } from './entities/user.entity';
import { CreateFoldersAndFiles1700000000000 } from './migrations/1700000000000-CreateFoldersAndFiles';
import { CreateUsersAndClearLegacyData1700000001000 } from './migrations/1700000001000-CreateUsersAndClearLegacyData';
import { UpgradeWorkspacesAndFolderMembers1700000002000 } from './migrations/1700000002000-UpgradeWorkspacesAndFolderMembers';

const env = validateDatabaseEnv(process.env);
const typeOrmOptions = buildTypeOrmOptions(env) as DataSourceOptions;

export const AppDataSource = new DataSource({
  ...typeOrmOptions,
  entities: [UserEntity, FolderEntity, FolderMemberEntity, FileEntity],
  migrations: [
    CreateFoldersAndFiles1700000000000,
    CreateUsersAndClearLegacyData1700000001000,
    UpgradeWorkspacesAndFolderMembers1700000002000,
  ],
});
