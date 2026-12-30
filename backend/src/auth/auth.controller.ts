import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  RequestWithUserAuth,
  UserJwtGuard,
} from '../common/guards/user-jwt.guard';
import { DevOnlyGuard } from '../common/guards/dev-only.guard';
import { UserProfile } from '../users/users.service';
import { AuthService, AuthSessionResponse } from './auth.service';
import { DevLoginDto } from './dto/dev-login.dto';
import { GoogleLoginDto } from './dto/google-login.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('google')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async loginWithGoogle(
    @Body() dto: GoogleLoginDto,
  ): Promise<AuthSessionResponse> {
    return this.authService.loginWithGoogle(dto.credential);
  }

  @Post('dev-login')
  @HttpCode(200)
  @UseGuards(DevOnlyGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async devLogin(@Body() dto: DevLoginDto): Promise<AuthSessionResponse> {
    return this.authService.devLogin(dto.email, dto.displayName);
  }

  @Get('me')
  @UseGuards(UserJwtGuard)
  async getMe(@Req() req: RequestWithUserAuth): Promise<{ user: UserProfile }> {
    return this.authService.getCurrentUser(req.user!.userId);
  }
}
