// Builds a made-up Kobo in a temp folder. Never use a real database here.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ORPHAN = 'file:///mnt/onboard/Quill, Ada/Clockwork Orchard (moss-4), The - Ada Quill.kepub.epub';
export const WORDS = [
  ['genuflected', 'book-1', '2026-07-01T10:00:00Z'],
  ['Raucous', 'book-1', '2026-07-02T10:00:00Z'],
  ['pi-jaw,', ORPHAN, '2026-07-03T10:00:00Z'],
  ['colonnades', ORPHAN, '2026-07-04T10:00:00Z'],
];

const made = [];
process.on('exit', () => {
  for (const dir of made) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Still open; the system clears it. */ }
  }
});

export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kobo-words-test-'));
  made.push(dir);
  return dir;
}

export function makeKobo(root, words = WORDS) {
  const dir = path.join(root, '.kobo');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'KoboReader.sqlite');
  fs.rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE WordList (Text TEXT PRIMARY KEY, VolumeId TEXT, DictSuffix TEXT, DateCreated TEXT);
    CREATE TABLE content (ContentID TEXT PRIMARY KEY, Title TEXT, Attribution TEXT);
    INSERT INTO content VALUES ('book-1', 'The Salt, the Sea', 'Bo Marsh');`);
  const add = db.prepare("INSERT INTO WordList VALUES (?, ?, '-en', ?)");
  for (const word of words) add.run(...word);
  db.close();
  return file;
}
