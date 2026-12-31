import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { FileEntity } from '../database/entities/file.entity';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { FileScanProcessorService } from './file-scan-processor.service';

describe('FileScanProcessorService', () => {
  let fileRepo: { findOne: jest.Mock; save: jest.Mock };
  let memberRepo: { find: jest.Mock };
  let notificationsService: { createManyNotifications: jest.Mock };
  let service: FileScanProcessorService;

  beforeEach(() => {
    fileRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (entity) => entity),
    };
    memberRepo = {
      find: jest.fn().mockResolvedValue([{ email: 'bob@sharemai.local' }]),
    };
    notificationsService = {
      createManyNotifications: jest.fn().mockResolvedValue(undefined),
    };
    service = new FileScanProcessorService(
      fileRepo as unknown as Repository<FileEntity>,
      memberRepo as unknown as Repository<FolderMemberEntity>,
      notificationsService as unknown as NotificationsService,
    );
  });

  it('throws 404 when file does not exist', async () => {
    fileRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.applyScanResult('missing-id', { scanStatus: 'VERIFIED' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('updates file to QUARANTINED, clears storageKey when storageDeleted=true, emits structured FILE_QUARANTINED JSON log, and notifies participants idempotently', async () => {
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    try {
      const fileRecord: Partial<FileEntity> = {
        id: 'file-1',
        folderId: 'folder-1',
        originalName: 'fake.png',
        storageKey: 'rooms/folder-1/fake.png',
        previewKey: null,
        scanStatus: 'SCANNING',
        scannedAt: null,
        uploadedByUserId: 'u-bob',
        uploadedByUser: { email: 'bob@sharemai.local' } as FileEntity['uploadedByUser'],
        folder: {
          name: 'design_room',
          owner: { email: 'alice@sharemai.local' },
        } as FileEntity['folder'],
      };
      fileRepo.findOne.mockResolvedValue(fileRecord);

      const first = await service.applyScanResult('file-1', {
        scanStatus: 'QUARANTINED',
        scanReason: 'Blocked active HTML, SVG, or script content',
        sha256: 'a'.repeat(64),
        storageDeleted: true,
      });

      expect(first).toEqual({
        updated: true,
        fileId: 'file-1',
        scanStatus: 'QUARANTINED',
      });
      expect(fileRecord.storageKey).toBe('');
      expect(fileRecord.scannedAt).toBeInstanceOf(Date);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const parsedLog = JSON.parse(warnSpy.mock.calls[0][0] as string) as Record<
        string,
        unknown
      >;
      expect(parsedLog).toMatchObject({
        severity: 'WARNING',
        event: 'FILE_QUARANTINED',
        folderName: 'design_room',
        fileId: 'file-1',
        originalName: 'fake.png',
      });
      expect(notificationsService.createManyNotifications).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            recipientEmail: 'bob@sharemai.local',
            type: 'FILE_QUARANTINED',
          }),
          expect.objectContaining({
            recipientEmail: 'alice@sharemai.local',
            type: 'FILE_QUARANTINED',
          }),
        ]),
      );

      // Duplicate delivery is idempotent
      notificationsService.createManyNotifications.mockClear();
      warnSpy.mockClear();
      const duplicate = await service.applyScanResult('file-1', {
        scanStatus: 'QUARANTINED',
        scanReason: 'Blocked active HTML, SVG, or script content',
        sha256: 'a'.repeat(64),
        storageDeleted: true,
      });
      expect(duplicate).toEqual({
        updated: false,
        fileId: 'file-1',
        scanStatus: 'QUARANTINED',
      });
      expect(notificationsService.createManyNotifications).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();

      // Conflicting late VERIFIED callback must NEVER flip an already QUARANTINED file
      const conflictingFlip = await service.applyScanResult('file-1', {
        scanStatus: 'VERIFIED',
        sha256: 'a'.repeat(64),
      });
      expect(conflictingFlip).toEqual({
        updated: false,
        fileId: 'file-1',
        scanStatus: 'QUARANTINED',
      });
      expect(fileRecord.scanStatus).toBe('QUARANTINED');
      expect(notificationsService.createManyNotifications).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
