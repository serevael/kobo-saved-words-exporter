import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { Library, RepeatsNotConfirmed } from '../src/core/library.js';
import { ORPHAN, tempDir } from './fixture.js';

const row = (original, extra = {}) => ({
  original, volumeId: 'book-1', title: 'Salt', author: 'Bo Marsh', savedAt: '2026-07-01T00:00:00Z', ...extra,
});

function setup(words = ['alpha', 'beta', 'gamma']) {
  const file = path.join(tempDir(), 'library.sqlite');
  const library = new Library(file);
  library.importWords(words.map((w) => row(w)));
  const id = (original) => library.words().find((w) => w.original === original).id;
  for (const w of library.words()) library.updateWord(w.id, { definition: `About ${w.original}` });
  return { file, library, id };
}
const fronts = (library, options) => library.planExport(options).cards.map((c) => c.front);
const save = (library, options, confirmedRepeats) =>
  library.commitExport(options, { kind: 'csv', fileName: 'a.csv', confirmedRepeats }, () => {});

test('re-import adds only new words and keeps edits, exclusions and missing words', () => {
  const { file, library, id } = setup();
  library.updateWord(id('alpha'), { definition: 'Mine', word: 'Alpha!' });
  library.setExcluded([id('beta')], true);
  library.updateBook('book-1', { title: 'My Title' });
  save(library, {});
  library.close();

  const reopened = new Library(file);
  assert.deepEqual(reopened.importWords([row('alpha', { title: 'Renamed' }), row('delta')]), { found: 2, added: 1 });
  const words = Object.fromEntries(reopened.words().map((w) => [w.original, w]));
  assert.equal(Object.keys(words).length, 4);
  assert.equal(words.alpha.definition, 'Mine');
  assert.equal(words.alpha.word, 'Alpha!');
  assert.ok(words.alpha.exportedAt);
  assert.equal(words.beta.excluded, true);
  assert.equal(words.gamma.title, 'My Title');
});

test('a book that leaves the Kobo keeps its real title', () => {
  const { library } = setup(['alpha']);
  library.importWords([row('alpha', { title: null, author: null })]);
  assert.equal(library.words()[0].title, 'Salt');
});

test('orphaned words get a title from their path, and a correction covers the book', () => {
  const { library } = setup([]);
  library.importWords(['one', 'two'].map((w) => row(w, { volumeId: ORPHAN, title: null, author: null })));
  assert.deepEqual(library.words().map((w) => [w.title, w.author]), Array(2).fill(['The Clockwork Orchard', 'Ada Quill']));
  library.updateBook(ORPHAN, { title: 'Orchard', author: 'A. Quill' });
  assert.deepEqual(library.words().map((w) => [w.title, w.author]), Array(2).fill(['Orchard', 'A. Quill']));
  library.updateBook(ORPHAN, { title: '' });
  assert.equal(library.words()[0].title, 'The Clockwork Orchard');
});

test('exported words stay out of later default exports', () => {
  const { library, id } = setup();
  assert.equal(save(library, {}).count, 3);
  library.updateWord(id('alpha'), { definition: 'Changed' });
  library.importWords([row('alpha'), row('delta')]);
  library.updateWord(id('delta'), { definition: 'D' });
  assert.deepEqual(fronts(library), ['delta']);
});

test('repeats need confirmation', () => {
  const { library } = setup();
  save(library, {});
  assert.equal(library.planExport({ scope: 'all' }).repeats, 3);
  assert.throws(() => save(library, { scope: 'all' }), RepeatsNotConfirmed);
  assert.equal(save(library, { scope: 'all' }, true).count, 3);
});

test('a lost file can be recovered either way', () => {
  const { library, id } = setup();
  save(library, {});
  library.importWords([row('delta')]);
  library.updateWord(id('delta'), { definition: 'D' });
  save(library, {});
  const [second, first] = library.batches();
  assert.deepEqual([second.count, first.count], [1, 3]);
  assert.deepEqual(fronts(library, { scope: { batchId: second.id } }), ['delta']);
  library.setExported(library.batchWordIds(second.id), false);
  assert.deepEqual(fronts(library), ['delta']);
  assert.equal(library.planExport({ scope: { batchId: second.id } }).repeats, 0);
});

test('a failed write marks nothing as exported', () => {
  const { library } = setup();
  assert.throws(() => library.commitExport({}, { kind: 'csv' }, () => { throw new Error('disk full'); }), /disk full/);
  assert.equal(library.batches().length, 0);
  assert.equal(fronts(library).length, 3);
});

test('variants of one word make one card, even across exports', () => {
  const { library, id } = setup(['raucous', 'Raucous,']);
  assert.equal(library.planExport().duplicates, 1);
  save(library, {});
  assert.deepEqual(fronts(library), []);
  assert.equal(library.planExport({ scope: 'all' }).cards.length, 1);
  library.updateWord(id('Raucous,'), { word: 'raucously' });
  assert.deepEqual(fronts(library), ['raucously']);
});

test('words without a definition are held back unless asked for', () => {
  const { library, id } = setup();
  library.updateWord(id('beta'), { definition: '' });
  assert.deepEqual(fronts(library), ['alpha', 'gamma']);
  assert.equal(library.planExport().undefinedCount, 1);
  assert.equal(library.planExport({ includeUndefined: true }).cards[1].back, '(Salt)');
});

test('a late lookup never overwrites an edit', () => {
  const library = new Library(path.join(tempDir(), 'library.sqlite'));
  library.importWords([row('alpha'), row('Beta')]);
  const [a, b] = library.words();
  library.updateWord(a.id, { definition: 'Mine' });
  const result = { status: 'found', source: 'WordNet', senses: [{ pos: 'noun', text: 'theirs', from: null }], lowercase: true };
  library.saveLookup(a.id, 'alpha', result);
  library.saveLookup(b.id, 'Beta', result);
  assert.equal(library.word(a.id).definition, 'Mine');
  assert.deepEqual([library.word(b.id).definition, library.word(b.id).word], ['Theirs', 'beta']);
});
