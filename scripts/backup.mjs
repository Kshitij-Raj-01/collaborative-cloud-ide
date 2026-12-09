import { createCipheriv, createDecipheriv, randomBytes, scryptSync, createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const [action, ...args] = process.argv.slice(2);
const option = name => { const at = args.indexOf(`--${name}`); return at < 0 ? undefined : args[at + 1]; };
const data = resolve(option('data') ?? process.env.WORKSPACE_DATA_DIR ?? 'data/workspaces');
const archive = option('file') && resolve(option('file'));
const password = process.env.CODEROOM_BACKUP_PASSWORD;
const roomFile = /^[a-z0-9][a-z0-9-]{2,47}\.json$/;
const digest = value => createHash('sha256').update(value).digest('hex');
function fail(message) { throw new Error(message); }
function entries(directory) {
  if (readdirSync(directory).some(name => name.endsWith('.lock'))) fail('Stop all CodeRoom servers and clear stale workspace locks before backup or restore.');
  const databasePath = join(directory, '_coderoom.sqlite');
  if (existsSync(databasePath)) {
    const database = new DatabaseSync(databasePath, { timeout: 5000 });
    try {
      const result = database.prepare('PRAGMA integrity_check').get();
      if (Object.values(result)[0] !== 'ok') fail('SQLite database failed integrity check.');
      database.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally { database.close(); }
  }
  const names = existsSync(databasePath) ? ['_coderoom.sqlite'] : readdirSync(directory).filter(name => roomFile.test(name) || name === '_identity.json').sort();
  return names.map(name => {
    const path = join(directory, name), stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) fail(`Unsafe backup entry: ${name}`);
    const content = readFileSync(path);
    if (content.length > (name === '_coderoom.sqlite' ? 256 : 16) * 1024 * 1024) fail(`Backup entry is too large: ${name}`);
    if (name === '_coderoom.sqlite') { if (!content.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) fail('Invalid SQLite backup file.'); }
    else {
      const parsed = JSON.parse(content.toString('utf8'));
      if (name === '_identity.json' ? parsed.version !== 1 || !Array.isArray(parsed.users) || !parsed.workspaces : !parsed.tree || !Array.isArray(parsed.tree.entries) || !parsed.documents) fail(`Invalid backup entry: ${name}`);
    }
    return { name, sha256: digest(content), content: content.toString('base64') };
  });
}
function open() {
  const envelope = JSON.parse(readFileSync(archive, 'utf8'));
  if (envelope.format !== 'coderoom-backup-v1') fail('Unknown backup format.');
  const salt = Buffer.from(envelope.salt, 'base64'), iv = Buffer.from(envelope.iv, 'base64'), tag = Buffer.from(envelope.tag, 'base64');
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) fail('Invalid backup encryption header.');
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv); decipher.setAuthTag(tag);
  const plain = gunzipSync(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]));
  const backup = JSON.parse(plain.toString('utf8'));
  if (backup.version !== 1 || !Array.isArray(backup.entries) || backup.entries.length > 257) fail('Invalid backup manifest.');
  const names = new Set();
  for (const entry of backup.entries) {
    if (!entry || !(roomFile.test(entry.name) || entry.name === '_identity.json' || entry.name === '_coderoom.sqlite') || names.has(entry.name)) fail('Invalid backup filename.');
    names.add(entry.name);
    const content = Buffer.from(entry.content, 'base64');
    if (content.length > (entry.name === '_coderoom.sqlite' ? 256 : 16) * 1024 * 1024 || digest(content) !== entry.sha256) fail(`Backup checksum failed: ${entry.name}`);
    if (entry.name !== '_coderoom.sqlite') JSON.parse(content.toString('utf8'));
  }
  return backup;
}
try {
  if (!['create', 'verify', 'restore'].includes(action) || !archive) fail('Usage: backup.mjs create|verify|restore --file <archive> [--data <directory>]');
  if (!password || password.length < 16) fail('Set CODEROOM_BACKUP_PASSWORD to a passphrase of at least 16 characters.');
  if (action === 'create') {
    if (!existsSync(data) || !lstatSync(data).isDirectory() || lstatSync(data).isSymbolicLink()) fail('Workspace data directory is missing or unsafe.');
    const fromData = relative(data, archive);
    if (!fromData || (!isAbsolute(fromData) && fromData !== '..' && !fromData.startsWith(`..${sep}`))) fail('Store the backup outside the workspace data directory.');
    if (existsSync(archive)) fail('Backup file already exists. Choose a new filename.');
    const payload = gzipSync(Buffer.from(JSON.stringify({ version: 1, createdAt: new Date().toISOString(), entries: entries(data) })));
    const salt = randomBytes(16), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv);
    const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
    const envelope = { format: 'coderoom-backup-v1', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') };
    mkdirSync(dirname(archive), { recursive: true });
    writeFileSync(archive, JSON.stringify(envelope), { flag: 'wx', mode: 0o600, flush: true });
    console.log(`Created encrypted backup with ${JSON.parse(gunzipSync(payload).toString('utf8')).entries.length} records: ${archive}`);
  } else {
    const backup = open();
    if (action === 'verify') console.log(`Verified ${backup.entries.length} backup records from ${backup.createdAt}`);
    else {
      if (existsSync(data)) fail('Restore target must not exist. Stop CodeRoom and choose a new empty directory.');
      const temporary = `${data}.restore-${randomBytes(6).toString('hex')}`;
      try {
        mkdirSync(temporary, { recursive: true, mode: 0o700 });
        for (const entry of backup.entries) writeFileSync(join(temporary, entry.name), Buffer.from(entry.content, 'base64'), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temporary, data);
      } finally { if (existsSync(temporary)) rmSync(temporary, { recursive: true, force: true }); }
      console.log(`Restored ${backup.entries.length} records to ${data}`);
    }
  }
} catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
