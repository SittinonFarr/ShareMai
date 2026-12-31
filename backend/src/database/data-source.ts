import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { validateDatabaseEnv } from '../config/env.validation';
import { buildTypeOrmOptions } from './database.config';
import { FileEntity } from './entities/file.entity';
import { FolderActivityEntity } from './entities/folder-activity.entity';
import { FolderEntity } from './entities/folder.entity';
import { FolderMemberEntity } from './entities/folder-member.entity';
import { NotificationEntity } from './entities/notification.entity';
import { UserEntity } from './entities/user.entity';
import { CreateFoldersAndFiles1700000000000 } from './migrations/1700000000000-CreateFoldersAndFiles';
import { CreateUsersAndClearLegacyData1700000001000 } from './migrations/1700000001000-CreateUsersAndClearLegacyData';
import { UpgradeWorkspacesAndFolderMembers1700000002000 } from './migrations/1700000002000-UpgradeWorkspacesAndFolderMembers';
import { AddActivityTrackingAndNotifications1700000003000 } from './migrations/1700000003000-AddActivityTrackingAndNotifications';
import { AddSoftDeleteTrashColumns1700000004000 } from './migrations/1700000004000-AddSoftDeleteTrashColumns';
import { AddFileInspectionFields1700000005000 } from './migrations/1700000005000-AddFileInspectionFields';

const env = validateDatabaseEnv(process.env);
const typeOrmOptions = buildTypeOrmOptions(env) as DataSourceOptions;

export const AppDataSource = new DataSource({
  ...typeOrmOptions,
  entities: [
    UserEntity,
    FolderEntity,
    FolderMemberEntity,
    FileEntity,
    FolderActivityEntity,
    NotificationEntity,
  ],
  migrations: [
    CreateFoldersAndFiles1700000000000,
    CreateUsersAndClearLegacyData1700000001000,
    UpgradeWorkspacesAndFolderMembers1700000002000,
    AddActivityTrackingAndNotifications1700000003000,
    AddSoftDeleteTrashColumns1700000004000,
    AddFileInspectionFields1700000005000,
  ],
});
