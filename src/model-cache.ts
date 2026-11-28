import { openDB, type DBSchema } from 'idb';

interface ModelCacheDB extends DBSchema {
  files: {
    key: string;
    value: { url: string; body: Blob; headers: [string, string][]; status: number };
  };
}

export async function createModelCache() {
  const database = await openDB<ModelCacheDB>('papertrail-cpu-models', 1, {
    upgrade(db) { db.createObjectStore('files', { keyPath: 'url' }); },
  });
  return {
    async match(url: string): Promise<Response | undefined> {
      const file = await database.get('files', url);
      return file ? new Response(file.body, { headers: file.headers, status: file.status }) : undefined;
    },
    async put(url: string, response: Response) {
      if (!response.ok) throw new Error(`Cannot cache model file: HTTP ${response.status}.`);
      await database.put('files', {
        url, body: await response.blob(), headers: Array.from(response.headers.entries()), status: response.status,
      });
    },
  };
}
