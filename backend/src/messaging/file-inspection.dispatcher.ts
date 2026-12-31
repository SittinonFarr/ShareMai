import { PubSub } from '@google-cloud/pubsub';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../config/env.validation';
import {
  STORAGE_PROVIDER,
  StorageProvider,
} from '../storage/storage.interface';
import { inspectFileBuffer } from './file-inspector.util';
import { FileScanProcessorService } from './file-scan-processor.service';

export interface FileUploadedEvent {
  fileId: string;
  folderId: string;
  storageKey: string;
  originalName: string;
  declaredMimeType: string;
}

export const PUBSUB_CLIENT = 'PUBSUB_CLIENT';

export interface PubSubPublisherClient {
  topic(name: string): {
    publishMessage(message: { data: Buffer }): Promise<string>;
  };
}

@Injectable()
export class FileInspectionDispatcher implements OnModuleDestroy {
  private readonly logger = new Logger(FileInspectionDispatcher.name);
  private readonly pendingLocalTasks = new Set<Promise<void>>();
  private readonly pubSubClient: PubSubPublisherClient | null;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    @Inject(STORAGE_PROVIDER)
    private readonly storageProvider: StorageProvider,
    private readonly fileScanProcessor: FileScanProcessorService,
    @Optional()
    @Inject(PUBSUB_CLIENT)
    injectedPubSubClient?: PubSubPublisherClient,
  ) {
    const mode = this.configService.get('INSPECTOR_MODE', { infer: true });
    if (injectedPubSubClient) {
      this.pubSubClient = injectedPubSubClient;
    } else if (mode === 'pubsub') {
      this.pubSubClient = new PubSub();
    } else {
      this.pubSubClient = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.waitForPendingLocalInspections();
  }

  async waitForPendingLocalInspections(): Promise<void> {
    if (this.pendingLocalTasks.size === 0) {
      return;
    }
    await Promise.allSettled(Array.from(this.pendingLocalTasks));
  }

  async dispatchFileUploaded(event: FileUploadedEvent): Promise<void> {
    const mode = this.configService.get('INSPECTOR_MODE', { infer: true });
    if (mode === 'pubsub') {
      const topicName = this.configService.get('PUBSUB_FILE_UPLOADED_TOPIC', {
        infer: true,
      });
      const client = this.pubSubClient ?? new PubSub();
      const data = Buffer.from(JSON.stringify(event), 'utf8');
      await client.topic(topicName).publishMessage({ data });
      return;
    }

    // Local offline mode: run the exact same inspection logic asynchronously in-process
    const task = this.runLocalInspection(event).catch((error) => {
      this.logger.error(
        `Local in-process inspection failed for file ${event.fileId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });

    this.pendingLocalTasks.add(task);
    void task.finally(() => {
      this.pendingLocalTasks.delete(task);
    });
  }

  private async runLocalInspection(event: FileUploadedEvent): Promise<void> {
    const buffer = await this.storageProvider.readObject(event.storageKey);
    const outcome = await inspectFileBuffer({
      buffer,
      originalName: event.originalName,
      declaredMimeType: event.declaredMimeType,
      folderId: event.folderId,
      fileId: event.fileId,
    });

    let storageDeleted = false;
    if (outcome.scanStatus === 'VERIFIED') {
      if (outcome.previewKey && outcome.thumbnailBuffer) {
        await this.storageProvider.upload(
          outcome.previewKey,
          outcome.thumbnailBuffer,
          'image/webp',
        );
      }
    } else {
      await this.storageProvider.deleteObjects([event.storageKey]);
      storageDeleted = true;
    }

    await this.fileScanProcessor.applyScanResult(event.fileId, {
      scanStatus: outcome.scanStatus,
      scanReason: outcome.scanReason,
      sha256: outcome.sha256,
      previewKey: outcome.previewKey,
      previewSnippet: outcome.previewSnippet,
      storageDeleted,
    });
  }
}
