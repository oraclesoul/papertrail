import type { WebWorkerMLCEngine } from '@mlc-ai/web-llm';
import { buildGroundedPrompt } from './retrieval';
import type { Source } from './types';
import { CPUAI } from './cpu';

export const MODEL_ID = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
export type AIBackend = 'cpu' | 'webgpu';

export class LocalAI {
  private engine?: WebWorkerMLCEngine;
  private worker?: Worker;
  private cpu?: CPUAI;

  async load(onProgress: (text: string) => void, backend: AIBackend = 'webgpu') {
    if (backend === 'cpu') {
      this.cpu = new CPUAI();
      try {
        await this.cpu.load(onProgress);
      } catch (error) {
        this.cpu = undefined;
        throw error;
      }
      return;
    }
    if (!navigator.gpu) throw new Error('WebGPU is not available. Choose CPU / WASM, or open Papertrail in standalone Chrome or Edge with hardware acceleration.');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No usable WebGPU adapter is available. Choose CPU / WASM for machines without GPU access, including many virtual machines, remote desktops, and embedded VS Code browsers.');
    if (!adapter.features.has('shader-f16')) throw new Error('This GPU does not support shader-f16 required by the GPU model. Choose CPU / WASM instead.');
    this.worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    try {
      const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm');
      this.engine = await CreateWebWorkerMLCEngine(this.worker, MODEL_ID, {
        initProgressCallback: report => onProgress(report.text),
      }, { context_window_size: 4096 });
    } catch (error) {
      this.worker.terminate();
      this.worker = undefined;
      throw error;
    }
  }

  async answer(question: string, sources: Source[], onToken: (text: string) => void) {
    if (this.cpu) return this.cpu.answer(question, sources, onToken);
    if (!this.engine) throw new Error('Load the local AI model first.');
    const stream = await this.engine.chat.completions.create({
      messages: [
        { role: 'system', content: 'You are Papertrail, a document question-answering assistant. Answer only from supplied excerpts.' },
        { role: 'user', content: buildGroundedPrompt(question, sources) },
      ],
      stream: true,
      temperature: 0.2,
      max_tokens: 600,
    });
    let text = '';
    for await (const part of stream) {
      text += part.choices[0]?.delta.content ?? '';
      onToken(text);
    }
    if (!text.trim()) throw new Error('The local model returned no answer. Try a shorter question.');
    return text;
  }

  stop() {
    this.cpu?.stop();
    this.engine?.interruptGenerate();
  }

  dispose() {
    this.cpu?.dispose();
    this.cpu = undefined;
    this.worker?.terminate();
    this.engine = undefined;
    this.worker = undefined;
  }
}
