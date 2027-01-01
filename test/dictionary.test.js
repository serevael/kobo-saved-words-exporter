import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DefinitionFinder } from '../src/core/definitions.js';
import { Library } from '../src/core/library.js';
import { htmlToText, Wiktionary } from '../src/core/wiktionary.js';
import { WordNet } from '../src/core/wordnet.js';
import { tempDir } from './fixture.js';

const dict = createRequire(import.meta.url)('wordnet-db').path;
const wordnet = new WordNet(dict);

test('WordNet handles plain, inflected and multi-word entries', () => {
  assert.match(wordnet.lookup('laconic').senses[0].text, /brief/);
  assert.equal(wordnet.lookup('genuflected').senses[0].from, 'genuflect');
  assert.equal(wordnet.lookup('colonnades').senses[0].from, 'colonnade');
  assert.equal(wordnet.lookup('lacunae').senses[0].from, 'lacuna');
  assert.ok(wordnet.lookup('basso profundo'));
  assert.equal(wordnet.lookup('Raucous').lowercase, true);
  assert.equal(wordnet.lookup('Paris').senses.length > 0, true);
  for (const word of ['cwtch', 'driech', 'pi-jaw', 'zzzz', '', "'", '%']) assert.equal(wordnet.lookup(word), null, word);
});

test('WordNet finds entries throughout its files, including the edges', () => {
  for (const pos of ['noun', 'verb', 'adj', 'adv']) {
    const lemmas = fs.readFileSync(path.join(dict, `index.${pos}`), 'latin1').split('\n')
      .filter((line) => line && !line.startsWith(' ')).map((line) => line.split(' ')[0]);
    const sample = lemmas.filter((_, i) => i % 701 === 0 || i === lemmas.length - 1);
    for (const lemma of sample) assert.ok(wordnet.lookup(lemma.replaceAll('_', ' ')), lemma);
  }
});

const page = (definition, code = 'en', language = 'English') =>
  ({ [code]: [{ partOfSpeech: 'Noun', language, definitions: [{ definition }] }] });
const formOf = (target) =>
  `<span class="form-of-definition">plural of <span class="form-of-definition-link"><a title="${target}">${target}</a></span></span>`;

function fakeFetch(pages) {
  const asked = [];
  const fetch = async (url) => {
    const word = decodeURIComponent(url.split('/').at(-1));
    asked.push(word);
    const found = pages[word];
    if (found === 'down') throw new Error('network');
    return { ok: Boolean(found), status: found ? 200 : 404, json: async () => found };
  };
  return { fetch, asked };
}

test('Wiktionary strips markup, follows "form of" links and names other languages', async () => {
  assert.equal(htmlToText('<style>.x{}</style>A <a href="#">cubby&amp;hole</a>&#39;s&nbsp;end'), "A cubby&hole's end");
  const { fetch } = fakeFetch({
    cwtches: page(formOf('cwtch')), cwtch: page('A <b>hug</b>.'), driech: page('Dreary', 'sco', 'Scots'), loop: page(formOf('loop')),
  });
  const wiktionary = new Wiktionary(fetch);
  assert.deepEqual((await wiktionary.lookup('cwtches')).senses, [{ pos: 'noun', text: 'A hug', from: 'cwtch' }]);
  assert.equal((await wiktionary.lookup('driech')).senses[0].text, 'Scots: Dreary');
  assert.equal(await wiktionary.lookup('loop'), null);
  assert.equal(await wiktionary.lookup('nothing'), null);
});

test('failed lookups do not block others, and only words are sent', async () => {
  const library = new Library(path.join(tempDir(), 'library.sqlite'));
  const sentence = 'a whole sentence highlighted by accident from the book';
  library.importWords(['jumar', 'broken', 'cwtch', 'qqqq', sentence, 'laconic']
    .map((original, i) => ({ original, volumeId: 'secret-book', title: 'Secret', savedAt: `2026-01-0${i + 1}` })));
  const { fetch, asked } = fakeFetch({ jumar: page('A clamp'), broken: 'down', cwtch: page('A hug') });
  const missingWordNet = { lookup: (w) => (w === 'laconic' ? wordnet.lookup(w) : null) };
  await new DefinitionFinder({ library, wordnet: missingWordNet, wiktionary: new Wiktionary(fetch) }).run();
  assert.deepEqual(library.words().map((w) => w.status), ['found', 'offline', 'found', 'missing', 'missing', 'found']);
  assert.deepEqual([...new Set(asked)].sort(), ['broken', 'cwtch', 'jumar', 'qqqq']);
});

test('waits as long as Wiktionary asks when it is busy', async () => {
  const waits = [];
  let calls = 0;
  const fetch = async () => (++calls < 3
    ? { ok: false, status: 429, headers: new Headers({ 'retry-after': '13' }) }
    : { ok: true, status: 200, json: async () => page('A hug') });
  const wiktionary = new Wiktionary(fetch, async (ms) => { waits.push(ms); });
  assert.equal((await wiktionary.lookup('cwtch')).senses[0].text, 'A hug');
  assert.deepEqual(waits, [14000, 14000]);
});
