export const ENVIRONMENT_LEASE_MS = 15 * 60 * 1000;
export type EnvironmentStatus = 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';
export type EnvironmentView = { room: string; generation: string; status: EnvironmentStatus; createdAt: string; updatedAt: string; expiresAt: string; sourceHash: string; fileCount: number; error: string };
export const environmentActive = (status: EnvironmentStatus) => ['starting', 'ready', 'stopping'].includes(status);
