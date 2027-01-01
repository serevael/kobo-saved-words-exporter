// A small reader for the WordNet database files: binary search over the sorted
// index files, then a direct read of each sense by byte offset.
import fs from 'node:fs';
import path from 'node:path';

const POS = [
  { key: 'n', name: 'noun', file: 'noun', types: ['1'] },
  { key: 'v', name: 'verb', file: 'verb', types: ['2'] },
  { key: 'a', name: 'adjective', file: 'adj', types: ['3', '5'] },
  { key: 'r', name: 'adverb', file: 'adv', types: ['4'] },
];

// WordNet's own detachment rules for regular inflections.
const ENDINGS = {
  n: [['s', ''], ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['ches', 'ch'], ['shes', 'sh'], ['men', 'man'], ['ies', 'y']],
  v: [['s', ''], ['ies', 'y'], ['es', 'e'], ['es', ''], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', '']],
  a: [['er', ''], ['est', ''], ['er', 'e'], ['est', 'e']],
  r: [],
};

export class WordNet {
  #dir;
  #files = new Map();

  constructor(dir) {
    this.#dir = dir;
  }

  #load(name) {
    if (!this.#files.has(name)) {
      this.#files.set(name, fs.readFileSync(path.join(this.#dir, name), 'latin1'));
    }
    return this.#files.get(name);
  }

  // Every line starting with `prefix`, in a file sorted by byte value.
  #linesStarting(name, prefix) {
    const text = this.#load(name);
    let low = 0;
    let high = text.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const start = text.lastIndexOf('\n', middle - 1) + 1;
      if (text.slice(start, start + prefix.length) < prefix) {
        low = text.indexOf('\n', middle) + 1 || text.length;
      } else {
        high = start;
      }
    }
    const lines = [];
    while (low < text.length && text.startsWith(prefix, low)) {
      const end = text.indexOf('\n', low);
      lines.push(text.slice(low, end < 0 ? text.length : end));
      low = end < 0 ? text.length : end + 1;
    }
    return lines;
  }

  #usage(lemma) {
    const counts = new Map();
    for (const line of this.#linesStarting('index.sense', `${lemma}%`)) {
      const [key, , sense, count] = line.trim().split(' ');
      const type = key.slice(lemma.length + 1)[0];
      counts.set(`${type}:${sense}`, Number(count));
    }
    return counts;
  }

  #senses(lemma, only) {
    const usage = this.#usage(lemma);
    const senses = [];
    for (const pos of POS) {
      if (only && pos.key !== only) continue;
      const [line] = this.#linesStarting(`index.${pos.file}`, `${lemma} `);
      if (!line) continue;
      const fields = line.trim().split(/\s+/);
      const count = Number(fields[2]);
      fields.slice(-count).forEach((offset, index) => {
        const data = this.#load(`data.${pos.file}`);
        const start = Number(offset);
        const record = data.slice(start, data.indexOf('\n', start));
        const bar = record.indexOf('|');
        const head = record.slice(0, bar).split(' ');
        const words = Array.from({ length: parseInt(head[3], 16) }, (_, i) =>
          head[4 + i * 2].replace(/\([a-z]+\)$/, ''));
        senses.push({
          pos: pos.name,
          text: tidyGloss(Buffer.from(record.slice(bar + 1), 'latin1').toString('utf8')),
          written: (words.find((w) => w.toLowerCase() === lemma) ?? lemma).replaceAll('_', ' '),
          used: Math.max(0, ...pos.types.map((t) => usage.get(`${t}:${index + 1}`) ?? 0)),
        });
      });
    }
    // Most used first; the sort is stable, so ties keep WordNet's own order.
    return senses.sort((a, b) => b.used - a.used).filter((s) => s.text);
  }

  // Returns { headword, written, senses } or null. `written` carries the
  // dictionary's own capitals, so "Raucous" becomes "raucous" but "Paris" stays.
  lookup(word) {
    const base = word.toLowerCase().replace(/'s$/, '');
    if (!base) return null;
    const forms = new Set([
      base.replaceAll(' ', '_'),
      base.replaceAll(' ', '-'),
      base.replaceAll('-', '_'),
    ]);
    for (const form of forms) {
      const senses = this.#senses(form);
      if (senses.length) return this.#result(senses, false);
    }
    for (const form of forms) {
      const senses = [];
      for (const pos of POS) {
        for (const lemma of this.#stems(form, pos.key)) {
          const found = this.#senses(lemma, pos.key);
          if (found.length) {
            senses.push(...found);
            break;
          }
        }
      }
      senses.sort((a, b) => b.used - a.used);
      if (senses.length) return this.#result(senses, true);
    }
    return null;
  }

  // The meaning of a root word, or null if it is unknown or an everyday word.
  // Common words have many senses and many uses in WordNet's sample texts:
  // "fox" scores 14 and "church" 134, but "sepulchre" and "laconic" score 1.
  explain(root, pos) {
    const form = root.toLowerCase().replaceAll(' ', '_');
    let senses = this.#senses(form);
    for (const { key } of senses.length ? [] : POS) {
      const stem = this.#stems(form, key).find((s) => this.#senses(s, key).length);
      if (stem) senses = this.#senses(stem);
      if (senses.length) break;
    }
    if (!senses.length) return null;
    const score = senses.length + senses.reduce((sum, s) => sum + s.used, 0);
    if (score >= 7) return null;
    return (senses.find((s) => s.pos === pos) ?? senses[0]).text;
  }

  #result(senses, inflected) {
    return {
      inflected,
      lowercase: senses.some((s) => s.written === s.written.toLowerCase()),
      senses: senses.slice(0, 8).map((s) => ({
        pos: s.pos,
        text: s.text,
        from: inflected ? s.written : null,
      })),
    };
  }

  #stems(form, pos) {
    const stems = [...(IRREGULAR[pos]?.[form] ?? [])];
    for (const [ending, replacement] of ENDINGS[pos]) {
      if (form.length > ending.length + 1 && form.endsWith(ending)) {
        const stem = form.slice(0, -ending.length) + replacement;
        stems.push(stem);
        // Doubled consonants: "jutted" -> "jutt" -> "jut".
        if (/^(ed|ing|er|est)$/.test(ending) && !replacement && /([b-df-hj-np-tv-z])\1$/.test(stem)) {
          stems.push(stem.slice(0, -1));
        }
      }
    }
    return stems;
  }
}

// The npm WordNet package leaves out the exception lists, so the irregular
// forms most likely in fiction are here. Anything else goes to Wiktionary.
const IRREGULAR = {
  n: {
    lacunae: ['lacuna'], children: ['child'], feet: ['foot'], teeth: ['tooth'], geese: ['goose'],
    mice: ['mouse'], lice: ['louse'], oxen: ['ox'], phenomena: ['phenomenon'], criteria: ['criterion'],
    wolves: ['wolf'], knives: ['knife'], lives: ['life'], leaves: ['leaf'], halves: ['half'],
    calves: ['calf'], elves: ['elf'], shelves: ['shelf'], thieves: ['thief'], wharves: ['wharf'],
  },
  v: {
    strode: ['stride'], stridden: ['stride'], slunk: ['slink'], flung: ['fling'], clung: ['cling'],
    wrung: ['wring'], strove: ['strive'], striven: ['strive'], smote: ['smite'], smitten: ['smite'],
    wrought: ['work'], forsook: ['forsake'], forsaken: ['forsake'], shrank: ['shrink'], trod: ['tread'],
    trodden: ['tread'], wove: ['weave'], hewn: ['hew'], rent: ['rend'], cleft: ['cleave'], clove: ['cleave'],
    bade: ['bid'], begat: ['beget'], besought: ['beseech'], swathed: ['swathe'], lain: ['lie'],
  },
};

// Glosses end in quoted examples; a card only needs the meaning.
function tidyGloss(gloss) {
  return gloss.replace(/;?\s*"[^]*$/, '').replace(/\s+/g, ' ').replace(/[;:\s]+$/, '').trim();
}
