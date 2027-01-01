// Finds a Kobo and reads its saved words. Nothing here ever opens a file on
// the device for writing: the database is copied first, and only the copy is
// opened by SQLite (which may create side files next to whatever it opens).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export class KoboError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const DB_PATH = path.join('.kobo', 'KoboReader.sqlite');

async function candidateRoots() {
  if (process.env.KOBO_WORDS_ROOTS !== undefined) {
    return process.env.KOBO_WORDS_ROOTS.split(path.delimiter).filter(Boolean);
  }
  if (process.platform === 'win32') {
    return [...'DEFGHIJKLMNOPQRSTUVWXYZAB'].map((letter) => `${letter}:\\`);
  }
  const user = os.userInfo().username;
  const roots = [];
  for (const parent of ['/Volumes', `/media/${user}`, `/run/media/${user}`]) {
    const names = await fs.readdir(parent).catch(() => []);
    roots.push(...names.map((name) => path.join(parent, name)));
  }
  return roots;
}

const exists = (file) => fs.access(file).then(() => true, () => false);

export async function findKobo() {
  const roots = await candidateRoots();
  const found = await Promise.all(roots.map((root) => exists(path.join(root, DB_PATH))));
  const index = found.indexOf(true);
  return index < 0 ? null : path.join(roots[index], DB_PATH);
}

// True if the path is on a mounted Kobo, so exports can refuse to land there.
export async function isOnKobo(file) {
  let dir = path.resolve(file);
  for (;;) {
    if (await exists(path.join(dir, DB_PATH))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

// -shm is left behind on purpose: it is only an index into the -wal, and
// SQLite rebuilds it. A mismatched one could hide the newest words.
const SIDE_FILES = ['-wal', '-journal'];

async function fingerprint(source) {
  const parts = await Promise.all(
    ['', ...SIDE_FILES].map((suffix) =>
      fs.stat(source + suffix).then((s) => `${s.size}:${s.mtimeMs}`, () => '-')),
  );
  return parts.join('|');
}

async function copyDatabase(source, dir) {
  const target = path.join(dir, 'kobo.sqlite');
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await fingerprint(source);
    await fs.copyFile(source, target);
    for (const suffix of SIDE_FILES) {
      await fs.rm(target + suffix, { force: true });
      await fs.copyFile(source + suffix, target + suffix).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    if (before === (await fingerprint(source))) {
      // The copy inherits a read-only flag if the source had one.
      for (const suffix of ['', ...SIDE_FILES]) {
        await fs.chmod(target + suffix, 0o600).catch(() => {});
      }
      return target;
    }
  }
  throw new KoboError('BUSY', 'The database kept changing while it was being copied. Wait a moment and try again.');
}

function queryWords(file) {
  const db = new DatabaseSync(file);
  try {
    const columns = (table) =>
      new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    const words = columns('WordList');
    if (!['Text', 'VolumeId', 'DateCreated'].every((c) => words.has(c))) {
      throw new KoboError('UNEXPECTED', "This database doesn't have a saved-words list the app recognises. Choose KoboReader.sqlite from the Kobo's .kobo folder.");
    }
    const content = columns('content');
    const hasBooks = ['ContentID', 'Title', 'Attribution'].every((c) => content.has(c));
    return db.prepare(`
      SELECT w.Text AS original, w.VolumeId AS volumeId, w.DateCreated AS savedAt,
             ${hasBooks ? 'c.Title' : 'NULL'} AS title,
             ${hasBooks ? 'c.Attribution' : 'NULL'} AS author
      FROM WordList w
      ${hasBooks ? 'LEFT JOIN content c ON c.ContentID = w.VolumeId' : ''}
      ORDER BY w.DateCreated, w.Text`).all();
  } finally {
    db.close();
  }
}

export async function readSavedWords(source, tempRoot = os.tmpdir()) {
  let dir;
  try {
    dir = await fs.mkdtemp(path.join(tempRoot, 'kobo-copy-'));
    const copy = await copyDatabase(source, dir);
    const handle = await fs.open(copy);
    const header = Buffer.alloc(16);
    await handle.read(header, 0, 16, 0);
    await handle.close();
    if (header.toString('latin1') !== 'SQLite format 3\0') {
      throw new KoboError('NOT_DATABASE', "That file isn't a Kobo database. Choose KoboReader.sqlite from the Kobo's .kobo folder.");
    }
    return queryWords(copy);
  } catch (error) {
    if (error instanceof KoboError) throw error;
    if (error.code === 'ENOENT') {
      throw new KoboError('MISSING', 'The Kobo database is no longer there. Reconnect the Kobo and try again.');
    }
    if (error.code === 'ERR_SQLITE_ERROR') {
      throw new KoboError('DAMAGED', "The Kobo database couldn't be read. It may be damaged or only partly copied. Reconnect the Kobo and try again.");
    }
    throw new KoboError('UNREADABLE', `The Kobo database couldn't be copied (${error.code ?? 'unknown error'}). Reconnect the Kobo and try again.`);
  } finally {
    // The copy can hold account details, so it never outlives the import.
    if (dir) await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// Clears copies left by a crash mid-import.
export async function sweepCopies(tempRoot) {
  for (const name of await fs.readdir(tempRoot).catch(() => [])) {
    if (name.startsWith('kobo-copy-')) {
      await fs.rm(path.join(tempRoot, name), { recursive: true, force: true }).catch(() => {});
    }
  }
}
