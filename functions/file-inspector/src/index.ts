import { CloudEvent, cloudEvent } from '@google-cloud/functions-framework';
import { Storage } from '@google-cloud/storage';
import {
  InspectorStorageClient,
  handleFileUploadedEvent,
  parseFileUploadedPayload,
} from './handler';

interface PubSubCloudEventData {
  message?: {
    data?: string;
    messageId?: string;
  };
}

const gcs = new Storage();

function createGcsStorageClient(bucketName: string): InspectorStorageClient {
  const bucket = gcs.bucket(bucketName);
  return {
    async download(key: string): Promise<Buffer> {
      const [contents] = await bucket.file(key).download();
      return contents;
    },
    async upload(key: string, buffer: Buffer, contentType: string): Promise<void> {
      await bucket.file(key).save(buffer, {
        contentType,
        resumable: false,
      });
    },
    async deleteObject(key: string): Promise<void> {
      try {
        await bucket.file(key).delete({ ignoreNotFound: true });
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        if (code !== 404 && code !== '404') {
          throw err;
        }
      }
    },
  };
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

cloudEvent(
  'inspectUploadedFile',
  async (event: CloudEvent<PubSubCloudEventData>) => {
    const encodedData = event.data?.message?.data;
    if (!encodedData) {
      throw new Error('Pub/Sub CloudEvent missing message.data');
    }

    const decodedJson = Buffer.from(encodedData, 'base64').toString('utf8');
    const parsed = JSON.parse(decodedJson) as unknown;
    const payload = parseFileUploadedPayload(parsed);

    const bucketName = requireEnv('GCS_BUCKET_NAME');
    const backendUrl = requireEnv('BACKEND_URL');
    const internalSecret = requireEnv('INTERNAL_CALLBACK_SECRET');

    const result = await handleFileUploadedEvent(payload, {
      storage: createGcsStorageClient(bucketName),
      backendUrl,
      internalSecret,
    });

    console.log(
      JSON.stringify({
        severity: result.scanStatus === 'QUARANTINED' ? 'WARNING' : 'INFO',
        event: 'FILE_INSPECTION_COMPLETED',
        fileId: payload.fileId,
        folderId: payload.folderId,
        scanStatus: result.scanStatus,
        scanReason: result.scanReason,
        sha256: result.sha256,
        previewKey: result.previewKey,
        storageDeleted: result.storageDeleted,
      }),
    );
  },
);
