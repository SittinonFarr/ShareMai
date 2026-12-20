import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GLOBAL_THROTTLE_CONFIG } from './app.setup';
import { EnvConfig, validateEnv } from './config/env.validation';
import { buildTypeOrmOptions } from './database/database.config';
import { FilesModule } from './files/files.module';
import { FoldersModule } from './folders/folders.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    ThrottlerModule.forRoot(GLOBAL_THROTTLE_CONFIG),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) =>
        buildTypeOrmOptions({
          DB_HOST: configService.get('DB_HOST'),
          DB_PORT: configService.get('DB_PORT'),
          DB_USERNAME: configService.get('DB_USERNAME'),
          DB_PASSWORD: configService.get('DB_PASSWORD'),
          DB_NAME: configService.get('DB_NAME'),
          DB_SOCKET_PATH: configService.get('DB_SOCKET_PATH'),
        }),
    }),
    FoldersModule,
    FilesModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
