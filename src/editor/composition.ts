import * as Y from 'yjs';
import { EditorDocument, type AnchoredSelection, type Selection } from './document';

export class CompositionDraft {
  readonly draft: EditorDocument;
  private readonly baseVector: Uint8Array;
  private readonly before: AnchoredSelection;

  constructor(private readonly live: EditorDocument, private readonly selection: Selection) {
    const snapshot = new Y.Doc();
    Y.applyUpdate(snapshot, Y.encodeStateAsUpdate(live.doc));
    this.draft = new EditorDocument('', snapshot);
    this.baseVector = Y.encodeStateVector(snapshot);
    this.before = live.anchor(selection);
  }

  commit(value: string, after: Selection): Selection {
    try {
      this.draft.applyInput(value, this.selection, after, true);
      return this.live.mergeDraft(this.draft.doc, this.baseVector, this.before, this.draft.anchor(after));
    } finally { this.draft.destroy(); }
  }

  destroy(): void { this.draft.destroy(); }
}
