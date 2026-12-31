import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../config/env.validation';
import { StorageProvider } from '../storage/storage.interface';
import {
  FileInspectionDispatcher,
  PubSubPublisherClient,
} from './file-inspection.dispatcher';
import { FileScanProcessorService } from './file-scan-processor.service';

describe('FileInspectionDispatcher', () => {
  let storageProvider: jest.Mocked<StorageProvider>;
  let scanProcessor: { applyScanResult: jest.Mock };

  beforeEach(() => {
    storageProvider = {
      upload: jest.fn().mockResolvedValue(undefined),
      readObject: jest.fn(),
      getDownloadUrl: jest.fn(),
      getPreviewUrl: jest.fn(),
      deleteObjects: jest.fn().mockResolvedValue(undefined),
    };
    scanProcessor = {
      applyScanResult: jest.fn().mockResolvedValue({ updated: true }),
    };
  });

  it('publishes JSON event to Pub/Sub topic when INSPECTOR_MODE=pubsub', async () => {
    const publishMessage = jest.fn().mockResolvedValue('msg-1');
    const pubSubClient: PubSubPublisherClient = {
      topic: jest.fn().mockReturnValue({ publishMessage }),
    };
    const configService = {
      get: (key: keyof EnvConfig) => {
        if (key === 'INSPECTOR_MODE') return 'pubsub';
        if (key === 'PUBSUB_FILE_UPLOADED_TOPIC') return 'sharemai-file-uploaded';
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;

    const dispatcher = new FileInspectionDispatcher(
      configService,
      storageProvider,
      scanProcessor as unknown as FileScanProcessorService,
      pubSubClient,
    );

    const payload = {
      fileId: 'file-1',
      folderId: 'folder-1',
      storageKey: 'rooms/folder-1/file-1-a.txt',
      originalName: 'a.txt',
      declaredMimeType: 'text/plain',
    };
    await dispatcher.dispatchFileUploaded(payload);

    expect(pubSubClient.topic).toHaveBeenCalledWith('sharemai-file-uploaded');
    expect(publishMessage).toHaveBeenCalledTimes(1);
    const sentBuffer = publishMessage.mock.calls[0][0].data as Buffer;
    expect(JSON.parse(sentBuffer.toString('utf8'))).toEqual(payload);
    expect(storageProvider.readObject).not.toHaveBeenCalled();
  });

  it('runs local in-process inspection and deletes quarantined objects immediately when INSPECTOR_MODE=local', async () => {
    storageProvider.readObject.mockResolvedValueOnce(
      Buffer.from('<html><script>evil()</script></html>'),
    );
    const configService = {
      get: (key: keyof EnvConfig) =>
        key === 'INSPECTOR_MODE' ? 'local' : undefined,
    } as unknown as ConfigService<EnvConfig, true>;

    const dispatcher = new FileInspectionDispatcher(
      configService,
      storageProvider,
      scanProcessor as unknown as FileScanProcessorService,
    );

    await dispatcher.dispatchFileUploaded({
      fileId: 'file-bad',
      folderId: 'folder-1',
      storageKey: 'rooms/folder-1/fake.png',
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
    });
    await dispatcher.waitForPendingLocalInspections();

    expect(storageProvider.deleteObjects).toHaveBeenCalledWith([
      'rooms/folder-1/fake.png',
    ]);
    expect(scanProcessor.applyScanResult).toHaveBeenCalledWith(
      'file-bad',
      expect.objectContaining({
        scanStatus: 'QUARANTINED',
        storageDeleted: true,
      }),
    );
  });
});
