import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Source } from './types';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  interrupt: vi.fn(),
  load: vi.fn(),
  terminate: vi.fn(),
}));

vi.mock('@mlc-ai/web-llm', () => ({
  CreateWebWorkerMLCEngine: mocks.load,
}));

import { LocalAI, MODEL_ID } from './ai';

const sources: Source[] = [{
  documentId: 'doc', documentName: 'budget.txt', chunkId: 'chunk',
  location: 'Page 1', text: 'The budget is 4500.', score: 1,
}];

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

function setup() {
  vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockResolvedValue({ features: new Set(['shader-f16']) }) } });
  vi.stubGlobal('Worker', class { terminate = mocks.terminate; });
  mocks.load.mockResolvedValue({ chat: { completions: { create: mocks.create } }, interruptGenerate: mocks.interrupt });
}

describe('local AI contract', () => {
  it('reports unsupported WebGPU instead of returning a fake answer', async () => {
    vi.stubGlobal('navigator', {});
    await expect(new LocalAI().load(vi.fn())).rejects.toThrow('WebGPU');
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('rejects missing adapters before creating a worker or downloading a model', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockResolvedValue(null) } });
    await expect(new LocalAI().load(vi.fn())).rejects.toThrow('Choose CPU / WASM');
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('rejects adapters without the GPU model required precision feature', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockResolvedValue({ features: new Set() }) } });
    await expect(new LocalAI().load(vi.fn())).rejects.toThrow('shader-f16');
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('loads the configured model, streams grounded answers, and interrupts generation', async () => {
    setup();
    mocks.create.mockImplementation(async function* () {
      yield { choices: [{ delta: { content: '4500' } }] };
      yield { choices: [{ delta: { content: ' [1]' } }] };
    });
    const ai = new LocalAI();
    await ai.load(vi.fn());
    expect(mocks.load.mock.calls[0][1]).toBe(MODEL_ID);
    const onToken = vi.fn();
    expect(await ai.answer('What is the budget?', sources, onToken)).toBe('4500 [1]');
    expect(onToken.mock.calls.map(call => call[0])).toEqual(['4500', '4500 [1]']);
    const request = mocks.create.mock.calls[0][0];
    expect(request.stream).toBe(true);
    expect(request.messages[1].content).toContain('The budget is 4500.');
    ai.stop();
    expect(mocks.interrupt).toHaveBeenCalledOnce();
    ai.dispose();
    expect(mocks.terminate).toHaveBeenCalledOnce();
  });

  it('cleans up a failed model load and exposes inference failures', async () => {
    setup();
    mocks.load.mockRejectedValueOnce(new Error('GPU out of memory'));
    const ai = new LocalAI();
    await expect(ai.load(vi.fn())).rejects.toThrow('GPU out of memory');
    expect(mocks.terminate).toHaveBeenCalledOnce();
    await ai.load(vi.fn());
    mocks.create.mockRejectedValueOnce(new Error('Inference failed'));
    await expect(ai.answer('budget', sources, vi.fn())).rejects.toThrow('Inference failed');
  });
});
