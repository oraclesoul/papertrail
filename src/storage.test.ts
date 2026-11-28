import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearWorkspace, deleteDocument, loadWorkspace, saveConversation, saveDocuments } from './storage';
import type { DocumentRecord } from './types';

const doc: DocumentRecord = {
  id: 'test-doc', name: 'policy.txt', size: 40, type: 'txt', fingerprint: 'abc', addedAt: 1,
  chunks: [{ id: 'chunk-1', text: 'The budget is 4500.', location: 'Page 1' }],
};

beforeEach(clearWorkspace);

describe('IndexedDB persistence', () => {
  it('saves and reloads document chunks and conversations', async () => {
    await saveDocuments([doc]);
    await saveConversation({ id: 'chat', title: 'Budget', updatedAt: 1, messages: [{ id: 'q', role: 'user', content: 'Budget?' }] });
    const workspace = await loadWorkspace();
    expect(workspace.documents).toEqual([doc]);
    expect(workspace.conversations[0].messages[0].content).toBe('Budget?');
  });

  it('removes indexed documents without deleting history and clears both stores on request', async () => {
    await saveDocuments([doc]);
    await saveConversation({ id: 'chat', title: 'Budget', updatedAt: 1, messages: [] });
    await deleteDocument(doc.id);
    expect((await loadWorkspace()).documents).toEqual([]);
    expect((await loadWorkspace()).conversations).toHaveLength(1);
    await clearWorkspace();
    expect(await loadWorkspace()).toEqual({ documents: [], conversations: [] });
  });
});
