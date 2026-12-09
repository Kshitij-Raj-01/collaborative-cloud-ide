import { parse } from '@babel/parser';
import type { RuntimeComparison } from '../src/workspace/runtime-sync';
import { mergedRuntimeText } from '../src/workspace/runtime-sync';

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
const parserOptions = (path: string) => ({ sourceType: 'unambiguous' as const, plugins: [/\.[cm]?tsx?$/i.test(path) ? 'typescript' as const : 'jsx' as const, ...(/\.tsx$/i.test(path) ? ['jsx' as const] : [])] });

function declarations(path: string, text: string) {
  const symbols = new Map<string, string>();
  let source;
  try {
    source = parse(text, { ...parserOptions(path), errorRecovery: true });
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

export type AutoSemanticMerge = { available: false; reason: string } | { available: true; text: string; editorDeclarations: string[]; runtimeDeclarations: string[] };
function structured(path: string, text: string) {
  const parsed = parse(text, { ...parserOptions(path), errorRecovery: false });
  const statements = parsed.program.body.map((statement, index) => {
    const declaration: any = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration' ? statement.declaration : statement;
    let key = '';
    if (declaration?.type === 'VariableDeclaration' && declaration.declarations.length === 1 && declaration.declarations[0].id.type === 'Identifier') key = declaration.declarations[0].id.name;
    else if (declaration && ['FunctionDeclaration', 'ClassDeclaration', 'TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSEnumDeclaration'].includes(declaration.type) && declaration.id?.type === 'Identifier') key = declaration.id.name;
    if (statement.type === 'ExportDefaultDeclaration' && key) key = 'default export';
    return { key: key || `#fixed:${index}`, fixed: !key, start: statement.start ?? 0, end: statement.end ?? 0, text: text.slice(statement.start ?? 0, statement.end ?? 0) };
  });
  const separators = statements.map((statement, index) => text.slice(index ? statements[index - 1].end : 0, statement.start));
  separators.push(text.slice(statements.at(-1)?.end ?? 0));
  return { statements, separators };
}

export function autoSemanticMerge(comparison: RuntimeComparison): AutoSemanticMerge {
  const refuse = (reason: string): AutoSemanticMerge => ({ available: false, reason });
  if (!scriptKind(comparison.path) || comparison.baseline?.kind !== 'file' || comparison.editor?.kind !== 'file' || comparison.runtime?.kind !== 'file') return refuse('Automatic merge needs three versions of an existing JavaScript or TypeScript file.');
  try {
    const base = structured(comparison.path, comparison.baseline.text), editor = structured(comparison.path, comparison.editor.text), runtime = structured(comparison.path, comparison.runtime.text);
    if (base.statements.length !== editor.statements.length || base.statements.length !== runtime.statements.length) return refuse('Statements were inserted or removed. Merge manually.');
    if (JSON.stringify(base.separators) !== JSON.stringify(editor.separators) || JSON.stringify(base.separators) !== JSON.stringify(runtime.separators)) return refuse('Comments or text between declarations changed. Merge manually.');
    const keys = base.statements.map(item => item.key);
    if (new Set(keys).size !== keys.length || keys.some((key, index) => key !== editor.statements[index].key || key !== runtime.statements[index].key)) return refuse('Declarations were renamed, reordered or duplicated. Merge manually.');
    const editorChanged: string[] = [], runtimeChanged: string[] = [], selected: string[] = [];
    for (let index = 0; index < keys.length; index++) {
      const before = base.statements[index], local = editor.statements[index], remote = runtime.statements[index];
      const left = local.text !== before.text, right = remote.text !== before.text;
      if (before.fixed && (left || right)) return refuse('An import or other module statement changed. Merge manually.');
      if (left) editorChanged.push(before.key);
      if (right) runtimeChanged.push(before.key);
      if (left && right && local.text !== remote.text) return refuse(`Both sides changed ${before.key}. Merge manually.`);
      selected.push(left ? local.text : right ? remote.text : before.text);
    }
    for (const left of editorChanged) for (const right of runtimeChanged) if (left !== right) {
      const leftIndex = keys.indexOf(left), rightIndex = keys.indexOf(right);
      const involved = [base, editor, runtime].flatMap(value => [value.statements[leftIndex].text, value.statements[rightIndex].text]);
      const mentions = (source: string, name: string) => new RegExp(`(^|[^\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w$]|$)`).test(source);
      if (involved.some(source => mentions(source, left) && mentions(source, right))) return refuse(`${left} and ${right} refer to each other. Merge manually.`);
    }
    const text = base.separators.map((gap, index) => gap + (selected[index] ?? '')).join('');
    parse(text, { ...parserOptions(comparison.path), errorRecovery: false });
    return { available: true, text: mergedRuntimeText(text), editorDeclarations: editorChanged, runtimeDeclarations: runtimeChanged };
  } catch { return refuse('A version has invalid syntax or the merged file exceeds the text limit. Merge manually.'); }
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
