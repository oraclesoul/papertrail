import { buildGroundedPrompt } from './retrieval';
import type { CPURequest, CPUResponse } from './cpu-protocol';
import type { Source } from './types';

interface PendingRequest {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  update: (text: string) => void;
}

export class CPUAI {
  private worker?: Worker;
  private pending = new Map<string, PendingRequest>();

  async load(onProgress: (text: string) => void) {
    this.worker = new Worker(new URL('./cpu.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<CPUResponse>) => {
      const response = event.data;
      const request = this.pending.get(response.id);
      if (!request) return;
      if (response.type === 'progress' || response.type === 'token') {
        request.update(response.text);
        return;
      }
      this.pending.delete(response.id);
      if (response.type === 'error') request.reject(new Error(response.error));
      else request.resolve(response.type === 'result'
        ? (response.stopped && !response.text.trim() ? '[Generation stopped before any answer was generated.]' : response.text)
        : '');
    };
    this.worker.onerror = event => {
      event.preventDefault();
      this.fail(new Error(`CPU worker failed: ${event.message || 'Unable to run the local inference worker.'}`));
    };
    this.worker.onmessageerror = () => this.fail(new Error('Could not read a response from the CPU inference worker.'));
    try {
      await this.request({ type: 'load', id: crypto.randomUUID() }, onProgress);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  async answer(question: string, sources: Source[], onToken: (text: string) => void) {
    const text = await this.request({
      type: 'answer', id: crypto.randomUUID(), prompt: buildGroundedPrompt(question, sources),
    }, onToken);
    if (!text.trim()) throw new Error('The CPU model returned no answer. Try a shorter question.');
    return text;
  }

  private request(request: Exclude<CPURequest, { type: 'stop' }>, update: (text: string) => void) {
    return new Promise<string>((resolve, reject) => {
      if (!this.worker) { reject(new Error('Load the CPU model first.')); return; }
      this.pending.set(request.id, { resolve, reject, update });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(request.id);
        reject(error);
      }
    });
  }

  private fail(error: Error) {
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = undefined;
  }

  stop() {
    if (this.worker) this.worker.postMessage({ type: 'stop' } satisfies CPURequest);
  }

  dispose() {
    this.fail(new Error('The CPU inference worker was stopped.'));
  }
}
