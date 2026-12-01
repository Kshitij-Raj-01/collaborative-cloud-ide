export const RUNTIME_IMAGE = 'node:24-alpine';
export const RUN_TIMEOUT_MS = 5000;
export const RUN_OUTPUT_BYTES = 65536;
export type RunStatus = 'preparing' | 'running' | 'stopping' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'output_limit' | 'interrupted';
export type RunView = { id: string; room: string; fileId: string; path: string; status: RunStatus; createdAt: string; finishedAt: string | null; exitCode: number | null; stdout: string; stderr: string; error: string; snapshotHash: string };
export function runActive(status: RunStatus) { return ['preparing', 'running', 'stopping'].includes(status); }
export function runnableFile(path: string) { return /\.(?:[cm]?js|[cm]?ts)$/i.test(path); }
