import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { EnvConfig } from '../config/env.validation';
import { GcsStorageProvider } from './gcs-storage.provider';
import { LocalStorageProvider } from './local-storage.provider';
import { STORAGE_PROVIDER, StorageProvider } from './storage.interface';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => ({
        secret: configService.get('JWT_SECRET', { infer: true }),
      }),
    }),
  ],
  providers: [
    {
      provide: STORAGE_PROVIDER,
      inject: [ConfigService, JwtService],
      useFactory: (
        configService: ConfigService<EnvConfig, true>,
        jwtService: JwtService,
      ): StorageProvider => {
        const driver = configService.get('STORAGE_DRIVER', { infer: true });
        if (driver === 'local') {
          const storageDir = configService.get('LOCAL_STORAGE_DIR', {
            infer: true,
          });
          const publicApiUrl = configService.get('PUBLIC_API_URL', {
            infer: true,
          });
          return new LocalStorageProvider(storageDir, publicApiUrl, jwtService);
        }
        const bucketName = configService.get('GCS_BUCKET_NAME', {
          infer: true,
        });
        return new GcsStorageProvider(bucketName);
      },
    },
  ],
  exports: [STORAGE_PROVIDER, JwtModule],
})
export class StorageModule {}
