import { MAX_BYTES,normalizeText } from '../editor/document';
import type { WorkspaceSnapshot } from './snapshot';
import { workspaceSources } from './source';
export type RuntimeChoice = { path: string; version: 'editor' | 'runtime' | 'auto' } | {path:string;version:'merged';text:string};
export function mergedRuntimeText(value:unknown):string{
  if(typeof value!=='string')throw new Error('Merged file content must be text.');
  const text=normalizeText(value);if(text.includes('\0'))throw new Error('Merged file content cannot contain binary NUL bytes.');
  if(text.length>MAX_BYTES||new TextEncoder().encode(text).length>MAX_BYTES)throw new Error('Merged file exceeds 100 KiB of UTF-8 text.');return text;
}
export type RuntimeFileVersion = { kind: 'file' | 'folder'; text: string } | null;
export type RuntimeComparison = { path: string; revision: string; baseline: RuntimeFileVersion; editor: RuntimeFileVersion; runtime: RuntimeFileVersion; semantic?: { supported: boolean; editorChanged: string[]; runtimeChanged: string[]; overlapping: string[]; editorSyntaxErrors: number; runtimeSyntaxErrors: number; note: string }; autoMerge?: { available: false; reason: string } | { available: true; text: string; editorDeclarations: string[]; runtimeDeclarations: string[] } };
export type RuntimeChange = { path: string; action: 'create' | 'modify' | 'delete'; mergeable?:boolean; conflict: boolean; reason?: string };
export type RuntimeReview = { generation: string; revision: string; changes: RuntimeChange[]; conflicts: boolean; error: string };
// Text/path comparisons are exact. A rename is deliberately treated as delete + create.
export function runtimeMerge(base: WorkspaceSnapshot, runtime: WorkspaceSnapshot, current: WorkspaceSnapshot, choices: RuntimeChoice[] = []) {
  const map = (snapshot: WorkspaceSnapshot) => new Map(workspaceSources(snapshot).map(item => [item.path, { kind: item.kind, text: item.kind === 'file' ? snapshot.contents[item.id] : '' }]));
  const baseIds = new Map(workspaceSources(base).map(item => [item.path, item.id])), currentIds = new Map(workspaceSources(current).map(item => [item.path,item.id]));
  const original = map(base), incoming = map(runtime), editor = map(current), result = new Map(editor);
  const same = (a: { kind: string; text: string } | undefined, b: { kind: string; text: string } | undefined) => a?.kind === b?.kind && a?.text === b?.text;
  const changes: RuntimeChange[] = [];
  for (const path of new Set([...original.keys(), ...incoming.keys()])) {
    const before = original.get(path), after = incoming.get(path), now = editor.get(path);
    if (same(before, after)) continue;
    let conflict = !same(before, now) && !same(after, now);
    // Stable IDs distinguish a deleted/renamed editor file from a same-path replacement.
    const oldId = baseIds.get(path);
    const nowId = currentIds.get(path);
    if (before && now && oldId !== nowId && !same(after, now)) conflict = true;
    const mergeable=[before,after,now].some(value=>value?.kind==='file')&&[before,after,now].every(value=>!value||value.kind==='file');
    changes.push({ path, mergeable, action: !before ? 'create' : !after ? 'delete' : 'modify', conflict, ...(conflict ? { reason: 'The editor and runtime both changed this path.' } : {}) });
    if (!conflict) { if (after) result.set(path, after); else result.delete(path); }
  }
  const selected = new Map<string, RuntimeChoice>();
  if (!Array.isArray(choices) || choices.length > 64) throw new Error('Provide at most 64 file choices.');
  for (const choice of choices) {
    if (!choice || typeof choice !== 'object' || Object.keys(choice).some(key => !(choice.version==='merged'?['path','version','text']:['path','version']).includes(key)) || typeof choice.path !== 'string' || choice.path.length > 4096 || !['editor','runtime','merged'].includes(choice.version) || selected.has(choice.path) || !changes.some(item => item.path === choice.path)) throw new Error('Invalid or duplicate runtime file choice. Refresh review.');
    if(choice.version==='merged'){if(!changes.find(item=>item.path===choice.path)?.mergeable)throw new Error('Merged text is allowed only for file paths without a folder version.');selected.set(choice.path,{...choice,text:mergedRuntimeText(choice.text)});}else selected.set(choice.path,choice);
  }
  for (const change of changes) {
    const choice = selected.get(change.path); if (!choice) continue;
    const value = choice.version==='merged'?{kind:'file' as const,text:choice.text}:(choice.version === 'editor' ? editor : incoming).get(change.path);
    if (value) result.set(change.path,value); else result.delete(change.path);
    change.conflict = false; delete change.reason;
  }
  // Deleting or replacing a folder must never silently delete an editor-only child.
  for (const [path] of result) {
    const parts = path.split('/'); parts.pop();
    while (parts.length) {
      const parent = parts.join('/');
      if (result.get(parent)?.kind !== 'folder') {
        const affected = changes.find(item => item.path === parent) ?? changes.find(item => item.path === path);
        if (affected) { affected.conflict = true; affected.reason = 'An editor file or folder blocks this runtime change.'; }
        else throw new Error('Runtime merge has an invalid parent folder.');
      }
      parts.pop();
    }
  }
  const folded = new Map<string, string>();
  for (const path of result.keys()) {
    const key = path.toLowerCase(), prior = folded.get(key);
    if (prior && prior !== path) {
      for (const item of changes) if (item.path === path || item.path === prior) { item.conflict = true; item.reason = 'A case-insensitive path collision needs review.'; }
    }
    folded.set(key, path);
  }
  return { changes: changes.sort((a, b) => a.path.localeCompare(b.path)), conflicts: changes.some(item => item.conflict), files: result };
}
