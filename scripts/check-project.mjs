import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';

const root = process.cwd();
const failures = [];
const documents = [];

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ['node_modules', 'work', 'runtime', 'data', 'volumes', 'workspace-data', 'dist', 'build', 'coverage', 'test-results', 'playwright-report'].includes(entry.name)) continue;
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.name.endsWith('.md')) documents.push(path);
  }
}

await walk(root);
for (const path of documents) {
  const text = await readFile(path, 'utf8');
  if ((text.match(/^```/gm)?.length ?? 0) % 2) failures.push(`${relative(root, path)}: unclosed fenced block`);
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    const destination = resolve(dirname(path), decodeURIComponent(target));
    try { await stat(destination); }
    catch { failures.push(`${relative(root, path)}: broken link ${target}`); }
  }
}

const requirements = await readFile(resolve(root, 'docs/02-requirements.md'), 'utf8');
const defined = new Set([...requirements.matchAll(/^\| (FR-\d+) \|/gm)].map(m => m[1]));
const backlog = JSON.parse(await readFile(resolve(root, 'planning/backlog.json'), 'utf8'));
const ids = new Set();
const coverage = new Set();
for (const item of backlog) {
  if (ids.has(item.id)) failures.push(`Duplicate backlog ID: ${item.id}`);
  ids.add(item.id);
  if (!['todo', 'in_progress', 'blocked', 'done'].includes(item.status)) failures.push(`Invalid status: ${item.id}`);
  if (!/^M[0-5]$/.test(item.milestone)) failures.push(`Invalid milestone: ${item.id}`);
  for (const requirement of item.requirements) {
    if (!defined.has(requirement)) failures.push(`Unknown requirement ${requirement} in ${item.id}`);
    coverage.add(requirement);
  }
}
for (const requirement of defined) if (!coverage.has(requirement)) failures.push(`Requirement has no backlog coverage: ${requirement}`);

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Checked ${documents.length} Markdown documents, ${backlog.length} backlog items and coverage of ${defined.size} functional requirements.`);
}
