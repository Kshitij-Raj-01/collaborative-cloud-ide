import { expect, it } from 'vitest';
import { semanticConflictReview } from './semantic-conflict';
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
