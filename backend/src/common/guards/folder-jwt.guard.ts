import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

export interface FolderJwtPayload {
  folderId: string;
  folderName: string;
  iat?: number;
  exp?: number;
}

export interface RequestWithFolderAuth extends Request {
  folderAuth?: FolderJwtPayload;
}

const BEARER_HEADER_REGEX = /^Bearer\s+(.+)$/i;

@Injectable()
export class FolderJwtGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithFolderAuth>();
    const authHeader = request.headers?.authorization;

    if (typeof authHeader !== 'string') {
      throw new UnauthorizedException('Missing Authorization header');
    }

    const match = BEARER_HEADER_REGEX.exec(authHeader.trim());
    const token = match?.[1]?.trim();
    if (!token) {
      throw new UnauthorizedException('Malformed Authorization header');
    }

    let payload: FolderJwtPayload & { purpose?: unknown };
    try {
      payload = this.jwtService.verify<FolderJwtPayload & { purpose?: unknown }>(
        token,
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (
      typeof payload.folderId !== 'string' ||
      !payload.folderId ||
      typeof payload.folderName !== 'string' ||
      !payload.folderName ||
      'purpose' in payload
    ) {
      throw new UnauthorizedException('Invalid access token payload');
    }

    const requestedName = request.params?.name;
    if (payload.folderName !== requestedName) {
      throw new ForbiddenException('Token is not valid for this folder');
    }

    request.folderAuth = {
      folderId: payload.folderId,
      folderName: payload.folderName,
      iat: payload.iat,
      exp: payload.exp,
    };

    return true;
  }
}
