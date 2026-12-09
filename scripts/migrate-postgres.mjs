import { PostgresStore } from '../server/postgres-store.ts';

const directory = process.argv[2] ?? process.env.WORKSPACE_DATA_DIR ?? 'data/workspaces';
const url = process.env.COLLABORATION_DATABASE_URL;
if (!url) throw new Error('Set COLLABORATION_DATABASE_URL to the target PostgreSQL database.');
const result = await PostgresStore.migrate(directory, url);
console.log(`Migrated ${result.workspaces} workspaces and ${result.accounts ? 'the account state' : 'no account state'} to PostgreSQL.`);
