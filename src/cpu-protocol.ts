export const CPU_MODEL_ID = 'HuggingFaceTB/SmolLM2-360M-Instruct';

export type CPURequest =
  | { type: 'load'; id: string }
  | { type: 'answer'; id: string; prompt: string }
  | { type: 'stop' };

export type CPUResponse =
  | { type: 'progress'; id: string; text: string }
  | { type: 'token'; id: string; text: string }
  | { type: 'ready'; id: string }
  | { type: 'result'; id: string; text: string; stopped: boolean }
  | { type: 'error'; id: string; error: string };
