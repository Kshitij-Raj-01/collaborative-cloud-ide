const quoteShellPath = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export function reactCheckCommand(folder: string): string {
  return `cd ${quoteShellPath(`/workspace/${folder}`)} && tsc --noEmit --project tsconfig.json`;
}

export function nodeCheckCommand(folder: string, entry: string): string {
  return `node --check ${quoteShellPath(`/workspace/${folder}/${entry}`)}`;
}

export function nodeDebugCommand(path: string): string {
  return `node inspect ${quoteShellPath(`/workspace/${path}`)}`;
}

export function packageScriptNames(manifest: unknown): string[] {
  if (!manifest || typeof manifest !== 'object' || !('scripts' in manifest) || !manifest.scripts || typeof manifest.scripts !== 'object' || Array.isArray(manifest.scripts)) return [];
  return Object.entries(manifest.scripts).filter(([name, value]) => /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(name) && typeof value === 'string' && !!value.trim() && value.length <= 2048).slice(0, 32).map(([name]) => name).sort();
}

export function packageScriptCommand(folder: string, name: string, starterReactBuild = false): string {
  if (typeof folder !== 'string' || !folder || folder.length > 100 || folder.includes('/') || folder.includes('\\') || folder.includes('\0') || !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(name)) throw new Error('Invalid package script target.');
  // The read-only runtime cannot write Vite's default config cache or dist folder.
  const buildFlags = starterReactBuild && name === 'build' ? ' -- --configLoader native --outDir /tmp/coderoom-build --emptyOutDir' : '';
  return `cd ${quoteShellPath(`/workspace/${folder}`)} && npm run ${name}${buildFlags}`;
}
