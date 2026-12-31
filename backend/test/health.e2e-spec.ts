import { Body, Controller, Get, INestApplication, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { IsString } from 'class-validator';
import request from 'supertest';
import { configureApp, GLOBAL_THROTTLE_CONFIG } from '../src/app.setup';
import { HealthController } from '../src/health/health.controller';

class EchoDto {
  @IsString()
  message: string;
}

@Controller('test-validation')
class ValidationTestController {
  @Get('ping')
  ping(): { pong: boolean } {
    return { pong: true };
  }

  @Post()
  echo(@Body() dto: EchoDto) {
    return dto;
  }
}

const ALLOWED_ORIGIN = 'http://localhost:5173';

describe('HTTP security baseline & health endpoint (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(GLOBAL_THROTTLE_CONFIG)],
      controllers: [HealthController, ValidationTestController],
      providers: [
        {
          provide: APP_GUARD,
          useClass: ThrottlerGuard,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, ALLOWED_ORIGIN);
    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/health returns 200 { status: "ok" }', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('sets Helmet security headers on API responses', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  it('allows CORS only for the configured FRONTEND_ORIGIN', async () => {
    const allowed = await request(app.getHttpServer())
      .get('/api/health')
      .set('Origin', ALLOWED_ORIGIN);

    expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);

    const disallowed = await request(app.getHttpServer())
      .get('/api/health')
      .set('Origin', 'http://evil.example.com');

    expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects unknown payload properties via global ValidationPipe', async () => {
    const valid = await request(app.getHttpServer())
      .post('/api/test-validation')
      .send({ message: 'hello' });

    expect(valid.status).toBe(201);
    expect(valid.body).toEqual({ message: 'hello' });

    const invalid = await request(app.getHttpServer())
      .post('/api/test-validation')
      .send({ message: 'hello', extraField: 'nope' });

    expect(invalid.status).toBe(400);
  });

  it('exempts GET /api/health from global throttling for uptime checks and k6 probes', async () => {
    const server = app.getHttpServer();

    for (let i = 0; i < 65; i++) {
      const res = await request(server).get('/api/health');
      expect(res.status).toBe(200);
    }
  });

  it('throttles normal endpoints exceeding 60 req/min/IP with 429', async () => {
    const server = app.getHttpServer();

    for (let i = 0; i < 60; i++) {
      const res = await request(server).get('/api/test-validation/ping');
      expect(res.status).toBe(200);
    }

    const blocked = await request(server).get('/api/test-validation/ping');
    expect(blocked.status).toBe(429);
  });
});
