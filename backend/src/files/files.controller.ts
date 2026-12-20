import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { createReadStream } from 'node:fs';
import {
  FolderJwtGuard,
  RequestWithFolderAuth,
} from '../common/guards/folder-jwt.guard';
import { DownloadUrlResult, FilesService } from './files.service';

@Controller()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Get('folders/:name/files/:fileId/download')
  @UseGuards(FolderJwtGuard)
  async getDownloadUrl(
    @Param('name') name: string,
    @Param(
      'fileId',
      new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }),
    )
    fileId: string,
    @Req() req: RequestWithFolderAuth,
  ): Promise<DownloadUrlResult> {
    return this.filesService.createDownloadUrl(
      req.folderAuth!.folderId,
      name,
      fileId,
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
}
