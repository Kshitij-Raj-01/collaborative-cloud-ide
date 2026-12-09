import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('encrypted backup verifies, rejects tampering, and restores without overwriting', () => {
  const root = mkdtempSync(join(tmpdir(), 'coderoom-backup-'));
  const source = join(root, 'source'), target = join(root, 'restored'), file = join(root, 'backup.crb');
  mkdirSync(source);
  const workspace = JSON.stringify({ tree: { version: 1, entries: [] }, documents: {} });
  writeFileSync(join(source, 'abc.json'), workspace);
  writeFileSync(join(source, '_identity.json'), JSON.stringify({ version: 1, users: [], workspaces: {} }));
  const run = (action, data = source, env = {}) => spawnSync(process.execPath, ['scripts/backup.mjs', action, '--file', file, '--data', data], { cwd: process.cwd(), env: { ...process.env, CODEROOM_BACKUP_PASSWORD: 'a sufficiently long backup password', ...env }, encoding: 'utf8' });
  try {
    writeFileSync(join(source, '_active-1234-1.lock'), '1');
    assert.notEqual(run('create').status, 0);
    unlinkSync(join(source, '_active-1234-1.lock'));
    assert.equal(run('create').status, 0);
    assert.equal(run('verify').status, 0);
    assert.notEqual(run('verify', source, { CODEROOM_BACKUP_PASSWORD: 'the wrong long password' }).status, 0);
    assert.equal(run('restore', target).status, 0);
    assert.equal(readFileSync(join(target, 'abc.json'), 'utf8'), workspace);
    assert.notEqual(run('restore', target).status, 0);
    const tampered = JSON.parse(readFileSync(file, 'utf8'));
    tampered.data = `${tampered.data.slice(0, -3)}AAA`;
    writeFileSync(file, JSON.stringify(tampered));
    assert.notEqual(run('verify').status, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('encrypted backup contains the committed SQLite database', () => {
  const root = mkdtempSync(join(tmpdir(), 'coderoom-db-backup-'));
  const source = join(root, 'source'), target = join(root, 'restored'), file = join(root, 'database.crb');
  mkdirSync(source);
  const db = new DatabaseSync(join(source, '_coderoom.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE records (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;');
  db.prepare('INSERT INTO records (name, value) VALUES (?, ?)').run('room', 'saved'); db.close();
  const run = (action, data = source) => spawnSync(process.execPath, ['scripts/backup.mjs', action, '--file', file, '--data', data], { cwd: process.cwd(), env: { ...process.env, CODEROOM_BACKUP_PASSWORD: 'a sufficiently long backup password' }, encoding: 'utf8' });
  try {
    assert.equal(run('create').status, 0);
    assert.equal(run('verify').status, 0);
    assert.equal(run('restore', target).status, 0);
    const restored = new DatabaseSync(join(target, '_coderoom.sqlite'));
    try { assert.equal(restored.prepare('SELECT value FROM records WHERE name = ?').get('room').value, 'saved'); }
    finally { restored.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
