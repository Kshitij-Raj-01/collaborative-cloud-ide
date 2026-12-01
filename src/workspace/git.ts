export type GitChange = { path: string; status: 'added' | 'modified' | 'deleted' };
export type GitCommit = { sha: string; message: string; createdAt: string };
export type GitStatus = { head: string | null; changes: GitChange[]; history: GitCommit[]; owner: boolean; commitCount: number };
export type GitComparison = GitChange & { before: string; after: string };
