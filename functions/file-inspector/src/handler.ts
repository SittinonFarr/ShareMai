import { FileInspectionOutcome, inspectFileBuffer } from './inspector';

export interface FileUploadedEventPayload {
  fileId: string;
  folderId: string;
  storageKey: string;
  originalName: string;
  declaredMimeType: string;
}

export interface InspectorStorageClient {
  download(key: string): Promise<Buffer>;
  upload(key: string, buffer: Buffer, contentType: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
}

export interface ScanCallbackBody {
  scanStatus: 'VERIFIED' | 'QUARANTINED';
  scanReason: string | null;
  sha256: string;
  previewKey: string | null;
  previewSnippet: string | null;
  storageDeleted: boolean;
}

export interface HandleEventDeps {
  storage: InspectorStorageClient;
  backendUrl: string;
  internalSecret: string;
  fetchImpl?: typeof fetch;
}

export function parseFileUploadedPayload(raw: unknown): FileUploadedEventPayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid file-uploaded event payload');
  }
  const candidate = raw as Partial<FileUploadedEventPayload>;
  if (
    typeof candidate.fileId !== 'string' ||
    !candidate.fileId.trim() ||
    typeof candidate.folderId !== 'string' ||
    !candidate.folderId.trim() ||
    typeof candidate.storageKey !== 'string' ||
    !candidate.storageKey.trim() ||
    typeof candidate.originalName !== 'string' ||
    !candidate.originalName.trim()
  ) {
    throw new Error('Missing required fields in file-uploaded event payload');
  }

  return {
    fileId: candidate.fileId.trim(),
    folderId: candidate.folderId.trim(),
    storageKey: candidate.storageKey.trim(),
    originalName: candidate.originalName.trim(),
    declaredMimeType:
      typeof candidate.declaredMimeType === 'string' &&
      candidate.declaredMimeType.trim()
        ? candidate.declaredMimeType.trim()
        : 'application/octet-stream',
  };
}

export async function handleFileUploadedEvent(
  payload: FileUploadedEventPayload,
  deps: HandleEventDeps,
): Promise<FileInspectionOutcome & { storageDeleted: boolean }> {
  const buffer = await deps.storage.download(payload.storageKey);

  const outcome = await inspectFileBuffer({
    buffer,
    originalName: payload.originalName,
    declaredMimeType: payload.declaredMimeType,
    folderId: payload.folderId,
    fileId: payload.fileId,
  });

  let storageDeleted = false;
  if (outcome.scanStatus === 'VERIFIED') {
    if (outcome.previewKey && outcome.thumbnailBuffer) {
      await deps.storage.upload(
        outcome.previewKey,
        outcome.thumbnailBuffer,
        'image/webp',
      );
    }
  } else {
    await deps.storage.deleteObject(payload.storageKey);
    storageDeleted = true;
  }

  const normalizedBackendUrl = deps.backendUrl.replace(/\/+$/, '');
  const callbackUrl = `${normalizedBackendUrl}/api/internal/files/${encodeURIComponent(payload.fileId)}/scan-result`;
  const body: ScanCallbackBody = {
    scanStatus: outcome.scanStatus,
    scanReason: outcome.scanReason,
    sha256: outcome.sha256,
    previewKey: outcome.previewKey,
    previewSnippet: outcome.previewSnippet,
    storageDeleted,
  };

  const fetchFn = deps.fetchImpl ?? fetch;
  const response = await fetchFn(callbackUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Internal-Secret': deps.internalSecret,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const responseText = await response.text().catch(() => '');
    throw new Error(
      `Scan callback failed with HTTP ${response.status}: ${responseText}`,
    );
  }

  return { ...outcome, storageDeleted };
}
