import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  InspectorStorageClient,
  ScanCallbackBody,
  handleFileUploadedEvent,
} from './handler';

describe('handleFileUploadedEvent', () => {
  it('uploads WebP thumbnail and sends X-Internal-Secret callback for verified PNG', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 4,
        background: { r: 20, g: 160, b: 120, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const uploaded: Array<{ key: string; contentType: string; size: number }> = [];
    const deleted: string[] = [];
    const storage: InspectorStorageClient = {
      async download() {
        return pngBuffer;
      },
      async upload(key, buffer, contentType) {
        uploaded.push({ key, contentType, size: buffer.length });
      },
      async deleteObject(key) {
        deleted.push(key);
      },
    };

    let callbackUrl = '';
    let callbackSecret = '';
    let callbackBody: ScanCallbackBody | null = null;
    const fetchMock = (async (url: string | URL | Request, init?: RequestInit) => {
      callbackUrl = String(url);
      const headers = init?.headers as Record<string, string>;
      callbackSecret = headers['X-Internal-Secret'];
      callbackBody = JSON.parse(String(init?.body)) as ScanCallbackBody;
      return new Response(JSON.stringify({ updated: true }), { status: 200 });
    }) as typeof fetch;

    const result = await handleFileUploadedEvent(
      {
        fileId: 'file-10',
        folderId: 'folder-1',
        storageKey: 'rooms/folder-1/file-10-chart.png',
        originalName: 'chart.png',
        declaredMimeType: 'image/png',
      },
      {
        storage,
        backendUrl: 'https://backend.example.com/',
        internalSecret: 'super-secret-callback-token',
        fetchImpl: fetchMock,
      },
    );

    assert.equal(result.scanStatus, 'VERIFIED');
    assert.equal(result.storageDeleted, false);
    assert.equal(deleted.length, 0);
    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0].key, 'previews/folder-1/file-10.webp');
    assert.equal(uploaded[0].contentType, 'image/webp');
    assert.equal(
      callbackUrl,
      'https://backend.example.com/api/internal/files/file-10/scan-result',
    );
    assert.equal(callbackSecret, 'super-secret-callback-token');
    assert.equal(callbackBody!.scanStatus, 'VERIFIED');
    assert.equal(callbackBody!.storageDeleted, false);
  });

  it('deletes GCS object immediately when QUARANTINED and reports storageDeleted=true', async () => {
    const deleted: string[] = [];
    const storage: InspectorStorageClient = {
      async download() {
        return Buffer.from('<html><script>evil()</script></html>');
      },
      async upload() {
        throw new Error('should not upload preview for quarantined file');
      },
      async deleteObject(key) {
        deleted.push(key);
      },
    };

    let callbackBody: ScanCallbackBody | null = null;
    const fetchMock = (async (_url: string | URL | Request, init?: RequestInit) => {
      callbackBody = JSON.parse(String(init?.body)) as ScanCallbackBody;
      return new Response(JSON.stringify({ updated: true }), { status: 200 });
    }) as typeof fetch;

    const result = await handleFileUploadedEvent(
      {
        fileId: 'file-bad',
        folderId: 'folder-1',
        storageKey: 'rooms/folder-1/file-bad-fake.png',
        originalName: 'fake.png',
        declaredMimeType: 'image/png',
      },
      {
        storage,
        backendUrl: 'https://backend.example.com',
        internalSecret: 'secret-123',
        fetchImpl: fetchMock,
      },
    );

    assert.equal(result.scanStatus, 'QUARANTINED');
    assert.equal(result.storageDeleted, true);
    assert.deepEqual(deleted, ['rooms/folder-1/file-bad-fake.png']);
    assert.equal(callbackBody!.scanStatus, 'QUARANTINED');
    assert.equal(callbackBody!.storageDeleted, true);
  });
});
