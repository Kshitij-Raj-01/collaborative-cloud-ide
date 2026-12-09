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
