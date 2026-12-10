export type Account = { id: string; email: string; displayName?: string; legacyOwner?: boolean };
import { serviceUrl } from '../collaboration/service-url';
export const apiBase = new URL(serviceUrl(import.meta.env.VITE_COLLABORATION_URL, location)).origin.replace(/^ws/, 'http');
