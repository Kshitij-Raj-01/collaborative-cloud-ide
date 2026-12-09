import { parse } from '@babel/parser';
import type { RuntimeComparison } from '../src/workspace/runtime-sync';

export type SemanticReview = {
  supported: boolean;
  editorChanged: string[];
  runtimeChanged: string[];
  overlapping: string[];
  editorSyntaxErrors: number;
  runtimeSyntaxErrors: number;
  note: string;
};

const scriptKind = (path: string) => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path);

function declarations(path: string, text: string) {
  const symbols = new Map<string, string>();
  let source;
  try {
    source = parse(text, { sourceType: 'unambiguous', errorRecovery: true, plugins: [/\.[cm]?tsx?$/i.test(path) ? 'typescript' : 'jsx', ...(/\.tsx$/i.test(path) ? ['jsx' as const] : [])] });
  } catch { return { symbols, errors: 1 }; }
  for (const statement of source.program.body) {
    const item: any = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration' ? statement.declaration ?? statement : statement;
    const names: string[] = [];
    if (item.type === 'VariableDeclaration') for (const declaration of item.declarations) {
      if (declaration.id.type === 'Identifier') names.push(declaration.id.name);
    }
    else if (['FunctionDeclaration','ClassDeclaration','TSInterfaceDeclaration','TSTypeAliasDeclaration','TSEnumDeclaration'].includes(item.type) && item.id?.type === 'Identifier') names.push(item.id.name);
    else if (statement.type === 'ExportDefaultDeclaration') names.push('default export');
    // Anonymous statements and import changes can affect every declaration. Keep
    // them together rather than making a false claim of independent edits.
    if (!names.length) names.push('module statements');
    for (const name of names) symbols.set(name, `${symbols.get(name) ?? ''}\n${text.slice(statement.start ?? 0, statement.end ?? 0)}`);
  }
  return { symbols, errors: source.errors?.length ?? 0 };
}

export function semanticConflictReview(comparison: RuntimeComparison): SemanticReview {
  if (!scriptKind(comparison.path) || comparison.baseline?.kind !== 'file' || comparison.editor?.kind !== 'file' || comparison.runtime?.kind !== 'file') return {
    supported: false, editorChanged: [], runtimeChanged: [], overlapping: [], editorSyntaxErrors: 0, runtimeSyntaxErrors: 0,
    note: 'Symbol review supports existing JavaScript and TypeScript files. Compare text and choose a version for this path.',
  };
  const baseline = declarations(comparison.path, comparison.baseline.text);
  const editor = declarations(comparison.path, comparison.editor.text);
  const runtime = declarations(comparison.path, comparison.runtime.text);
  const changed = (next: typeof editor) => [...new Set([...baseline.symbols.keys(), ...next.symbols.keys()])].filter(name => baseline.symbols.get(name) !== next.symbols.get(name)).sort();
  const editorChanged = changed(editor), runtimeChanged = changed(runtime);
  const overlapping = editorChanged.filter(name => runtimeChanged.includes(name) && editor.symbols.get(name) !== runtime.symbols.get(name));
  return {
    supported: true, editorChanged, runtimeChanged, overlapping,
    editorSyntaxErrors: editor.errors, runtimeSyntaxErrors: runtime.errors,
    note: overlapping.length ? 'Both sides changed these declarations. Inspect the three versions and create a merged draft.' : 'No changed top-level declaration overlaps. Review imports, references and behavior before choosing a merged version.',
  };
}
