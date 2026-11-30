export type Account = { id: string; email: string; legacyOwner?: boolean };
export const apiBase = (import.meta.env.VITE_COLLABORATION_URL || `ws://${location.hostname}:1234`).replace(/^ws/, 'http');
