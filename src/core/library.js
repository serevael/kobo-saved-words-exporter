// The app's own database. Words are only ever added or edited here, never
// deleted, because a Kobo reset can make this the last copy.
import { DatabaseSync } from 'node:sqlite';
import { bookFromVolumeId } from './bookname.js';
import { cleanWord, frontKey } from './clean.js';
import { senseChoices, senseText } from './definition.js';
import { cardBack } from './export.js';

const MIGRATIONS = [`
  CREATE TABLE books (
    volume_id    TEXT PRIMARY KEY,
    kobo_title   TEXT,
    kobo_author  TEXT,
    path_title   TEXT,
    path_author  TEXT,
    my_title     TEXT,
    my_author    TEXT
  );
  CREATE TABLE words (
    id           INTEGER PRIMARY KEY,
    original     TEXT NOT NULL UNIQUE,
    display      TEXT NOT NULL,
    my_display   INTEGER NOT NULL DEFAULT 0,
    volume_id    TEXT NOT NULL REFERENCES books(volume_id),
    saved_at     TEXT,
    definition   TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'found', 'missing', 'offline', 'edited')),
    source       TEXT,
    senses       TEXT NOT NULL DEFAULT '[]',
    excluded     INTEGER NOT NULL DEFAULT 0,
    exported_at  TEXT
  );
  CREATE TABLE batches (
    id           INTEGER PRIMARY KEY,
    created_at   TEXT NOT NULL,
    kind         TEXT NOT NULL,
    file_name    TEXT
  );
  CREATE TABLE batch_words (
    batch_id     INTEGER NOT NULL REFERENCES batches(id),
    word_id      INTEGER NOT NULL REFERENCES words(id),
    PRIMARY KEY (batch_id, word_id)
  );
`];

export class RepeatsNotConfirmed extends Error {}

const now = () => new Date().toISOString();

export class Library {
  #db;

  constructor(file) {
    this.#db = new DatabaseSync(file);
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
    const { user_version: version } = this.#db.prepare('PRAGMA user_version').get();
    if (version > MIGRATIONS.length) {
      this.#db.close();
      throw new Error('This library was made by a newer version of Kobo Words. Update the app to open it.');
    }
    for (let v = version; v < MIGRATIONS.length; v++) {
      this.#transaction(() => this.#db.exec(`${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1};`));
    }
  }

  close() {
    this.#db.close();
  }

  #transaction(work) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  // Adds words not seen before and leaves every existing word alone. Book
  // names from the Kobo are refreshed, but one that has vanished isn't blanked.
  importWords(rows) {
    const addBook = this.#db.prepare(`
      INSERT INTO books (volume_id, kobo_title, kobo_author, path_title, path_author)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (volume_id) DO UPDATE SET
        kobo_title = COALESCE(excluded.kobo_title, kobo_title),
        kobo_author = COALESCE(excluded.kobo_author, kobo_author)`);
    const addWord = this.#db.prepare(`
      INSERT INTO words (original, display, volume_id, saved_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (original) DO NOTHING`);
    return this.#transaction(() => {
      let added = 0;
      let found = 0;
      for (const row of rows) {
        if (!row.original?.trim()) continue;
        found++;
        const volumeId = row.volumeId ?? '';
        const guess = bookFromVolumeId(volumeId);
        addBook.run(volumeId, row.title?.trim() || null, row.author?.trim() || null, guess.title, guess.author);
        added += Number(addWord.run(row.original, cleanWord(row.original), volumeId, row.savedAt ?? null).changes);
      }
      return { found, added };
    });
  }

  words() {
    const rows = this.#db.prepare(`
      SELECT w.*, b.my_title, b.my_author,
             COALESCE(b.kobo_title, b.path_title) AS auto_title,
             COALESCE(b.kobo_author, b.path_author) AS auto_author,
             b.kobo_title IS NULL AS off_device
      FROM words w JOIN books b USING (volume_id)
      ORDER BY w.saved_at, w.id`).all();

    const words = rows.map((r) => ({
      id: r.id,
      original: r.original,
      word: r.display,
      volumeId: r.volume_id,
      title: r.my_title ?? r.auto_title,
      author: r.my_author ?? r.auto_author,
      titleFromPath: Boolean(r.off_device && !r.my_title && r.auto_title),
      savedAt: r.saved_at,
      definition: r.definition,
      status: r.status,
      source: r.source,
      choices: senseChoices(JSON.parse(r.senses)),
      excluded: Boolean(r.excluded),
      exportedAt: r.exported_at,
      duplicateOf: null,
    }));

    // "Raucous" and "raucous," are separate on the Kobo but the same card.
    // The exported one wins, so the other can't slip into a later export.
    const leaders = new Map();
    for (const word of words) {
      if (word.excluded && !word.exportedAt) continue;
      const key = frontKey(word.word);
      const leader = leaders.get(key);
      if (!leader || (word.exportedAt && !leader.exportedAt)) leaders.set(key, word);
    }
    for (const word of words) {
      const leader = leaders.get(frontKey(word.word));
      if (leader && leader !== word && !word.exportedAt) word.duplicateOf = leader.id;
    }
    return words;
  }

  word(id) {
    return this.words().find((w) => w.id === id);
  }

  updateWord(id, { word, definition }) {
    this.#transaction(() => {
      if (definition !== undefined) {
        this.#db.prepare(`UPDATE words SET definition = ?, status = 'edited', source = NULL WHERE id = ?`)
          .run(definition.trim(), id);
      }
      if (word !== undefined && word.trim()) {
        this.#db.prepare(`
          UPDATE words SET display = ?, my_display = 1,
            status = CASE WHEN status = 'edited' THEN status ELSE 'pending' END
          WHERE id = ? AND display <> ?`).run(word.trim(), id, word.trim());
      }
    });
  }

  updateBook(volumeId, { title, author }) {
    const set = (column, value) =>
      this.#db.prepare(`UPDATE books SET ${column} = ? WHERE volume_id = ?`).run(value.trim() || null, volumeId);
    if (title !== undefined) set('my_title', title);
    if (author !== undefined) set('my_author', author);
  }

  #setEach(sql, ids) {
    const statement = this.#db.prepare(sql);
    this.#transaction(() => ids.forEach((id) => statement.run(id)));
  }

  setExcluded(ids, excluded) {
    this.#setEach(`UPDATE words SET excluded = ${excluded ? 1 : 0} WHERE id = ?`, ids);
  }

  setExported(ids, exported) {
    this.#setEach(
      exported
        ? `UPDATE words SET exported_at = COALESCE(exported_at, '${now()}') WHERE id = ?`
        : 'UPDATE words SET exported_at = NULL WHERE id = ?',
      ids,
    );
  }

  // Forgets the current definition so the dictionaries are asked again.
  resetDefinitions(ids) {
    this.#setEach(`UPDATE words SET definition = '', status = 'pending', source = NULL, senses = '[]' WHERE id = ?`, ids);
  }

  retryOffline() {
    this.#db.exec(`UPDATE words SET status = 'pending' WHERE status = 'offline'`);
  }

  pending() {
    return this.#db.prepare(`SELECT id, display AS word, original FROM words WHERE status = 'pending' ORDER BY saved_at, id`).all();
  }

  // Lookups finish in the background, so `word` guards against the user having
  // edited the definition or the word itself in the meantime.
  saveLookup(id, word, { status, source = null, senses = [], lowercase = false }) {
    this.#db.prepare(`
      UPDATE words SET status = ?, source = ?, senses = ?, definition = ?,
        display = CASE WHEN ? AND NOT my_display THEN ? ELSE display END
      WHERE id = ? AND display = ? AND status = 'pending'`)
      .run(status, source, JSON.stringify(senses), senses.length ? senseText(senses[0]) : '',
        lowercase ? 1 : 0, word.toLowerCase(), id, word);
  }

  // Re-applies `improve` to dictionary definitions already in the library.
  // Skips definitions the user wrote or chose, and words already exported.
  refreshSenses(improve) {
    const rows = this.#db.prepare(`
      SELECT id, display, definition, senses FROM words
      WHERE status = 'found' AND exported_at IS NULL`).all();
    const save = this.#db.prepare('UPDATE words SET senses = ?, definition = ? WHERE id = ?');
    this.#transaction(() => {
      for (const row of rows) {
        const senses = JSON.parse(row.senses);
        if (!senses.length || row.definition !== senseText(senses[0])) continue;
        const better = improve(senses, row.display);
        const json = JSON.stringify(better);
        if (json !== row.senses) save.run(json, senseText(better[0]), row.id);
      }
    });
  }

  batches() {
    return this.#db.prepare(`
      SELECT b.id, b.created_at AS createdAt, b.kind, b.file_name AS fileName,
             COUNT(*) AS count, SUM(w.exported_at IS NOT NULL) AS stillExported
      FROM batches b JOIN batch_words bw ON bw.batch_id = b.id JOIN words w ON w.id = bw.word_id
      GROUP BY b.id ORDER BY b.id DESC`).all();
  }

  batchWordIds(batchId) {
    return this.#db.prepare('SELECT word_id AS id FROM batch_words WHERE batch_id = ?').all(batchId).map((r) => r.id);
  }

  // Works out exactly which cards an export would contain, and why others are left out.
  // scope: 'new', 'all', or { batchId }
  planExport({ scope = 'new', includeUndefined = false } = {}) {
    const words = this.words();
    const exportedFronts = new Set(words.filter((w) => w.exportedAt).map((w) => frontKey(w.word)));
    const inBatch = scope.batchId ? new Set(this.batchWordIds(scope.batchId)) : null;

    const plan = { cards: [], repeats: 0, undefinedCount: 0, duplicates: 0, excluded: 0 };
    const fronts = new Set();
    // Exported words go first so that they, not an unexported twin, claim a front.
    const claimOrder = [...words].sort((a, b) => Boolean(b.exportedAt) - Boolean(a.exportedAt));
    const chosen = new Set();
    for (const w of claimOrder) {
      if (inBatch && !inBatch.has(w.id)) continue;
      if (scope === 'new' && w.exportedAt) continue;
      if (w.excluded) { plan.excluded++; continue; }
      const key = frontKey(w.word);
      if (fronts.has(key) || (scope === 'new' && exportedFronts.has(key))) { plan.duplicates++; continue; }
      if (!w.definition) {
        plan.undefinedCount++;
        if (!includeUndefined) continue;
      }
      fronts.add(key);
      chosen.add(w.id);
      if (exportedFronts.has(key)) plan.repeats++;
    }
    plan.cards = words.filter((w) => chosen.has(w.id))
      .map((w) => ({ id: w.id, front: w.word, back: cardBack(w.definition, w.title) }));
    return plan;
  }

  // Records the export and runs `write` in one step: if writing fails, no word
  // is marked as exported.
  commitExport(options, { kind, fileName = null, confirmedRepeats = false }, write) {
    return this.#transaction(() => {
      const plan = this.planExport(options);
      if (!plan.cards.length) throw new Error('There is nothing to export.');
      if (plan.repeats && !confirmedRepeats) {
        throw new RepeatsNotConfirmed(`${plan.repeats} of these words were exported before.`);
      }
      const time = now();
      const { lastInsertRowid: batchId } = this.#db
        .prepare('INSERT INTO batches (created_at, kind, file_name) VALUES (?, ?, ?)').run(time, kind, fileName);
      const link = this.#db.prepare('INSERT INTO batch_words (batch_id, word_id) VALUES (?, ?)');
      const mark = this.#db.prepare('UPDATE words SET exported_at = ? WHERE id = ?');
      for (const card of plan.cards) {
        link.run(batchId, card.id);
        mark.run(time, card.id);
      }
      write(plan.cards);
      return { count: plan.cards.length };
    });
  }
}
