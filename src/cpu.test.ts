import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalAI } from './ai';
import type { CPURequest, CPUResponse } from './cpu-protocol';
import type { Source } from './types';

const sources: Source[] = [{
  documentId: 'doc', documentName: 'budget.txt', chunkId: 'chunk',
  location: 'Page 1', text: 'The budget is 4500.', score: 1,
}];

class MockWorker {
  static instance: MockWorker;
  onmessage?: (event: { data: CPUResponse }) => void;
  onerror?: (event: { message: string; preventDefault: () => void }) => void;
  onmessageerror?: () => void;
  terminate = vi.fn();
  failLoad = false;
  emptyAnswer = false;
  requests: CPURequest[] = [];

  constructor() { MockWorker.instance = this; }

  postMessage(request: CPURequest) {
    this.requests.push(request);
    if (request.type === 'stop') return;
    queueMicrotask(() => {
      if (request.type === 'load') {
        this.emit({ type: 'progress', id: request.id, text: 'Downloading CPU model: 50%' });
        if (this.failLoad) this.emit({ type: 'error', id: request.id, error: 'Model download failed' });
        else this.emit({ type: 'ready', id: request.id });
      } else {
        this.emit({ type: 'token', id: request.id, text: '4500' });
        this.emit({ type: 'result', id: request.id, text: this.emptyAnswer ? '' : '4500 [1]', stopped: false });
      }
    });
  }

  emit(response: CPUResponse) { this.onmessage?.({ data: response }); }
}

afterEach(() => vi.unstubAllGlobals());

describe('CPU inference worker bridge', () => {
  it('loads and answers without any WebGPU API, forwarding progress, tokens, and stop', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('Worker', MockWorker);
    const ai = new LocalAI();
    const progress = vi.fn();
    await ai.load(progress, 'cpu');
    expect(progress).toHaveBeenCalledWith('Downloading CPU model: 50%');
    const onToken = vi.fn();
    expect(await ai.answer('What is the budget?', sources, onToken)).toBe('4500 [1]');
    expect(onToken).toHaveBeenCalledWith('4500');
    const request = MockWorker.instance.requests.find(item => item.type === 'answer');
    expect(request?.type === 'answer' && request.prompt).toContain('The budget is 4500.');
    ai.stop();
    expect(MockWorker.instance.requests.at(-1)).toEqual({ type: 'stop' });
    ai.dispose();
    expect(MockWorker.instance.terminate).toHaveBeenCalledOnce();
  });

  it('exposes download failures and allows a clean retry', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const ai = new LocalAI();
    const loading = ai.load(vi.fn(), 'cpu');
    MockWorker.instance.failLoad = true;
    await expect(loading).rejects.toThrow('Model download failed');
    expect(MockWorker.instance.terminate).toHaveBeenCalledOnce();
    await ai.load(vi.fn(), 'cpu');
    expect(await ai.answer('budget', sources, vi.fn())).toBe('4500 [1]');
    ai.dispose();
  });

  it('reports empty generation and rejects pending work if the worker crashes', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const ai = new LocalAI();
    await ai.load(vi.fn(), 'cpu');
    MockWorker.instance.emptyAnswer = true;
    await expect(ai.answer('budget', sources, vi.fn())).rejects.toThrow('returned no answer');
    const answering = ai.answer('budget', sources, vi.fn());
    MockWorker.instance.onerror?.({ message: 'Out of memory', preventDefault: vi.fn() });
    await expect(answering).rejects.toThrow('Out of memory');
    expect(MockWorker.instance.terminate).toHaveBeenCalledOnce();
  });
});
