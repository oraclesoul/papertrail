import { openDB, type DBSchema } from 'idb';
import type { Conversation, DocumentRecord } from './types';

interface PapertrailDB extends DBSchema {
  documents: { key: string; value: DocumentRecord };
  conversations: { key: string; value: Conversation };
}

const db = () => openDB<PapertrailDB>('papertrail', 1, {
  upgrade(database) {
    database.createObjectStore('documents', { keyPath: 'id' });
    database.createObjectStore('conversations', { keyPath: 'id' });
  },
});

export async function loadWorkspace() {
  const database = await db();
  return {
    documents: await database.getAll('documents'),
    conversations: (await database.getAll('conversations')).sort((a, b) => b.updatedAt - a.updatedAt),
  };
}

export async function saveDocuments(documents: DocumentRecord[]) {
  const database = await db();
  const transaction = database.transaction('documents', 'readwrite');
  await Promise.all(documents.map(document => transaction.store.put(document)));
  await transaction.done;
}

export async function deleteDocument(id: string) {
  return (await db()).delete('documents', id);
}

export async function saveConversation(conversation: Conversation) {
  return (await db()).put('conversations', conversation);
}

export async function clearWorkspace() {
  const database = await db();
  const transaction = database.transaction(['documents', 'conversations'], 'readwrite');
  await Promise.all([
    transaction.objectStore('documents').clear(),
    transaction.objectStore('conversations').clear(),
  ]);
  await transaction.done;
}
