import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { senseChoices, senseText } from '../src/core/definition.js';
import { DefinitionFinder } from '../src/core/definitions.js';
import { Library } from '../src/core/library.js';
import { addRoots } from '../src/core/roots.js';
import { WordNet } from '../src/core/wordnet.js';
import { tempDir } from './fixture.js';

const wordnet = new WordNet(createRequire(import.meta.url)('wordnet-db').path);
const card = (word, text, from = null) => senseText(addRoots([{ pos: '', text, from }], word, wordnet)[0]);

test('adds the meaning of a root word', () => {
  assert.equal(card('sepulchral', 'of or relating to a sepulchre'),
    'Of or relating to a sepulchre (a chamber that is used as a grave)');
  assert.match(card('laconically', 'in a dry laconic manner'), /^In a dry laconic manner \(laconic: brief/);
  assert.equal(card('libidinal', 'belonging to the libido'), 'Belonging to the libido (a Freudian term for sexual urge or desire)');
  assert.match(card('sepulchral', 'Of, relating to, or resembling a sepulchre'), /\(a chamber/);
});

test('leaves everyday, unknown, circular and self-explanatory definitions alone', () => {
  for (const [word, text] of [
    ['vulpine', 'Resembling or characteristic of a fox'],
    ['xish', 'Of or relating to qqqqq'],
    ['sidereal', 'Of or relating to the stars or constellations'],
    ['crepuscular', 'Like twilight; dim'],
    ['professorially', 'In a professorial manner'],
    ['laconic', 'Brief and to the point'],
  ]) assert.equal(card(word, text), text);
  const circular = { explain: () => 'the quality of being fooish' };
  assert.equal(addRoots([{ text: 'of or relating to foo' }], 'fooish', circular)[0].root, undefined);
});

test('offers the plain version too', () => {
  const senses = addRoots([{ pos: 'adjective', text: 'of or relating to a sepulchre', from: null }], 'sepulchral', wordnet);
  assert.deepEqual(senseChoices(senses).map((c) => c.text.includes('(')), [true, false]);
});

test('updates an existing library but not edits or exported words', async () => {
  const library = new Library(path.join(tempDir(), 'library.sqlite'));
  library.importWords(['one', 'two', 'three'].map((original) => ({ original, volumeId: 'b' })));
  const [one, two, three] = library.words().map((w) => w.id);
  const senses = [{ pos: 'adjective', text: 'of or relating to a sepulchre', from: null }];
  for (const w of library.words()) library.saveLookup(w.id, w.word, { status: 'found', source: 'WordNet', senses });
  library.updateWord(two, { definition: 'Mine' });
  library.setExported([three], true);
  const finder = new DefinitionFinder({ library, wordnet });
  finder.refresh();
  finder.refresh();
  assert.match(library.word(one).definition, /^Of or relating to a sepulchre \(a chamber[^()]*\)$/);
  assert.equal(library.word(two).definition, 'Mine');
  assert.equal(library.word(three).definition, 'Of or relating to a sepulchre');
});
