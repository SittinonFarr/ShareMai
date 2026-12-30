import { INestApplication } from '@nestjs/common';
import request from 'supertest';

export async function signInDevUser(
  app: INestApplication,
  email = 'alice@sharemai.local',
  displayName = 'Alice',
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/dev-login')
    .send({ email, displayName });
  expect(res.status).toBe(200);
  expect(typeof res.body.accessToken).toBe('string');
  return res.body.accessToken as string;
}
