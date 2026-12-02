import * as Y from 'yjs';

export const MAX_BYTES = 100 * 1024;
export type Selection = { start: number; end: number; direction?: 'forward' | 'backward' | 'none' };
export type Replacement = { start: number; end: number; text: string };
export type AnchoredSelection = { start: Y.RelativePosition; end: Y.RelativePosition; direction?: Selection['direction'] };
type HistorySelection = { before: AnchoredSelection; after: AnchoredSelection };
const SELECTION = 'editor-selection';

export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

// Textarea and Y.Text offsets are UTF-16. Avoid cutting a surrogate pair when
// finding the smallest replacement from a browser's before/after values.
function splitsPair(text: string, offset: number): boolean {
  const left = text.charCodeAt(offset - 1);
  const right = text.charCodeAt(offset);
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff;
}

export function findReplacement(before: string, after: string): Replacement {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  if (splitsPair(before, start) || splitsPair(after, start)) start--;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  if (splitsPair(before, oldEnd) || splitsPair(after, newEnd)) {
    oldEnd++;
    newEnd++;
  }
  return { start, end: oldEnd, text: after.slice(start, newEnd) };
}

export class EditorDocument {
  readonly doc: Y.Doc;
  readonly text: Y.Text;
  readonly origin = {};
  readonly history: Y.UndoManager;
  private pending?: HistorySelection;
  private restored?: Selection;

  constructor(initial = '', existing?: Y.Doc) {
    this.doc = existing ?? new Y.Doc();
    this.text = this.doc.getText('code');
    if (!existing) {
      const value = normalizeText(initial);
      this.validate(value);
      this.text.insert(0, value); // Seed is not an undoable user edit.
    }
    this.history = new Y.UndoManager(this.text, {
      trackedOrigins: new Set([this.origin]),
      captureTimeout: 650,
    });
    const capture = ({ stackItem }: { stackItem: { meta: Map<unknown, unknown> } }) => {
      if (!this.pending) return;
      const previous = stackItem.meta.get(SELECTION) as HistorySelection | undefined;
      stackItem.meta.set(SELECTION, {
        before: previous?.before ?? this.pending.before,
        after: this.pending.after,
      });
    };
    this.history.on('stack-item-added', capture);
    this.history.on('stack-item-updated', capture);
    this.history.on('stack-item-popped', ({ stackItem, type }) => {
      const selection = stackItem.meta.get(SELECTION) as HistorySelection | undefined;
      if (!selection) return;
      this.restored = this.resolve(type === 'undo' ? selection.before : selection.after);
      const reverse = type === 'undo' ? this.history.redoStack : this.history.undoStack;
      reverse.at(-1)?.meta.set(SELECTION, selection);
    });
  }

  get value(): string { return this.text.toString(); }
  get canUndo(): boolean { return this.history.undoStack.length > 0; }
  get canRedo(): boolean { return this.history.redoStack.length > 0; }

  private validate(value: string): void {
    if (new TextEncoder().encode(value).length > MAX_BYTES) {
      throw new Error('This editor currently supports text files up to 100 KiB. Your previous text is unchanged.');
    }
  }

  replace(change: Replacement, before: Selection, after: Selection, separate = false): void {
    const current = this.value;
    if (change.start < 0 || change.end < change.start || change.end > current.length) {
      throw new RangeError('Invalid replacement range');
    }
    const inserted = normalizeText(change.text);
    this.validate(current.slice(0, change.start) + inserted + current.slice(change.end));
    if (change.start === change.end && !inserted) return;
    if (separate) this.breakHistory();
    this.pending = { before: this.anchor(before), after: this.anchor(before) };
    try {
      this.doc.transact(() => {
        this.text.delete(change.start, change.end - change.start);
        this.text.insert(change.start, inserted);
        this.pending!.after = this.anchor(after);
      }, this.origin);
    } finally {
      this.pending = undefined;
    }
    if (separate) this.breakHistory();
  }

  // Ranges refer to the same current snapshot. Apply from right to left so
  // earlier offsets remain valid, preserving CRDT identities between matches.
  replaceMany(changes: Replacement[], before: Selection, after: Selection): number {
    const current = this.value;
    const encoder = new TextEncoder();
    const insertions = new Map<string, { text: string; bytes: number }>();
    let previousEnd = 0;
    let bytes = encoder.encode(current).length;
    const edits: Replacement[] = [];
    for (const change of changes) {
      if (!Number.isInteger(change.start) || !Number.isInteger(change.end) || change.start < previousEnd || change.end < change.start || change.end > current.length || splitsPair(current, change.start) || splitsPair(current, change.end)) throw new RangeError('Invalid or overlapping replacement ranges');
      previousEnd = change.end;
      let inserted = insertions.get(change.text);
      if (!inserted) { const text = normalizeText(change.text); inserted = { text, bytes: encoder.encode(text).length }; insertions.set(change.text, inserted); }
      const removed = current.slice(change.start, change.end);
      bytes += inserted.bytes - encoder.encode(removed).length;
      if (removed !== inserted.text) edits.push({ ...change, text: inserted.text });
    }
    // Check before constructing or mutating a potentially huge result.
    if (bytes > MAX_BYTES) throw new Error('This editor currently supports text files up to 100 KiB. Your previous text is unchanged.');
    if (!edits.length) return 0;
    this.breakHistory();
    this.pending = { before: this.anchor(before), after: this.anchor(before) };
    try {
      this.doc.transact(() => {
        for (let i = edits.length - 1; i >= 0; i--) {
          const change = edits[i];
          this.text.delete(change.start, change.end - change.start);
          this.text.insert(change.start, change.text);
        }
        this.pending!.after = this.anchor(after);
      }, this.origin);
    } finally { this.pending = undefined; }
    this.breakHistory();
    return edits.length;
  }

  applyInput(value: string, before: Selection, after: Selection, separate = false): void {
    const next = normalizeText(value);
    if (next !== this.value) this.replace(findReplacement(this.value, next), before, after, separate);
  }

  anchor(selection: Selection): AnchoredSelection {
    const bound = (n: number) => Math.max(0, Math.min(n, this.text.length));
    return {
      start: Y.createRelativePositionFromTypeIndex(this.text, bound(selection.start)),
      end: Y.createRelativePositionFromTypeIndex(this.text, bound(selection.end)),
      direction: selection.direction,
    };
  }

  resolve(selection: AnchoredSelection): Selection {
    const start = Y.createAbsolutePositionFromRelativePosition(selection.start, this.doc)?.index ?? 0;
    const end = Y.createAbsolutePositionFromRelativePosition(selection.end, this.doc)?.index ?? start;
    return { start: Math.min(start, end), end: Math.max(start, end), direction: selection.direction };
  }

  // Composition edits are made on a snapshot document, then merged as one local
  // update. Remote characters inserted meanwhile are not deleted by a string diff.
  mergeDraft(draft: Y.Doc, baseVector: Uint8Array, before: AnchoredSelection, after: AnchoredSelection): Selection {
    const update = Y.encodeStateAsUpdate(draft, baseVector);
    const probe = new Y.Doc();
    try {
      Y.applyUpdate(probe, Y.encodeStateAsUpdate(this.doc));
      Y.applyUpdate(probe, update);
      this.validate(probe.getText('code').toString());
    } finally { probe.destroy(); }
    this.breakHistory();
    this.pending = { before, after };
    try { Y.applyUpdate(this.doc, update, this.origin); }
    finally { this.pending = undefined; }
    this.breakHistory();
    return this.resolve(after);
  }

  breakHistory(): void { this.history.stopCapturing(); }

  undo(): Selection | undefined {
    this.restored = undefined;
    this.history.undo();
    this.breakHistory();
    return this.restored;
  }

  redo(): Selection | undefined {
    this.restored = undefined;
    this.history.redo();
    this.breakHistory();
    return this.restored;
  }

  destroy(): void { this.history.destroy(); this.doc.destroy(); }
}
