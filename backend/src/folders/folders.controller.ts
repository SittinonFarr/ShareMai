import {
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_FOLDER,
} from '../common/constants';
import { CreateFolderDto } from './dto/create-folder.dto';
import { CreateFolderResult, FoldersService } from './folders.service';

@Controller('folders')
export class FoldersController {
  constructor(private readonly foldersService: FoldersService) {}

  @Post()
  @HttpCode(201)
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
}
