import {
  CanActivate,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../../config/env.validation';

const DEV_LOGIN_ALLOWED_ENVS = new Set(['development', 'test']);

export function isDevLoginAllowed(nodeEnv: string): boolean {
  return DEV_LOGIN_ALLOWED_ENVS.has(nodeEnv);
}

@Injectable()
export class DevOnlyGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {}

  canActivate(): boolean {
    const nodeEnv = this.configService.get('NODE_ENV', { infer: true });
    if (!isDevLoginAllowed(nodeEnv)) {
      throw new NotFoundException();
    }
    return true;
  }
}
