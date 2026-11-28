import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createModelCache } from './model-cache';

describe('CPU model IndexedDB cache', () => {
  it('persists model bytes and restores response headers across cache instances', async () => {
    const cache = await createModelCache();
    const url = 'https://huggingface.co/test/model/resolve/main/model.onnx';
    const bytes = new Uint8Array([1, 2, 3, 4, 255]);
    await cache.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
    const reopened = await createModelCache();
    const response = await reopened.match(url);
    expect(response?.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(bytes);
    expect(await reopened.match('missing')).toBeUndefined();
  });

  it('does not store failed download responses', async () => {
    const cache = await createModelCache();
    await expect(cache.put('failed', new Response('missing', { status: 404 }))).rejects.toThrow('HTTP 404');
    expect(await cache.match('failed')).toBeUndefined();
  });
});
