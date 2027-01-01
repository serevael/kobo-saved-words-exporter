import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefinitionFinder } from './core/definitions.js';
import { toCsv, toTabbed } from './core/export.js';
import { findKobo, isOnKobo, readSavedWords, sweepCopies } from './core/kobo.js';
import { Library, RepeatsNotConfirmed } from './core/library.js';
import { Wiktionary } from './core/wiktionary.js';
import { WordNet } from './core/wordnet.js';

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.env.KOBO_WORDS_DATA) app.setPath('userData', process.env.KOBO_WORDS_DATA);

let window;
let library;
let finder;
// status: none | reading | ready | error
let device = { status: 'none', path: null, message: null, result: null };

const snapshot = () => ({
  words: library.words(),
  batches: library.batches(),
  device,
  lookingUp: finder.running,
});

let queued = false;
function publish() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    if (window && !window.isDestroyed()) window.webContents.send('state', snapshot());
  }, 30);
}

function setDevice(next) {
  device = { ...device, ...next };
  publish();
}

const copyRoot = () => path.join(app.getPath('userData'), 'import');

let importing = false;
async function importFrom(source) {
  if (importing) return;
  importing = true;
  setDevice({ status: 'reading', path: source, message: null });
  try {
    const rows = await readSavedWords(source, copyRoot());
    const result = library.importWords(rows);
    library.retryOffline();
    setDevice({ status: 'ready', result: { ...result, at: Date.now() } });
    finder.run();
  } catch (error) {
    setDevice({ status: 'error', message: error.message, result: null });
  } finally {
    importing = false;
  }
}

// Imports once each time a Kobo appears. `seen` stops a failed import looping.
let seen = null;
async function watchForKobo() {
  try {
    const found = await findKobo();
    if (found && found !== seen) {
      seen = found;
      await importFrom(found);
    } else if (!found && seen) {
      seen = null;
      if (!importing) setDevice({ status: 'none', path: null, message: null, result: null });
    }
  } finally {
    setTimeout(watchForKobo, 2500);
  }
}

function writeCsv(file, cards) {
  const draft = `${file}.part`;
  try {
    fs.writeFileSync(draft, toCsv(cards), 'utf8');
    fs.renameSync(draft, file);
  } catch (error) {
    fs.rmSync(draft, { force: true });
    throw new Error(`The file couldn't be saved (${error.code}). Nothing was marked as exported. Try another folder, or close the file if it's open elsewhere.`);
  }
}

const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

const actions = {
  getState: () => snapshot(),

  async importNow() {
    const found = await findKobo();
    if (!found) {
      setDevice({ status: 'none', path: null, message: null, result: null });
      return { found: false };
    }
    seen = found;
    await importFrom(found);
    return { found: true };
  },

  async chooseFile() {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: 'Choose KoboReader.sqlite',
      properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent'],
      filters: [{ name: 'Kobo database', extensions: ['sqlite'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (!canceled) await importFrom(filePaths[0]);
  },

  updateWord: (id, patch) => {
    library.updateWord(id, patch);
    if (library.pending().length) finder.run();
  },
  updateBook: (volumeId, patch) => library.updateBook(volumeId, patch),
  setExcluded: (ids, value) => library.setExcluded(ids, value),
  setExported: (ids, value) => library.setExported(ids, value),
  lookUpAgain: (ids) => {
    library.resetDefinitions(ids);
    finder.run();
  },
  markBatchNotExported: (batchId) => library.setExported(library.batchWordIds(batchId), false),

  planExport: (options) => {
    const { cards, ...counts } = library.planExport(options);
    return { ...counts, ids: cards.map((c) => c.id), sample: cards[0] ?? null };
  },

  async saveCsv(options, confirmedRepeats) {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      title: 'Save flashcards',
      defaultPath: path.join(app.getPath('downloads'), `kobo-words-${today()}.csv`),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
      properties: ['showOverwriteConfirmation', 'dontAddToRecent'],
    });
    if (canceled) return null;
    if (await isOnKobo(filePath)) {
      throw new Error('That folder is on the Kobo, and this app never writes to it. Choose a folder on your computer.');
    }
    const { count } = library.commitExport(
      options,
      { kind: 'csv', fileName: path.basename(filePath), confirmedRepeats },
      (cards) => writeCsv(filePath, cards),
    );
    return { count, filePath };
  },

  // Copying alone doesn't count as exporting: the text may be headed for
  // another app, or nowhere. The window then offers to record it.
  copyText(options) {
    const { cards } = library.planExport(options);
    if (!cards.length) throw new Error('There is nothing to copy.');
    clipboard.writeText(toTabbed(cards));
    return { count: cards.length, ids: cards.map((c) => c.id) };
  },

  showFile: (file) => shell.showItemInFolder(file),
};

for (const [name, action] of Object.entries(actions)) {
  ipcMain.handle(name, async (_event, ...args) => {
    try {
      const value = await action(...args);
      if (name !== 'getState' && name !== 'planExport') publish();
      return { value };
    } catch (error) {
      return { error: error.message, repeats: error instanceof RepeatsNotConfirmed };
    }
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 880,
    minHeight: 560,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17191b' : '#f4f5f5',
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.loadFile(path.join(here, 'ui', 'index.html'));
}

async function start() {
  await app.whenReady();
  Menu.setApplicationMenu(null);
  fs.mkdirSync(copyRoot(), { recursive: true });
  await sweepCopies(copyRoot());
  const file = path.join(app.getPath('userData'), 'library.sqlite');
  try {
    library = new Library(file);
  } catch (error) {
    dialog.showErrorBox('Kobo Words can’t open your library', `${error.message}\n\nThe library file has been left as it is:\n${file}`);
    app.exit(1);
    return;
  }
  const wordnetDir = app.isPackaged
    ? path.join(process.resourcesPath, 'wordnet')
    : path.join(here, '..', 'node_modules', 'wordnet-db', 'dict');
  const fetcher = process.env.KOBO_WORDS_OFFLINE
    ? () => Promise.reject(new Error('offline'))
    : (url, options) => net.fetch(url, options);
  finder = new DefinitionFinder({
    library,
    wordnet: new WordNet(wordnetDir),
    wiktionary: new Wiktionary(fetcher),
    onChange: publish,
  });
  createWindow();
  library.retryOffline();
  finder.refresh();
  finder.run();
  watchForKobo();
}

// Two copies of the app would fight over one library.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  start();
} else {
  app.quit();
}
