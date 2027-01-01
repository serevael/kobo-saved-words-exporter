import assert from 'node:assert/strict';
import test from 'node:test';
import { bookFromVolumeId } from '../src/core/bookname.js';
import { cleanWord, frontKey } from '../src/core/clean.js';
import { cardBack, toCsv, toTabbed } from '../src/core/export.js';

test('cleans stray punctuation but keeps the word intact', () => {
  for (const [raw, want] of [
    ['pi-jaw,', 'pi-jaw'], ['“Raucous!”', 'Raucous'], ['  porte   cochere ', 'porte cochere'],
    ['o’clock', "o'clock"], ['colon\u00ADnade', 'colonnade'], ['cafe\u0301.', 'café'], ['—', '—'],
  ]) assert.equal(cleanWord(raw), want);
  assert.equal(frontKey('Raucous,'), frontKey('raucous'));
});

test('recovers titles and authors from file paths', () => {
  const root = 'file:///mnt/onboard/';
  for (const [path, title, author] of [
    ['Simmons, Den/Rise of Endymion (hc-4), The - Den Simmons.kepub.epub', 'The Rise of Endymion', 'Den Simmons'],
    ['Marsh, Bo/Dune - Part Two.epub', 'Dune - Part Two', 'Bo Marsh'],
    ['Plain Book.epub', 'Plain Book', null],
    ['Salt Road - Ada Quill.epub', 'Salt Road', 'Ada Quill'],
    ['Quill, Ada/Salt_ A History - Ada Quill.pdf', 'Salt: A History', 'Ada Quill'],
    ['Quill, Ada/Moss%20Garden - Ada Quill.epub', 'Moss Garden', 'Ada Quill'],
    ['Quill, Ada/100% Moss - Ada Quill.epub', '100% Moss', 'Ada Quill'],
    ['Quill, Ada/Moss (Revised Edition) - Ada Quill.epub', 'Moss (Revised Edition)', 'Ada Quill'],
  ]) assert.deepEqual(bookFromVolumeId(root + path), { title, author }, path);
  assert.deepEqual(bookFromVolumeId('2f1c-uuid'), { title: null, author: null });
});

test('writes the CSV format Noji accepted', () => {
  const cards = [
    { front: 'laconic', back: cardBack('Using very few words', 'The Rise of Endymion') },
    { front: 'cwtch', back: cardBack('Welsh: a cuddle or hug; also a cubbyhole. Rhymes with "butch"', 'A Deadly Education') },
  ];
  assert.equal(toCsv(cards),
    'laconic,Using very few words (The Rise of Endymion)\r\n'
    + 'cwtch,"Welsh: a cuddle or hug; also a cubbyhole. Rhymes with ""butch"" (A Deadly Education)"\r\n');
  assert.equal(toCsv([{ front: 'a', back: 'x\ny' }]), 'a,"x\ny"\r\n');
  assert.equal(toTabbed([{ front: 'a', back: 'x\ty\nz' }, { front: 'b', back: 'c' }]), 'a\tx y z\nb\tc');
  assert.equal(cardBack('Only a meaning', null), 'Only a meaning');
});
