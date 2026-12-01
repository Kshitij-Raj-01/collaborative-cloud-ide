import type { EditorDocument, Selection } from '../editor/document';
export type FileBuffer = {
  model: EditorDocument;
  saved: string;
  notice: string;
  selection?: Selection;
  scrollTop?: number;
  scrollLeft?: number;
  recoveryText?: string;
};
