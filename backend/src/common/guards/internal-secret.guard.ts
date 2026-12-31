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
export class InternalSecretGuard implements CanActivate {
  constructor(private readonly configService: ConfigService<EnvConfig, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const provided = request.headers?.['x-internal-secret'];

    if (typeof provided !== 'string' || !provided) {
      throw new UnauthorizedException('Missing internal callback secret');
    }

    const expected = this.configService.get('INTERNAL_CALLBACK_SECRET', {
      infer: true,
    });
    if (!expected) {
      throw new UnauthorizedException('Internal callback secret is not configured');
    }

    const providedHash = createHash('sha256').update(provided).digest();
    const expectedHash = createHash('sha256').update(expected).digest();

    if (!timingSafeEqual(providedHash, expectedHash)) {
      throw new UnauthorizedException('Invalid internal callback secret');
    }

    return true;
  }
}
