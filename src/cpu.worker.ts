import {
  env, AutoTokenizer, AutoModelForCausalLM,
  TextStreamer, InterruptableStoppingCriteria, StoppingCriteriaList,
  type PreTrainedTokenizer, type PreTrainedModel,
} from '@huggingface/transformers';
import { CPU_MODEL_ID, type CPURequest, type CPUResponse } from './cpu-protocol';
import { createModelCache } from './model-cache';

env.allowLocalModels = false;
env.useBrowserCache = false;
let tokenizer: PreTrainedTokenizer | undefined;
let model: PreTrainedModel | undefined;
let busy = false;
let interrupted = false;
const stopping = new InterruptableStoppingCriteria();
const respond = (response: CPUResponse) => self.postMessage(response);

self.onmessage = async (event: MessageEvent<CPURequest>) => {
  const request = event.data;
  if (request.type === 'stop') { interrupted = true; stopping.interrupt(); return; }
  if (busy) { respond({ type: 'error', id: request.id, error: 'CPU inference is already busy.' }); return; }
  busy = true;
  try {
    if (request.type === 'load') {
      const wasm = env.backends.onnx.wasm;
      if (!wasm) throw new Error('The WASM inference backend is not available.');
      wasm.wasmPaths = `${import.meta.env.BASE_URL}ort/`;
      wasm.numThreads = 1;
      wasm.proxy = false;
      const cache = await createModelCache();
      let cacheFailure: Error | undefined;
      env.useCustomCache = true;
      env.customCache = {
        match: cache.match,
        put: async (url: string, response: Response) => {
          try {
            await cache.put(url, response);
          } catch (error) {
            cacheFailure = new Error(`Could not save CPU model files in browser storage. Check available disk space and site storage permissions. ${error instanceof Error ? error.message : String(error)}`);
            throw cacheFailure;
          }
        },
      };
      respond({ type: 'progress', id: request.id, text: 'Loading CPU tokenizer...' });
      const localFilesOnly = !navigator.onLine;
      // Transformers.js requires local loading enabled to read cache-only while offline.
      env.allowLocalModels = localFilesOnly;
      tokenizer = await AutoTokenizer.from_pretrained(CPU_MODEL_ID, { local_files_only: localFilesOnly });
      model = await AutoModelForCausalLM.from_pretrained(CPU_MODEL_ID, {
        device: 'wasm',
        dtype: 'q4',
        local_files_only: localFilesOnly,
        progress_callback: progress => {
          const text = progress.status === 'progress'
            ? `Downloading ${progress.file}: ${Math.round(progress.progress)}%`
            : progress.status === 'ready' ? 'CPU model ready.' : 'Loading CPU model files...';
          respond({ type: 'progress', id: request.id, text });
        },
      });
      if (cacheFailure) throw cacheFailure;
      respond({ type: 'ready', id: request.id });
    } else {
      if (!model || !tokenizer) throw new Error('Load the CPU model first.');
      stopping.reset();
      interrupted = false;
      let text = '';
      const streamer = new TextStreamer(tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: token => {
          text += token;
          respond({ type: 'token', id: request.id, text });
        },
      });
      const prompt = tokenizer.apply_chat_template([
        { role: 'system', content: 'You are Papertrail. Answer only from supplied document excerpts.' },
        { role: 'user', content: request.prompt },
      ], { tokenize: false, add_generation_prompt: true });
      if (typeof prompt !== 'string') throw new Error('The CPU tokenizer returned an invalid chat prompt.');
      const inputs = tokenizer(prompt);
      if (inputs.input_ids.dims[1] > 4096) throw new Error('The CPU prompt exceeds 4,096 tokens. Shorten your question or select fewer documents.');
      const generationConfig = model.generation_config;
      if (!generationConfig) throw new Error('The CPU model is missing its generation configuration.');
      const criteria = new StoppingCriteriaList();
      criteria.push(stopping);
      await model.generate({
        inputs: inputs.input_ids,
        generation_config: { ...generationConfig, max_new_tokens: 256, do_sample: false, repetition_penalty: 1.1 },
        streamer,
        stopping_criteria: criteria,
      });
      respond({ type: 'result', id: request.id, text, stopped: interrupted });
    }
  } catch (error) {
    respond({ type: 'error', id: request.id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    busy = false;
  }
};
