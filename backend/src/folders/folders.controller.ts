import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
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
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_FOLDER,
} from '../common/constants';
import {
  FolderJwtGuard,
  RequestWithFolderAuth,
} from '../common/guards/folder-jwt.guard';
import { UserJwtGuard } from '../common/guards/user-jwt.guard';
import { CreateFolderDto } from './dto/create-folder.dto';
import { VerifyFolderDto } from './dto/verify-folder.dto';
import {
  CreateFolderResult,
  FolderExistsResult,
  FolderFilesResult,
  FoldersService,
  VerifyFolderResult,
} from './folders.service';

@Controller('folders')
export class FoldersController {
  constructor(private readonly foldersService: FoldersService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(UserJwtGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES_PER_FOLDER, {
      storage: memoryStorage(),
      limits: {
        fileSize: MAX_FILE_SIZE_BYTES,
        files: MAX_FILES_PER_FOLDER,
      },
    }),
  )
  async createFolder(
    @Body() dto: CreateFolderDto,
    @UploadedFiles() files: Express.Multer.File[],
  ): Promise<CreateFolderResult> {
    return this.foldersService.createFolder(dto, files);
  }

  @Get(':name/exists')
  @UseGuards(UserJwtGuard)
  async checkFolderExists(
    @Param('name') name: string,
  ): Promise<FolderExistsResult> {
    return this.foldersService.checkFolderExists(name);
  }

  @Post(':name/verify')
  @HttpCode(200)
  @UseGuards(UserJwtGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyFolderPassword(
    @Param('name') name: string,
    @Body() dto: VerifyFolderDto,
  ): Promise<VerifyFolderResult> {
    return this.foldersService.verifyFolderPassword(name, dto.password);
  }

  @Get(':name/files')
  @UseGuards(FolderJwtGuard)
  async getFolderFiles(
    @Param('name') name: string,
    @Req() req: RequestWithFolderAuth,
  ): Promise<FolderFilesResult> {
    return this.foldersService.getFolderFiles(req.folderAuth!.folderId, name);
  }
}
