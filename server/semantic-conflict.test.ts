import { expect, it } from 'vitest';
import { semanticConflictReview, autoSemanticMerge } from './semantic-conflict';
import type { RuntimeComparison } from '../src/workspace/runtime-sync';

function compare(path: string, baseline: string, editor: string, runtime: string): RuntimeComparison {
  return { path, revision: 'one', baseline: { kind: 'file', text: baseline }, editor: { kind: 'file', text: editor }, runtime: { kind: 'file', text: runtime } };
}

it('identifies overlapping top-level declarations without merging them', () => {
  const base = 'export function greet() { return "hello"; }\nexport const count = 1;';
  const review = semanticConflictReview(compare('main.ts', base, 'export function greet() { return "hi"; }\nexport const count = 1;', 'export function greet() { return "hey"; }\nexport const count = 1;'));
  expect(review.overlapping).toEqual(['greet']);
  expect(review.editorChanged).toEqual(['greet']);
  expect(review.runtimeChanged).toEqual(['greet']);
});

it('reports independent declarations and syntax errors without claiming a safe merge', () => {
  const base = 'const a = 1;\nconst b = 2;';
  const review = semanticConflictReview(compare('main.ts', base, 'const a = 3;\nconst b = 2;', 'const a = 1;\nconst b = 4;'));
  expect(review.overlapping).toEqual([]);
  expect(review.note).toContain('Review imports');
  expect(semanticConflictReview(compare('main.ts', base, 'const a = ;', base)).editorSyntaxErrors).toBeGreaterThan(0);
});

it('falls back for unsupported files and missing versions', () => {
  expect(semanticConflictReview(compare('notes.md', 'a', 'b', 'c')).supported).toBe(false);
  expect(semanticConflictReview({ ...compare('main.ts', 'a', 'b', 'c'), runtime: null }).supported).toBe(false);
});

it('proposes a parseable merge for separate declarations and refuses overlapping edits', () => {
  const base = 'export const alpha = 1;\nexport function beta() { return 2; }\n';
  const editor = 'export const alpha = 3;\nexport function beta() { return 2; }\n';
  const runtime = 'export const alpha = 1;\nexport function beta() { return 4; }\n';
  const merged = autoSemanticMerge(compare('main.ts', base, editor, runtime));
  expect(merged.available).toBe(true);
  if (merged.available) {
    expect(merged.text).toBe('export const alpha = 3;\nexport function beta() { return 4; }\n');
    expect(merged.editorDeclarations).toEqual(['alpha']);
    expect(merged.runtimeDeclarations).toEqual(['beta']);
  }
  expect(autoSemanticMerge(compare('main.ts', base, editor, 'export const alpha = 4;\nexport function beta() { return 2; }\n')).available).toBe(false);
});

it('refuses changed imports, comments, reorder, syntax errors, and interacting declarations', () => {
  const base = 'import x from "x";\nconst alpha = 1;\nconst beta = 2;';
  expect(autoSemanticMerge(compare('main.ts', base, base.replace('"x"', '"y"'), base.replace('beta = 2', 'beta = 3'))).available).toBe(false);
  expect(autoSemanticMerge(compare('main.ts', base, base.replace('alpha = 1', 'alpha = 3'), base.replace('\nconst beta', '\n// changed\nconst beta'))).available).toBe(false);
  expect(autoSemanticMerge(compare('main.ts', base, base.replace('alpha = 1;\nconst beta = 2', 'beta = 2;\nconst alpha = 1'), base)).available).toBe(false);
  expect(autoSemanticMerge(compare('main.ts', base, 'const alpha = ;\nconst beta = 2;', base)).available).toBe(false);
  const dependent = 'const alpha = 1;\nconst beta = alpha + 1;';
  expect(autoSemanticMerge(compare('main.ts', dependent, dependent.replace('alpha = 1', 'alpha = 3'), dependent.replace('beta = alpha + 1', 'beta = alpha + 2'))).available).toBe(false);
});
