export type WorkspaceMetadata = { name: string; nameVersion: number; updatedAt: string };
export type WorkspaceSummary = WorkspaceMetadata & { room: string; fileCount: number; role?: 'owner' | 'collaborator' };

export function validateWorkspaceName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Enter a workspace name.');
  const name = value.normalize('NFC').trim();
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Use a workspace name of 1–80 characters without control characters.');
  return name;
}
