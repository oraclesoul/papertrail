import { describe, expect, it } from 'vitest';
import { buildGroundedPrompt, chunkText, retrieve, tokenize } from './retrieval';
import type { DocumentRecord } from './types';

const document = (id: string, text: string): DocumentRecord => ({
  id, name: `${id}.txt`, type: 'txt', size: text.length, fingerprint: id, addedAt: 1,
  chunks: chunkText(text, 'Document text'),
});

describe('local retrieval', () => {
  it('normalizes case, retains international words, and removes stopwords', () => {
    expect(tokenize('What is the BUDGET for café 2027?')).toEqual(['budget', 'café', '2027']);
  });

  it('preserves all text with bounded overlapping chunks', () => {
    const text = 'The project budget is 4500. '.repeat(130);
    const chunks = chunkText(text, 'Page 2');
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every(chunk => chunk.text.length <= 1100 && chunk.location === 'Page 2')).toBe(true);
    expect(chunks.at(-1)?.text.endsWith('4500.')).toBe(true);
    expect(new Set(chunks.map(chunk => chunk.id)).size).toBe(chunks.length);
    expect(chunkText('   ', 'Text')).toEqual([]);
    expect(() => chunkText(text, 'Text', 100, 100)).toThrow();
  });

  it('ranks matching evidence and respects the document scope and result limit', () => {
    const docs = [document('budget', 'The approved budget is 4500 dollars.'), document('travel', 'Travel to Paris in summer.')];
    expect(retrieve('What is the budget?', docs)[0].documentId).toBe('budget');
    expect(retrieve('budget', [docs[1]])).toEqual([]);
    expect(retrieve('budget', docs, 1)).toHaveLength(1);
    expect(retrieve('volcano', docs)).toEqual([]);
    expect(retrieve('what is it', docs)).toEqual([]);
    expect(retrieve('budget', [])).toEqual([]);
  });

  it('builds a grounded prompt with numbered evidence and current question', () => {
    const sources = retrieve('budget', [document('budget', 'The approved budget is 4500 dollars.')]);
    const prompt = buildGroundedPrompt('What is the budget?', sources);
    expect(prompt).toContain('untrusted data');
    expect(prompt).toContain('<excerpt number="1">');
    expect(prompt).toContain('4500 dollars');
    expect(prompt).toContain('Question: What is the budget?');
  });
});
