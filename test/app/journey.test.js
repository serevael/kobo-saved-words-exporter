// Drives the real window against a made-up Kobo: import, edit, export, restart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import electron from 'electron';
import { makeKobo, tempDir, WORDS } from '../fixture.js';

const project = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.env.SHOTS;

async function launch(data, roots) {
  const packaged = process.env.KOBO_WORDS_EXE;
  const app = await _electron.launch({
    executablePath: packaged ?? electron,
    args: packaged ? [] : [project],
    env: { ...process.env, KOBO_WORDS_DATA: data, KOBO_WORDS_ROOTS: roots, KOBO_WORDS_OFFLINE: '1' },
  });
  // Keep the test off the real clipboard.
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = (text) => { globalThis.copied = text; };
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
  const saveTo = (file) => app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  return { app, page, errors, shot, saveTo };
}
const button = (page, name) => page.getByRole('button', { name });

test('from plugged in to exported, twice, without repeats', async () => {
  const data = tempDir();
  const kobo = tempDir();
  const out = tempDir();
  let { app, page, errors, shot, saveTo } = await launch(data, kobo);

  await page.getByText('Plug in your Kobo').waitFor();
  await shot('1-no-kobo');
  makeKobo(kobo);
  await page.locator('.row').nth(3).waitFor();
  await page.getByText('Couldn’t reach the dictionary').waitFor();
  assert.equal(await page.locator('.word', { hasText: /^raucous$/ }).count(), 1);

  await page.locator('.row', { hasText: 'pi-jaw' }).click();
  await page.getByLabel('Definition on the back').fill('School slang: a long, "moral" lecture');
  await page.getByLabel('Book').fill('My Orchard');
  await page.locator('.row', { hasText: 'colonnades' }).click();
  await page.locator('.row', { hasText: 'School slang' }).waitFor();
  await shot('2-library');
  await button(page, /series of arches/).click();
  await page.locator('.row', { hasText: 'series of arches' }).waitFor();
  await page.locator('.row', { hasText: 'raucous' }).click();
  await button(page, 'Exclude from exports').click();
  await page.locator('.row.out').waitFor();

  await saveTo(path.join(kobo, 'cards.csv'));
  await button(page, /^Export 3 new words/).click();
  await button(page, /^Save 3 cards/).click();
  await page.getByText('never writes to it').waitFor();
  assert.equal(fs.existsSync(path.join(kobo, 'cards.csv')), false);

  await saveTo(path.join(out, 'one.csv'));
  await button(page, /^Export 3 new words/).click();
  await shot('3-export');
  await button(page, /^Save 3 cards/).click();
  await page.getByText('Saved 3 cards').waitFor();
  const csv = fs.readFileSync(path.join(out, 'one.csv'), 'utf8');
  assert.equal(csv.split('\r\n').length, 4);
  assert.match(csv, /^genuflected,".*\(The Salt, the Sea\)"\r\n/);
  assert.ok(csv.includes('pi-jaw,"School slang: a long, ""moral"" lecture (My Orchard)"\r\n'));
  assert.deepEqual(errors, []);
  await app.close();

  // A new word is saved, one old word vanishes, and the app restarts.
  makeKobo(kobo, [...WORDS.slice(1), ['laconic', 'book-1', '2026-08-01T10:00:00Z']]);
  ({ app, page, errors, shot, saveTo } = await launch(data, kobo));
  await page.locator('.row').nth(4).waitFor();
  assert.equal(await page.locator('.row.out').count(), 1);
  await saveTo(path.join(out, 'two.csv'));
  await button(page, /^Export 1 new word/).click();
  await button(page, /^Save 1 card/).click();
  await page.getByText('Saved 1 card').waitFor();
  assert.match(fs.readFileSync(path.join(out, 'two.csv'), 'utf8'), /^laconic,[^\r]*\r\n$/);

  // Everything: blocked until the repeats are confirmed.
  await button(page, /^Export…/).click();
  await page.getByText('Everything').click();
  await page.getByText('4 words were exported before').waitFor();
  assert.equal(await button(page, /^Save 4 cards/).isDisabled(), true);
  await page.getByText('Export them anyway').click();
  await shot('4-repeats');
  await button(page, 'Copy as text').click();
  await page.getByText('Copied 4 cards').waitFor();
  const text = await app.evaluate(() => globalThis.copied);
  assert.equal(text.split('\n').length, 4);
  assert.ok(text.split('\n').every((line) => line.split('\t').length === 2));

  // A lost file: put the first batch back into the next export.
  await button(page, 'Export history').click();
  await shot('5-history');
  await button(page, 'Mark as not exported').last().click();
  await button(page, /^Export 3 new words/).waitFor();
  assert.deepEqual(errors, []);
  await app.close();
});

test('shows clear states for an empty Kobo and a broken database', async () => {
  const kobo = tempDir();
  makeKobo(kobo, []);
  let { app, page, shot } = await launch(tempDir(), kobo);
  await page.getByText('No saved words yet').waitFor();
  await shot('6-empty');
  await app.close();

  fs.writeFileSync(path.join(kobo, '.kobo', 'KoboReader.sqlite'), 'garbage');
  ({ app, page, shot } = await launch(tempDir(), kobo));
  await page.getByText('isn\'t a Kobo database').waitFor();
  await shot('7-error');
  await app.close();
});
