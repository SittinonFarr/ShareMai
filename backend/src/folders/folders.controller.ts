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
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { FolderActivitiesResult } from '../activities/activities.service';
import {
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
} from '../common/constants';
import {
  AllowTrashedRoom,
  RequestWithRoomAccess,
  RequireRoomRoles,
  RoomAccessGuard,
} from '../common/guards/room-access.guard';
import {
  RequestWithUserAuth,
  UserJwtGuard,
} from '../common/guards/user-jwt.guard';
import { extractClientIp } from '../common/request-ip.util';
import { isPermanentDeleteFlag } from '../common/room-file.util';
import { CreateFolderDto } from './dto/create-folder.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { UpdateFolderDto } from './dto/update-folder.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { VerifyFolderDto } from './dto/verify-folder.dto';
import {
  CreateFolderResult,
  DashboardRoomsResult,
  DeleteRoomResult,
  FolderExistsResult,
  FoldersService,
  RestoreRoomResult,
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
    return this.foldersService.createFolder(
      req.user!,
      dto,
      files,
      extractClientIp(req),
    );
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
      extractClientIp(req),
    );
  }

  @Get(':name/activities')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER')
  async listRoomActivities(
    @Req() req: RequestWithRoomAccess,
  ): Promise<FolderActivitiesResult> {
    return this.foldersService.listRoomActivities(req.roomAccess!);
  }

  @Get(':name')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  async getRoomDetails(
    @Req() req: RequestWithRoomAccess,
  ): Promise<RoomDetailsResult> {
    return this.foldersService.getRoomDetails(
      req.roomAccess!,
      req.user!,
      extractClientIp(req),
    );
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

  @Delete(':name')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @AllowTrashedRoom()
  @RequireRoomRoles('OWNER')
  async deleteRoom(
    @Req() req: RequestWithRoomAccess,
    @Query('permanent') permanent?: string,
  ): Promise<DeleteRoomResult> {
    return this.foldersService.deleteRoom(
      req.roomAccess!,
      req.user!,
      isPermanentDeleteFlag(permanent),
      extractClientIp(req),
    );
  }

  @Post(':name/restore')
  @HttpCode(200)
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @AllowTrashedRoom()
  @RequireRoomRoles('OWNER')
  async restoreRoom(
    @Req() req: RequestWithRoomAccess,
  ): Promise<RestoreRoomResult> {
    return this.foldersService.restoreRoom(
      req.roomAccess!,
      req.user!,
      extractClientIp(req),
    );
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
      req.user!,
      dto,
      extractClientIp(req),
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
    return this.foldersService.updateMemberRole(
      req.roomAccess!,
      req.user!,
      memberId,
      dto,
      extractClientIp(req),
    );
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
    return this.foldersService.removeMember(
      req.roomAccess!,
      req.user!,
      memberId,
      extractClientIp(req),
    );
  }

  @Post(':name/leave')
  @HttpCode(200)
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  async leaveRoom(
    @Req() req: RequestWithRoomAccess,
  ): Promise<{ left: true }> {
    return this.foldersService.leaveRoom(
      req.roomAccess!,
      req.user!,
      extractClientIp(req),
    );
  }
}
