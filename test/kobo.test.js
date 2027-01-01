import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { findKobo, isOnKobo, readSavedWords } from '../src/core/kobo.js';
import { makeKobo, tempDir, WORDS } from './fixture.js';

const snapshot = (dir) => fs.readdirSync(dir).sort().map((name) => {
  const file = path.join(dir, name);
  return [name, fs.statSync(file).mtimeMs, createHash('sha256').update(fs.readFileSync(file)).digest('hex')];
});

test('reads words, keeps orphans, and leaves the Kobo and temp folder untouched', async () => {
  const root = tempDir();
  const temp = tempDir();
  const file = makeKobo(root);
  const before = snapshot(path.dirname(file));
  const rows = await readSavedWords(file, temp);
  assert.deepEqual(rows.map((r) => r.original), WORDS.map((w) => w[0]));
  assert.equal(rows[0].title, 'The Salt, the Sea');
  assert.equal(rows[2].title, null);
  assert.deepEqual(snapshot(path.dirname(file)), before);
  assert.deepEqual(fs.readdirSync(temp), []);
});

test('includes words that are still only in the -wal file', async () => {
  const file = makeKobo(tempDir());
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
    INSERT INTO WordList VALUES ('verdigris', 'book-1', '-en', '2026-08-01T00:00:00Z')`);
  const before = snapshot(path.dirname(file));
  assert.ok(before.some(([name]) => name.endsWith('-wal')));
  const rows = await readSavedWords(file, tempDir());
  assert.ok(rows.some((r) => r.original === 'verdigris'));
  assert.deepEqual(snapshot(path.dirname(file)), before);
  db.close();
});

test('explains unusable databases', async () => {
  const dir = tempDir();
  const file = (name, content) => {
    fs.writeFileSync(path.join(dir, name), content);
    return path.join(dir, name);
  };
  const other = path.join(dir, 'other.sqlite');
  new DatabaseSync(other).exec('CREATE TABLE notes (x)');
  const damaged = fs.readFileSync(makeKobo(tempDir())).subarray(0, 5000);
  const temp = tempDir();
  const code = (source) => readSavedWords(source, temp).then(() => 'ok', (e) => e.code);
  assert.equal(await code(file('a.sqlite', 'hello, not a database')), 'NOT_DATABASE');
  assert.equal(await code(file('b.sqlite', '')), 'NOT_DATABASE');
  assert.equal(await code(file('c.sqlite', damaged)), 'DAMAGED');
  assert.equal(await code(other), 'UNEXPECTED');
  assert.equal(await code(path.join(dir, 'gone.sqlite')), 'MISSING');
  assert.deepEqual(fs.readdirSync(temp), []);
});

test('an empty word list is not an error', async () => {
  assert.deepEqual(await readSavedWords(makeKobo(tempDir(), []), tempDir()), []);
});

test('finds a mounted Kobo and recognises paths on it', async () => {
  const kobo = tempDir();
  const plain = tempDir();
  const file = makeKobo(kobo);
  process.env.KOBO_WORDS_ROOTS = [plain, kobo].join(path.delimiter);
  assert.equal(await findKobo(), file);
  process.env.KOBO_WORDS_ROOTS = plain;
  assert.equal(await findKobo(), null);
  assert.equal(await isOnKobo(path.join(kobo, 'books', 'cards.csv')), true);
  assert.equal(await isOnKobo(path.join(plain, 'cards.csv')), false);
});
