import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import {
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
} from '../common/constants';
import {
  RequestWithRoomAccess,
  RequireRoomRoles,
  RoomAccessGuard,
} from '../common/guards/room-access.guard';
import {
  RequestWithUserAuth,
  UserJwtGuard,
} from '../common/guards/user-jwt.guard';
import { CreateFolderDto } from './dto/create-folder.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { UpdateFolderDto } from './dto/update-folder.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { VerifyFolderDto } from './dto/verify-folder.dto';
import {
  CreateFolderResult,
  DashboardRoomsResult,
  FolderExistsResult,
  FoldersService,
  RoomDetailsResult,
  RoomMemberItem,
  UpdateRoomResult,
  VerifyFolderResult,
} from './folders.service';

@Controller('folders')
export class FoldersController {
  constructor(private readonly foldersService: FoldersService) {}

  @Get()
  @UseGuards(UserJwtGuard)
  async listDashboardRooms(
    @Req() req: RequestWithUserAuth,
  ): Promise<DashboardRoomsResult> {
    return this.foldersService.listDashboardRooms(req.user!);
  }

  @Post()
  @HttpCode(201)
  @UseGuards(UserJwtGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES_PER_UPLOAD, {
      storage: memoryStorage(),
      limits: {
        fileSize: MAX_FILE_SIZE_BYTES,
        files: MAX_FILES_PER_UPLOAD,
      },
    }),
  )
  async createFolder(
    @Req() req: RequestWithUserAuth,
    @Body() dto: CreateFolderDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<CreateFolderResult> {
    return this.foldersService.createFolder(req.user!, dto, files);
  }

  @Get(':name/exists')
  @UseGuards(UserJwtGuard)
  async checkFolderExists(
    @Req() req: RequestWithUserAuth,
    @Param('name') name: string,
  ): Promise<FolderExistsResult> {
    return this.foldersService.checkFolderExists(req.user!, name);
  }

  @Post(':name/verify')
  @HttpCode(200)
  @UseGuards(UserJwtGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyFolderPassword(
    @Req() req: RequestWithUserAuth,
    @Param('name') name: string,
    @Body() dto: VerifyFolderDto,
  ): Promise<VerifyFolderResult> {
    return this.foldersService.verifyFolderPassword(
      req.user!,
      name,
      dto.password,
    );
  }

  @Get(':name')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  async getRoomDetails(
    @Req() req: RequestWithRoomAccess,
  ): Promise<RoomDetailsResult> {
    return this.foldersService.getRoomDetails(req.roomAccess!);
  }

  @Patch(':name')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER')
  async updateRoomSettings(
    @Req() req: RequestWithRoomAccess,
    @Body() dto: UpdateFolderDto,
  ): Promise<UpdateRoomResult> {
    return this.foldersService.updateRoomSettings(req.roomAccess!, dto);
  }

  @Post(':name/members')
  @HttpCode(201)
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER')
  async inviteMember(
    @Req() req: RequestWithRoomAccess,
    @Body() dto: InviteMemberDto,
  ): Promise<RoomMemberItem> {
    return this.foldersService.inviteMember(
      req.roomAccess!,
      req.user!.userId,
      dto,
    );
  }

  @Patch(':name/members/:memberId')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER')
  async updateMemberRole(
    @Req() req: RequestWithRoomAccess,
    @Param(
      'memberId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    memberId: string,
    @Body() dto: UpdateMemberRoleDto,
  ): Promise<RoomMemberItem> {
    return this.foldersService.updateMemberRole(req.roomAccess!, memberId, dto);
  }

  @Delete(':name/members/:memberId')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER')
  async removeMember(
    @Req() req: RequestWithRoomAccess,
    @Param(
      'memberId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    memberId: string,
  ): Promise<{ removed: true; memberId: string }> {
    return this.foldersService.removeMember(req.roomAccess!, memberId);
  }

  @Post(':name/leave')
  @HttpCode(200)
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  async leaveRoom(
    @Req() req: RequestWithRoomAccess,
  ): Promise<{ left: true }> {
    return this.foldersService.leaveRoom(req.roomAccess!);
  }
}
