import type { EditorAction } from '../editor/palette';

export type ExtensionInput = Readonly<{ path: string; text: string; selection: Readonly<{ start: number; end: number }> }>;
export type ExtensionEdit = { start: number; end: number; text: string };
export type ExtensionCommand = {
  id: string;
  label: string;
  keywords: string;
  supports: (input: ExtensionInput) => boolean;
  edit: (input: ExtensionInput) => ExtensionEdit | null;
};
export type CodeRoomExtension = { id: string; name: string; description: string; commands: readonly ExtensionCommand[] };

export function extensionActions(extensions: readonly CodeRoomExtension[], enabled: readonly string[], input: ExtensionInput | null, apply: (edit: ExtensionEdit) => void): EditorAction[] {
  const active = new Set(enabled);
  return extensions.filter(extension => active.has(extension.id)).flatMap(extension => extension.commands.map(command => ({
    id: `extension.${extension.id}.${command.id}`, label: `${extension.name}: ${command.label}`, keywords: command.keywords,
    enabled: !!input && command.supports(input), disabledReason: 'Open a supported ready file',
    run: () => {
      if (!input || !command.supports(input)) return;
      const edit = command.edit(input); if (!edit) return;
      if (!Number.isSafeInteger(edit.start) || !Number.isSafeInteger(edit.end) || edit.start < 0 || edit.end < edit.start || edit.end > input.text.length || typeof edit.text !== 'string') throw new Error('Extension returned an invalid edit.');
      apply(edit);
    },
  })));
}

export const ENABLED_EXTENSIONS_KEY = 'coderoom.enabled-extensions.v1';
export function loadEnabledExtensions(storage: Pick<Storage, 'getItem'>, extensions: readonly CodeRoomExtension[]): string[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(ENABLED_EXTENSIONS_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && extensions.some(extension => extension.id === id)) : [];
  } catch { return []; }
}
