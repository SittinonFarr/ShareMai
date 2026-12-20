import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { EnvConfig } from './config/env.validation';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService<EnvConfig, true>);
  const frontendOrigin = configService.get('FRONTEND_ORIGIN', { infer: true });
  const port = configService.get('PORT', { infer: true });

  configureApp(app, frontendOrigin);
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
