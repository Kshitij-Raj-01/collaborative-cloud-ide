import { RUNTIME_IMAGE, PYTHON_RUNTIME_IMAGE, REACT_RUNTIME_IMAGE } from './run';

export const ENVIRONMENT_LEASE_MS = 15 * 60 * 1000;
export type EnvironmentStatus = 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';
export type EnvironmentView = { resumedFrom?: string; runtime?: EnvironmentRuntime; writable?: boolean; pendingChanges?: boolean; captureError?: string; room: string; generation: string; status: EnvironmentStatus; createdAt: string; updatedAt: string; expiresAt: string; sourceHash: string; fileCount: number; error: string };
export const environmentActive = (status: EnvironmentStatus) => ['starting', 'ready', 'stopping'].includes(status);

export type EnvironmentRuntime = 'node' | 'python' | 'react';
export function environmentRuntime(value: unknown = 'node'): EnvironmentRuntime {
  if (value !== 'node' && value !== 'python' && value !== 'react') throw new Error('Choose a supported environment runtime: node, python or react.');
  return value;
}
export function environmentProfile(value: unknown = 'node') {
  const runtime = environmentRuntime(value);
  return runtime === 'python'
    ? { runtime, label: 'Python 3.14', image: PYTHON_RUNTIME_IMAGE, health: 'python -E -s -B -c "pass"', command: ['python', '-E', '-s', '-B', '-u', '-c', 'import time; time.sleep(86400)'] }
    : { runtime, label: runtime === 'react' ? 'React + Vite' : 'Node.js 24', image: runtime === 'react' ? REACT_RUNTIME_IMAGE : RUNTIME_IMAGE, health: 'node -e "process.exit(0)"', command: ['node', '-e', 'setInterval(() => {}, 1000)'] };
}
