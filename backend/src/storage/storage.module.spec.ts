import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { GcsStorageProvider } from './gcs-storage.provider';
import { LocalStorageProvider } from './local-storage.provider';
import { STORAGE_PROVIDER } from './storage.interface';
import { StorageModule } from './storage.module';

describe('StorageModule', () => {
  it('provides LocalStorageProvider when STORAGE_DRIVER=local', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              STORAGE_DRIVER: 'local',
              LOCAL_STORAGE_DIR: '/tmp/sharemai-test',
              PUBLIC_API_URL: 'http://localhost:3000',
              JWT_SECRET: 'test-jwt-secret-local',
            }),
          ],
        }),
        StorageModule,
      ],
    }).compile();

    const provider = moduleRef.get(STORAGE_PROVIDER);
    expect(provider).toBeInstanceOf(LocalStorageProvider);
    await moduleRef.close();
  });

  it('provides GcsStorageProvider when STORAGE_DRIVER=gcs', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              STORAGE_DRIVER: 'gcs',
              GCS_BUCKET_NAME: 'sharemai-files-test',
              JWT_SECRET: 'test-jwt-secret-gcs',
            }),
          ],
        }),
        StorageModule,
      ],
    }).compile();

    const provider = moduleRef.get(STORAGE_PROVIDER);
    expect(provider).toBeInstanceOf(GcsStorageProvider);
    await moduleRef.close();
  });
});
