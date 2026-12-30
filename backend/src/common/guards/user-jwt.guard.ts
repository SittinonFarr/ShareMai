import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

export const USER_SESSION_PURPOSE = 'user-session';

export interface UserJwtPayload {
  sub: string;
  email: string;
  purpose: typeof USER_SESSION_PURPOSE;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedUser {
  userId: string;
  email: string;
  iat?: number;
  exp?: number;
}

export interface RequestWithUserAuth extends Request {
  user?: AuthenticatedUser;
}

const BEARER_HEADER_REGEX = /^Bearer\s+(.+)$/i;

@Injectable()
export class UserJwtGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithUserAuth>();
    const authHeader = request.headers?.authorization;

    if (typeof authHeader !== 'string') {
      throw new UnauthorizedException('Authentication required');
    }

    const match = BEARER_HEADER_REGEX.exec(authHeader.trim());
    const token = match?.[1]?.trim();
    if (!token) {
      throw new UnauthorizedException('Malformed Authorization header');
    }

    let payload: Partial<UserJwtPayload>;
    try {
      payload = this.jwtService.verify<Partial<UserJwtPayload>>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired user session token');
    }

    if (
      payload.purpose !== USER_SESSION_PURPOSE ||
      typeof payload.sub !== 'string' ||
      !payload.sub.trim() ||
      typeof payload.email !== 'string' ||
      !payload.email.trim()
    ) {
      throw new UnauthorizedException('Invalid user session token payload');
    }

    request.user = {
      userId: payload.sub,
      email: payload.email,
      iat: payload.iat,
      exp: payload.exp,
    };

    return true;
  }
}
