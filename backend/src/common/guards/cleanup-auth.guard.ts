import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { EnvConfig } from '../../config/env.validation';

@Injectable()
export class CleanupAuthGuard implements CanActivate {
  constructor(private readonly configService: ConfigService<EnvConfig, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const headerSecret = request.headers?.['x-cleanup-secret'];
    const provided =
      headerSecret !== undefined ? headerSecret : request.query?.secret;

    if (typeof provided !== 'string' || !provided) {
      throw new UnauthorizedException('Missing cleanup secret');
    }

    const expected = this.configService.get('CLEANUP_SECRET', { infer: true });
    const providedHash = createHash('sha256').update(provided).digest();
    const expectedHash = createHash('sha256').update(expected).digest();

    if (!timingSafeEqual(providedHash, expectedHash)) {
      throw new UnauthorizedException('Invalid cleanup secret');
    }

    return true;
  }
}
