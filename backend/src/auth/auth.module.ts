import { Module } from '@nestjs/common';
import { DevOnlyGuard } from '../common/guards/dev-only.guard';
import { UserJwtGuard } from '../common/guards/user-jwt.guard';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  GOOGLE_TOKEN_VERIFIER,
  GoogleAuthLibraryTokenVerifier,
} from './google-token-verifier.service';

@Module({
  imports: [UsersModule, StorageModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    DevOnlyGuard,
    UserJwtGuard,
    {
      provide: GOOGLE_TOKEN_VERIFIER,
      useClass: GoogleAuthLibraryTokenVerifier,
    },
  ],
  exports: [AuthService, UserJwtGuard, UsersModule, StorageModule],
})
export class AuthModule {}
