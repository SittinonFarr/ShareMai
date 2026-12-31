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
  Res,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { memoryStorage } from 'multer';
import { createReadStream } from 'node:fs';
import { toTrackableFolderRef } from '../activities/activities.service';
import {
  MAX_FILES_PER_UPLOAD,
  MAX_FILE_SIZE_BYTES,
} from '../common/constants';
import { InternalSecretGuard } from '../common/guards/internal-secret.guard';
import {
  RequestWithRoomAccess,
  RequireRoomRoles,
  RoomAccessGuard,
} from '../common/guards/room-access.guard';
import { UserJwtGuard } from '../common/guards/user-jwt.guard';
import { extractClientIp } from '../common/request-ip.util';
import { isPermanentDeleteFlag } from '../common/room-file.util';
import { RoomFileItem } from '../folders/folders.service';
import {
  ApplyScanResultOutcome,
  FileScanProcessorService,
} from '../messaging/file-scan-processor.service';
import { ScanResultDto } from './dto/scan-result.dto';
import { UpdateFileDto } from './dto/update-file.dto';
import {
  DeleteFileResult,
  DownloadUrlResult,
  FilePreviewResult,
  FilesService,
  RestoreFileResult,
  UploadRoomFilesResult,
} from './files.service';

@Controller()
export class FilesController {
  constructor(
    private readonly filesService: FilesService,
    private readonly fileScanProcessor: FileScanProcessorService,
  ) {}

  @Post('folders/:name/files')
  @HttpCode(201)
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER', 'EDITOR')
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES_PER_UPLOAD, {
      storage: memoryStorage(),
      limits: {
        fileSize: MAX_FILE_SIZE_BYTES,
        files: MAX_FILES_PER_UPLOAD,
      },
    }),
  )
  async uploadRoomFiles(
    @Req() req: RequestWithRoomAccess,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<UploadRoomFilesResult> {
    return this.filesService.uploadRoomFiles(
      toTrackableFolderRef(req.roomAccess!.folder),
      req.user!,
      files,
      extractClientIp(req),
    );
  }

  @Patch('folders/:name/files/:fileId')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER', 'EDITOR')
  async updateFileMetadata(
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Body() dto: UpdateFileDto,
    @Req() req: RequestWithRoomAccess,
  ): Promise<RoomFileItem> {
    return this.filesService.updateFileMetadata(
      toTrackableFolderRef(req.roomAccess!.folder),
      req.user!,
      fileId,
      dto,
      extractClientIp(req),
    );
  }

  @Delete('folders/:name/files/:fileId')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER', 'EDITOR')
  async deleteFile(
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Query('permanent') permanent: string | undefined,
    @Req() req: RequestWithRoomAccess,
  ): Promise<DeleteFileResult> {
    return this.filesService.deleteFile(
      toTrackableFolderRef(req.roomAccess!.folder),
      req.user!,
      req.roomAccess!.role,
      fileId,
      isPermanentDeleteFlag(permanent),
      extractClientIp(req),
    );
  }

  @Post('folders/:name/files/:fileId/restore')
  @HttpCode(200)
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  @RequireRoomRoles('OWNER')
  async restoreFile(
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Req() req: RequestWithRoomAccess,
  ): Promise<RestoreFileResult> {
    return this.filesService.restoreFile(
      toTrackableFolderRef(req.roomAccess!.folder),
      req.user!,
      fileId,
      extractClientIp(req),
    );
  }

  @Get('folders/:name/files/:fileId/download')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  async getDownloadUrl(
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Req() req: RequestWithRoomAccess,
  ): Promise<DownloadUrlResult> {
    return this.filesService.createDownloadUrl(
      toTrackableFolderRef(req.roomAccess!.folder),
      req.user!,
      fileId,
      extractClientIp(req),
    );
  }

  @Get('folders/:name/files/:fileId/preview')
  @UseGuards(UserJwtGuard, RoomAccessGuard)
  async getFilePreview(
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Req() req: RequestWithRoomAccess,
  ): Promise<FilePreviewResult> {
    return this.filesService.getFilePreview(
      toTrackableFolderRef(req.roomAccess!.folder),
      req.user!,
      fileId,
      extractClientIp(req),
    );
  }

  @Get('files/local-download')
  async localDownload(
    @Query('token') token: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.filesService.resolveLocalDownload(token);
    res.setHeader('Content-Disposition', file.contentDisposition);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(createReadStream(file.filePath));
  }

  @Get('files/local-preview')
  async localPreview(
    @Query('token') token: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.filesService.resolveLocalPreview(token);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.removeHeader('X-Frame-Options');
    if (file.frontendOrigin) {
      res.setHeader(
        'Content-Security-Policy',
        `frame-ancestors 'self' ${file.frontendOrigin}`,
      );
    }
    return new StreamableFile(createReadStream(file.filePath));
  }

  @Post('internal/files/:fileId/scan-result')
  @HttpCode(200)
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @UseGuards(InternalSecretGuard)
  async reportScanResult(
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Body() dto: ScanResultDto,
  ): Promise<ApplyScanResultOutcome> {
    return this.fileScanProcessor.applyScanResult(fileId, dto);
  }
}
