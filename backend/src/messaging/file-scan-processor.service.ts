import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { emitSecurityEvent } from '../common/security-logger.util';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { NotificationsService } from '../notifications/notifications.service';

export interface ApplyScanResultInput {
  scanStatus: 'VERIFIED' | 'QUARANTINED';
  scanReason?: string | null;
  sha256?: string | null;
  previewKey?: string | null;
  previewSnippet?: string | null;
  storageDeleted?: boolean;
}

export interface ApplyScanResultOutcome {
  updated: boolean;
  fileId: string;
  scanStatus: 'SCANNING' | 'VERIFIED' | 'QUARANTINED';
}

@Injectable()
export class FileScanProcessorService {
  private readonly logger = new Logger(FileScanProcessorService.name);

  constructor(
    @InjectRepository(FileEntity)
    private readonly fileRepository: Repository<FileEntity>,
    @InjectRepository(FolderMemberEntity)
    private readonly folderMemberRepository: Repository<FolderMemberEntity>,
    private readonly notificationsService: NotificationsService,
  ) {}

  async applyScanResult(
    fileId: string,
    input: ApplyScanResultInput,
  ): Promise<ApplyScanResultOutcome> {
    const file = await this.fileRepository.findOne({
      where: { id: fileId },
      relations: {
        folder: { owner: true },
        uploadedByUser: true,
      },
    });
    if (!file) {
      throw new NotFoundException('File not found');
    }

    // Idempotent: once a file reaches a terminal scan state (VERIFIED or QUARANTINED),
    // ignore duplicate or conflicting callback deliveries so deleted/verified states never flip.
    if (file.scanStatus !== 'SCANNING') {
      return {
        updated: false,
        fileId: file.id,
        scanStatus: file.scanStatus,
      };
    }

    file.scanStatus = input.scanStatus;
    file.scanReason =
      input.scanStatus === 'QUARANTINED'
        ? (input.scanReason?.trim().slice(0, 255) || 'Failed security inspection')
        : null;
    file.sha256 = input.sha256?.trim().toLowerCase() || null;
    file.scannedAt = new Date();

    if (input.scanStatus === 'VERIFIED') {
      file.previewKey = input.previewKey?.trim() || null;
      file.previewSnippet = input.previewSnippet ?? null;
    } else {
      file.previewKey = null;
      file.previewSnippet = null;
      if (input.storageDeleted) {
        file.storageKey = '';
      }
    }

    await this.fileRepository.save(file);

    if (file.scanStatus === 'QUARANTINED') {
      emitSecurityEvent(FileScanProcessorService.name, {
        event: 'FILE_QUARANTINED',
        reason: file.scanReason ?? 'MAGIC_BYTE_MISMATCH',
        folderId: file.folderId,
        folderName: file.folder?.name ?? '',
        fileId: file.id,
        originalName: file.originalName,
        sha256: file.sha256,
        userId: file.uploadedByUserId,
        actorEmail: file.uploadedByUser?.email ?? null,
        storageDeleted: Boolean(input.storageDeleted),
      });
    }

    try {
      await this.notifyRoomParticipants(file);
    } catch (error) {
      this.logger.error(
        `Failed to emit scan notifications for file ${file.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return {
      updated: true,
      fileId: file.id,
      scanStatus: file.scanStatus,
    };
  }

  private async notifyRoomParticipants(file: FileEntity): Promise<void> {
    const members = await this.folderMemberRepository.find({
      where: { folderId: file.folderId },
      select: ['email'],
    });

    const recipients = new Set<string>();
    if (file.uploadedByUser?.email) {
      recipients.add(file.uploadedByUser.email.trim().toLowerCase());
    }
    if (file.folder?.owner?.email) {
      recipients.add(file.folder.owner.email.trim().toLowerCase());
    }
    for (const member of members) {
      if (member.email) {
        recipients.add(member.email.trim().toLowerCase());
      }
    }

    if (recipients.size === 0) {
      return;
    }

    const folderName = file.folder?.name ?? '';
    const isQuarantined = file.scanStatus === 'QUARANTINED';
    const type = isQuarantined ? 'FILE_QUARANTINED' : 'FILE_VERIFIED';
    const title = isQuarantined
      ? `File quarantined in ${folderName}`
      : `File verified in ${folderName}`;
    const message = isQuarantined
      ? `"${file.originalName}" failed security inspection (${file.scanReason ?? 'blocked'}) and was removed from storage.`
      : `"${file.originalName}" passed security inspection and is ready to preview or download.`;

    await this.notificationsService.createManyNotifications(
      Array.from(recipients).map((recipientEmail) => ({
        recipientEmail,
        folderId: file.folderId,
        folderName,
        type,
        title,
        message,
      })),
    );
  }
}
