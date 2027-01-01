const api = window.kobo;
const $ = (id) => document.getElementById(id);

let state = { words: [], batches: [], device: { status: 'none' }, lookingUp: false };
let filter = 'all';
let currentId = null;
const picked = new Set();

// ---------- helpers ----------

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'role') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const count = (n, noun = 'word') => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
const date = (iso) => {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : '';
};
const dateTime = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

let toastTimer;
function toast(message, action) {
  const box = $('toast');
  clearTimeout(toastTimer);
  const close = () => { box.hidden = true; };
  box.replaceChildren(h('span', {}, message));
  if (action) box.append(h('button', { onclick: () => { close(); action.run(); } }, action.label));
  box.append(h('button', { onclick: close }, 'Dismiss'));
  box.hidden = false;
  toastTimer = setTimeout(close, action ? 20000 : 6000);
}

async function call(name, ...args) {
  const { value, error } = await api[name](...args);
  if (error) {
    toast(error);
    return undefined;
  }
  return value ?? null;
}

// ---------- word list ----------

const isNew = (w) => !w.exportedAt && !w.excluded && !w.duplicateOf;
const FILTERS = [
  ['all', 'All', () => true],
  ['new', 'New', isNew],
  ['undefined', 'No definition', (w) => !w.definition && w.status !== 'pending' && !w.excluded],
  ['exported', 'Exported', (w) => w.exportedAt],
  ['excluded', 'Excluded', (w) => w.excluded],
];

function visibleWords() {
  const test = FILTERS.find(([key]) => key === filter)[2];
  const query = $('search').value.trim().toLowerCase();
  return state.words
    .filter(test)
    .filter((w) => !query || [w.word, w.original, w.title, w.author, w.definition]
      .some((text) => text?.toLowerCase().includes(query)))
    .reverse();
}

function meaning(w) {
  if (w.definition) return h('span', { className: 'meaning' }, w.definition);
  const text = {
    pending: 'Looking up…',
    offline: 'Couldn’t reach the dictionary',
    missing: 'No definition found',
    edited: 'No definition',
  }[w.status] ?? 'No definition';
  return h('span', { className: `meaning ${w.status === 'pending' ? '' : 'none'}` }, text);
}

function tag(w) {
  if (w.exportedAt) return h('span', { className: 'tag' }, 'Exported');
  if (w.excluded) return h('span', { className: 'tag' }, 'Excluded');
  if (w.duplicateOf) return h('span', { className: 'tag' }, 'Duplicate');
  return h('span', { className: 'tag new' }, 'New');
}

function row(w) {
  return h('div', {
    className: `row${w.id === currentId ? ' current' : ''}${w.excluded ? ' out' : ''}`,
    onclick: (event) => { if (event.target.type !== 'checkbox') select(w.id); },
  },
  h('input', {
    type: 'checkbox', checked: picked.has(w.id), 'aria-label': `Select ${w.word}`,
    onchange: (event) => {
      if (event.target.checked) picked.add(w.id); else picked.delete(w.id);
      renderBulk();
    },
  }),
  h('button', { className: 'row-main', 'data-id': w.id }, h('span', { className: 'word' }, w.word), meaning(w)),
  h('div', {}, h('span', { className: 'book', title: w.title ?? '' }, w.title ?? 'Unknown book'),
    h('span', { className: 'by' }, w.author ?? '')),
  h('div', { className: 'state' }, tag(w), h('span', { className: 'when' }, date(w.savedAt))));
}

function emptyState() {
  const { status, result } = state.device;
  const box = (title, text, ...choices) =>
    h('div', { className: 'empty' }, h('h1', {}, title), h('p', {}, text), h('div', { className: 'choices' }, choices));
  const choose = h('button', { onclick: () => call('chooseFile') }, 'Choose file…');

  if (state.words.length) return box('No words here', 'Nothing matches this filter and search.',
    h('button', { onclick: () => { filter = 'all'; $('search').value = ''; render(); } }, 'Show all words'));
  if (status === 'reading') return box('Reading your Kobo…', 'Copying the word list to this computer.');
  if (status === 'error') return box('Couldn’t read the Kobo database', state.device.message,
    h('button', { className: 'primary', onclick: retryImport }, 'Try again'), choose);
  if (status === 'ready' && result?.found === 0) return box('No saved words yet',
    'This Kobo’s word list is empty. While reading, press and hold a word, then save it from the dictionary pop-up. Reconnect the Kobo to see it here.', choose);
  return box('Plug in your Kobo',
    'Connect it by USB and tap Connect on its screen. Your saved words appear here by themselves. You can also choose a copy of KoboReader.sqlite.',
    h('button', { className: 'primary', onclick: retryImport }, 'Look again'), choose);
}

async function retryImport() {
  const result = await call('importNow');
  if (result && !result.found) toast('No Kobo found. Check the cable, and tap Connect on the Kobo’s screen.');
}

function renderList() {
  const list = $('list');
  const words = visibleWords();
  const top = list.scrollTop;
  const focused = document.activeElement?.dataset?.id;
  list.replaceChildren(...(words.length ? words.map(row) : [emptyState()]));
  list.scrollTop = top;
  if (focused) list.querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
}

function renderBulk() {
  const ids = [...picked];
  const bar = $('bulk');
  bar.hidden = !ids.length;
  if (!ids.length) return;
  const words = state.words.filter((w) => picked.has(w.id));
  const act = (label, name, value) => h('button', {
    onclick: async () => {
      if ((await call(name, ids, value)) !== undefined) { picked.clear(); render(); }
    },
  }, label);
  bar.replaceChildren(
    h('span', {}, `${count(ids.length)} selected`),
    words.some((w) => !w.exportedAt) ? act('Mark as exported', 'setExported', true) : '',
    words.some((w) => w.exportedAt) ? act('Mark as not exported', 'setExported', false) : '',
    words.some((w) => !w.excluded) ? act('Exclude', 'setExcluded', true) : '',
    words.some((w) => w.excluded) ? act('Include', 'setExcluded', false) : '',
    h('button', { onclick: () => { visibleWords().forEach((w) => picked.add(w.id)); render(); } }, 'Select all shown'),
    h('button', { className: 'quiet', onclick: () => { picked.clear(); render(); } }, 'Clear'),
  );
}

function renderHeader() {
  document.body.classList.toggle('bare', !state.words.length);
  const { status, path, result } = state.device;
  const waiting = state.words.filter((w) => w.status === 'pending').length;
  const [title, detail] = {
    none: ['No Kobo connected', state.words.length ? 'Showing your library' : ''],
    reading: ['Reading Kobo…', ''],
    error: ['Kobo not read', ''],
    ready: ['Words up to date', result ? (result.added ? `${result.added.toLocaleString()} added just now` : result.found ? `Nothing new among ${count(result.found)}` : '') : ''],
  }[status];
  $('device').replaceChildren(
    h('strong', { title: path ?? '' }, title),
    h('span', {}, waiting && state.lookingUp ? `Looking up ${count(waiting, 'definition')}…` : detail),
  );

  const fresh = state.words.filter((w) => isNew(w) && w.definition).length;
  $('export').textContent = fresh ? `Export ${count(fresh, 'new word')}…` : 'Export…';
  $('export').disabled = !state.words.length;
  $('history').disabled = !state.batches.length;

  const banner = $('banner');
  const offline = state.words.filter((w) => w.status === 'offline');
  const emptyKobo = status === 'ready' && result?.found === 0;
  banner.hidden = !state.words.length || !(status === 'error' || emptyKobo || (offline.length && !state.lookingUp));
  if (banner.hidden) return;
  if (status === 'error') {
    banner.replaceChildren(h('p', {}, `${state.device.message} Your library is unchanged.`), h('button', { onclick: retryImport }, 'Try again'));
  } else if (emptyKobo) {
    banner.replaceChildren(h('p', {}, 'This Kobo has no saved words. Everything already in your library is still here.'));
  } else {
    banner.replaceChildren(
      h('p', {}, `The online dictionary couldn’t be reached for ${count(offline.length)}. You can still edit and export.`),
      h('button', { onclick: () => call('lookUpAgain', offline.map((w) => w.id)) }, 'Try again'));
  }
}

function renderFilters() {
  $('filters').replaceChildren(...FILTERS.map(([key, label, test]) =>
    h('button', { 'aria-pressed': String(filter === key), onclick: () => { filter = key; render(); } },
      label, h('b', {}, ` ${state.words.filter(test).length}`))));
}

// ---------- editor ----------

// Unsaved typing, sent after a short pause, on leaving a field, or before exporting.
const unsaved = new Map();
let saveTimer;

function edit(key, name, target, patch) {
  unsaved.set(key, [name, target, patch]);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 500);
}

async function flush() {
  clearTimeout(saveTimer);
  const edits = [...unsaved.values()];
  unsaved.clear();
  await Promise.all(edits.map((args) => call(...args)));
}
window.addEventListener('beforeunload', flush);

function select(id) {
  flush();
  currentId = id;
  renderList();
  renderEditor(true);
}

const editorFields = {};

function renderEditor(rebuild = false) {
  const w = state.words.find((word) => word.id === currentId);
  const panel = $('editor');
  if (!w) {
    panel.replaceChildren(h('p', { className: 'hint' }, state.words.length ? 'Select a word to check its definition, book and author.' : ''));
    return;
  }

  // Typing is never interrupted: if a field has focus, only the rest refreshes.
  if (rebuild || panel.dataset.id !== String(w.id)) {
    const text = (key, className, onedit) => {
      const input = h('input', { type: 'text', className, oninput: (e) => onedit(e.target.value), onblur: flush });
      editorFields[key] = input;
      return input;
    };
    const definition = h('textarea', {
      oninput: (e) => edit('definition', 'updateWord', w.id, { definition: e.target.value }), onblur: flush,
    });
    Object.assign(editorFields, {
      definition,
      wordNote: h('div'), source: h('div'), senses: h('div'), bookNote: h('div'), actions: h('div', { className: 'actions' }),
    });
    panel.dataset.id = w.id;
    panel.replaceChildren(
      h('label', { className: 'field' }, h('span', {}, 'Word on the front'),
        text('word', 'headword', (v) => edit('word', 'updateWord', w.id, { word: v }))),
      editorFields.wordNote,
      h('label', { className: 'field' }, h('span', {}, 'Definition on the back'), definition),
      editorFields.source, editorFields.senses,
      h('label', { className: 'field' }, h('span', {}, 'Book'),
        text('title', '', (v) => edit('title', 'updateBook', w.volumeId, { title: v }))),
      h('label', { className: 'field' }, h('span', {}, 'Author'),
        text('author', '', (v) => edit('author', 'updateBook', w.volumeId, { author: v }))),
      editorFields.bookNote, editorFields.actions,
    );
  }

  const fill = (key, value) => {
    const field = editorFields[key];
    if (field !== document.activeElement && !unsaved.has(key)) field.value = value ?? '';
  };
  fill('word', w.word);
  fill('definition', w.definition);
  fill('title', w.title);
  fill('author', w.author);

  const twin = state.words.find((other) => other.id === w.duplicateOf);
  const siblings = state.words.filter((other) => other.volumeId === w.volumeId).length;
  const note = (text, warn) => h('p', { className: `note${warn ? ' warn' : ''}` }, text);

  editorFields.wordNote.replaceChildren(...[
    w.original !== w.word && note(`Saved on the Kobo as “${w.original}”`),
    twin && note(`Same card as “${twin.original}”, so it stays out of exports. Change the word above to keep both.`, true),
    w.exportedAt && note(`Exported ${date(w.exportedAt)}. Edits made now won’t reach cards already imported.`),
  ].filter(Boolean));

  const source = {
    pending: 'Looking up…',
    found: `From ${w.source}`,
    missing: 'Neither dictionary has this word. Write your own definition above.',
    offline: 'The online dictionary couldn’t be reached. Write your own, or look it up again.',
    edited: 'Your own definition',
  }[w.status];
  editorFields.source.replaceChildren(note(source, w.status === 'missing' || w.status === 'offline'));

  const others = w.choices.filter((choice) => choice.text !== w.definition);
  editorFields.senses.replaceChildren(...(others.length ? [
    h('p', { className: 'label' }, 'Other meanings. Choose one to use it.'),
    h('ul', { className: 'senses' }, others.map((s) => h('li', {}, h('button', {
      onclick: async () => {
        unsaved.delete('definition');
        editorFields.definition.value = s.text;
        await call('updateWord', w.id, { definition: s.text });
      },
    }, h('i', {}, s.pos), s.text)))),
  ] : []));

  editorFields.bookNote.replaceChildren(...[
    w.titleFromPath && note('This book isn’t on the Kobo, so its name was worked out from the file name.'),
    siblings > 1 && note(`Changing the book or author updates all ${siblings} words from it.`),
  ].filter(Boolean));

  editorFields.actions.replaceChildren(
    h('button', { onclick: () => call('setExcluded', [w.id], !w.excluded) }, w.excluded ? 'Include in exports' : 'Exclude from exports'),
    h('button', { onclick: () => call('setExported', [w.id], !w.exportedAt) }, w.exportedAt ? 'Mark as not exported' : 'Mark as exported'),
    h('button', {
      onclick: async () => {
        unsaved.delete('definition');
        document.activeElement?.blur();
        await call('lookUpAgain', [w.id]);
      },
    }, w.status === 'edited' && w.definition ? 'Replace with dictionary definition' : 'Look up again'),
  );
}

// ---------- export ----------

async function openExport(batch = null) {
  await flush();
  const dialog = $('export-dialog');
  const form = { scope: batch ? { batchId: batch.id } : 'new', includeUndefined: false, confirmed: false };
  let latest = 0;

  const draw = async () => {
    const turn = ++latest;
    const plan = await call('planExport', { scope: form.scope, includeUndefined: form.includeUndefined });
    if (!plan || turn !== latest) return;
    const total = plan.ids.length;
    const left = [
      plan.duplicates && `${count(plan.duplicates, 'duplicate')} left out`,
      plan.excluded && `${count(plan.excluded, 'excluded word')} left out`,
      state.words.some((w) => w.status === 'pending') && 'Some definitions are still being looked up',
    ].filter(Boolean);
    const scope = (value, label, hint) => h('label', { className: 'option' },
      h('input', { type: 'radio', name: 'scope', checked: form.scope === value, onchange: () => { form.scope = value; form.confirmed = false; draw(); } }),
      h('span', {}, label, h('small', {}, hint)));
    const ready = total > 0 && (!plan.repeats || form.confirmed);
    const options = () => ({ scope: form.scope, includeUndefined: form.includeUndefined });

    dialog.replaceChildren(...[
      h('h2', { id: 'export-title' }, batch ? `Export ${dateTime(batch.createdAt)} again` : 'Export flashcards'),
      batch && h('p', {}, 'Uses your current definitions, including edits made since.'),
      !batch && scope('new', 'New words only', 'Words you haven’t exported yet'),
      !batch && scope('all', 'Everything', 'Every word in your library, including ones already exported'),
      plan.undefinedCount > 0 && h('label', { className: 'option' },
        h('input', { type: 'checkbox', checked: form.includeUndefined, onchange: (e) => { form.includeUndefined = e.target.checked; draw(); } }),
        h('span', {}, `Include ${count(plan.undefinedCount)} without a definition`,
          h('small', {}, 'Otherwise they stay marked as new until you add one'))),
      left.length > 0 && h('ul', { className: 'facts' }, left.map((text) => h('li', {}, text))),
      plan.repeats > 0 && h('div', { className: 'warning' },
        h('p', {}, `${count(plan.repeats)} ${plan.repeats === 1 ? 'was' : 'were'} exported before. Noji adds a second card for each one that’s already in your deck.`),
        h('label', { className: 'option' },
          h('input', { type: 'checkbox', checked: form.confirmed, onchange: (e) => { form.confirmed = e.target.checked; draw(); } }),
          h('span', {}, 'Export them anyway'))),
      total === 0 && h('p', { className: 'facts' }, 'There’s nothing to export.'),
      h('div', { className: 'buttons' },
        h('button', { className: 'quiet first', onclick: () => dialog.close() }, 'Cancel'),
        h('button', { disabled: !ready, onclick: () => copy(options()) }, 'Copy as text'),
        h('button', { className: 'primary', disabled: !ready, onclick: () => save(options(), form.confirmed) },
          total ? `Save ${count(total, 'card')} as CSV…` : 'Save as CSV…')),
    ].filter(Boolean));
    if (!dialog.open) dialog.showModal();
  };

  const save = async (options, confirmed) => {
    const result = await call('saveCsv', options, confirmed);
    if (result === undefined) { dialog.close(); return; }
    if (!result) return;
    dialog.close();
    toast(`Saved ${count(result.count, 'card')}. Next, use Import Cards on your deck at noji.io.`,
      { label: 'Show file', run: () => call('showFile', result.filePath) });
  };
  const copy = async (options) => {
    const result = await call('copyText', options);
    dialog.close();
    if (!result) return;
    const fresh = state.words.some((w) => result.ids.includes(w.id) && !w.exportedAt);
    toast(`Copied ${count(result.count, 'card')}.`,
      fresh ? { label: 'Mark as exported', run: () => call('setExported', result.ids, true) } : null);
  };
  await draw();
}

function openHistory() {
  const dialog = $('history-dialog');
  dialog.replaceChildren(
    h('h2', { id: 'history-title' }, 'Export history'),
    h('p', { className: 'note' }, 'If a file was lost or didn’t import, export it again, or mark its words as not exported so they join your next export.'),
    ...state.batches.map((b) => h('div', { className: 'batch' },
      h('div', {}, dateTime(b.createdAt),
        h('small', {}, `${count(b.count)}${b.fileName ? `, ${b.fileName}` : ''}`),
        b.stillExported < b.count && h('small', {}, `${count(b.count - b.stillExported)} since marked as not exported`)),
      h('button', { onclick: () => { dialog.close(); openExport(b); } }, 'Export again…'),
      h('button', {
        disabled: !b.stillExported,
        onclick: async () => {
          if ((await call('markBatchNotExported', b.id)) === undefined) return;
          dialog.close();
          toast(`${count(b.count)} marked as not exported.`);
        },
      }, 'Mark as not exported'))),
    h('div', { className: 'buttons' }, h('button', { onclick: () => dialog.close() }, 'Close')),
  );
  dialog.showModal();
}

// ---------- start ----------

function render() {
  const known = new Set(state.words.map((w) => w.id));
  for (const id of picked) if (!known.has(id)) picked.delete(id);
  renderHeader();
  renderFilters();
  renderBulk();
  renderList();
  renderEditor();
}

$('search').addEventListener('input', renderList);
$('choose').addEventListener('click', () => call('chooseFile'));
$('history').addEventListener('click', openHistory);
$('export').addEventListener('click', () => openExport());
$('list').addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step || !event.target.dataset.id) return;
  event.preventDefault();
  const rows = [...document.querySelectorAll('.row-main')];
  const next = rows[rows.indexOf(event.target) + step];
  if (next) { select(Number(next.dataset.id)); document.querySelector(`.row-main[data-id="${next.dataset.id}"]`).focus(); }
});

api.onState((next) => { state = next; render(); });
call('getState').then((first) => { if (first) { state = first; render(); } });
