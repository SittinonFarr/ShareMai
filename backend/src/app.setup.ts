import { INestApplication, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';

export const GLOBAL_THROTTLE_CONFIG = [
  {
    ttl: 60_000,
    limit: 60,
  },
];

export function configureApp(
  app: INestApplication,
  frontendOrigin: string,
): void {
  const normalizedOrigin = frontendOrigin.replace(/\/+$/, '');
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      callback(null, origin === normalizedOrigin);
    },
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
