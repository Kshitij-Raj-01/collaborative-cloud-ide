export const RUNTIME_IMAGE = 'node:24-alpine';
export const PYTHON_RUNTIME_IMAGE = 'python:3.14-alpine';
export const REACT_RUNTIME_IMAGE = 'coderoom-react:node24-vite8';
const NODE_RUNTIME = { label: 'Node.js 24', image: RUNTIME_IMAGE, command: ['node', '--'] } as const;
const PYTHON_RUNTIME = { label: 'Python 3.14', image: PYTHON_RUNTIME_IMAGE, command: ['python', '-E', '-s', '-B', '-u', '--'] } as const;
// A source extension selects a fixed server-controlled runtime, never an image or shell supplied by a client.
export function fileRuntime(path: string) {
  return /\.py$/i.test(path) ? PYTHON_RUNTIME : /\.(?:[cm]?js|[cm]?ts)$/i.test(path) ? NODE_RUNTIME : null;
}
export const RUN_TIMEOUT_MS = 5000;
export const RUN_OUTPUT_BYTES = 65536;
export type RunStatus = 'preparing' | 'running' | 'stopping' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'output_limit' | 'interrupted';
export type RunView = { id: string; room: string; fileId: string; path: string; status: RunStatus; createdAt: string; finishedAt: string | null; exitCode: number | null; stdout: string; stderr: string; error: string; snapshotHash: string };
// Poll summaries without transferring every saved output on each refresh.
export type RunSummary = Omit<RunView, 'stdout' | 'stderr' | 'error'>;
export function runActive(status: RunStatus) { return ['preparing', 'running', 'stopping'].includes(status); }
export function runnableFile(path: string) { return fileRuntime(path) !== null; }

export const RUN_INPUT_BYTES = 2048;
export function runInput(value: unknown = ''): string {
  if (typeof value !== 'string') throw new Error('Standard input must be text.');
  const text = value.replace(/\r\n?/g, '\n');
  if (new TextEncoder().encode(text).length > RUN_INPUT_BYTES) throw new Error('Standard input exceeds 2048 UTF-8 bytes.');
  return text;
}
