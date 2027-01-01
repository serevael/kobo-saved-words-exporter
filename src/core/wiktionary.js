// Online fallback for words WordNet lacks. Sends the word and nothing else.
const ENDPOINT = 'https://en.wiktionary.org/api/rest_v1/page/definition/';
const HEADERS = { 'User-Agent': 'KoboWords/1.0 (desktop vocabulary tool)', Accept: 'application/json' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' };

export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<(style|script)\b[^]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, code) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
      const value = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// "plural of colonnade" says nothing on a card, so note where it points.
function pointsTo(html) {
  if (!/form-of-definition\b/.test(html)) return null;
  const link = html.match(/form-of-definition-link[^]*?<a\b[^>]*\btitle="([^"]+)"/);
  return link ? htmlToText(link[1]) : null;
}

export class LookupUnavailable extends Error {}

// Long highlights are prose from the book, not a word, so they stay private.
export const isSendable = (word) => word.length <= 60 && word.split(' ').length <= 4;

export class Wiktionary {
  #fetch;
  #sleep;
  constructor(fetchFn, sleep = (ms) => new Promise((done) => setTimeout(done, ms))) {
    this.#fetch = fetchFn;
    this.#sleep = sleep;
  }

  // Wiktionary allows short bursts, then answers 429 with how long to wait.
  async #request(url) {
    for (let attempt = 0; ; attempt++) {
      const response = await this.#fetch(url, {
        headers: HEADERS,
        credentials: 'omit',
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status !== 429 || attempt === 4) return response;
      const seconds = Number(response.headers.get('retry-after')) || 5;
      await this.#sleep(Math.min(seconds + 1, 60) * 1000);
    }
  }

  async #page(word) {
    try {
      const response = await this.#request(ENDPOINT + encodeURIComponent(word.replaceAll(' ', '_')));
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      throw new LookupUnavailable(error.message);
    }
  }

  async #senses(word, hops) {
    const page = await this.#page(word);
    if (!page) return [];
    const entries = page.en ?? Object.entries(page).find(([code]) => code !== 'other')?.[1] ?? page.other ?? [];
    const senses = [];
    const targets = new Set();
    for (const entry of entries) {
      for (const item of entry.definitions ?? []) {
        const target = pointsTo(item.definition ?? '');
        if (target) {
          if (target.toLowerCase() !== word.toLowerCase()) targets.add(target);
          continue;
        }
        const text = htmlToText(item.definition).replace(/[.;:]+$/, '');
        if (!text) continue;
        senses.push({
          pos: (entry.partOfSpeech ?? '').toLowerCase(),
          text: entry.language && entry.language !== 'English' ? `${entry.language}: ${text}` : text,
          from: null,
        });
      }
    }
    if (hops > 0) {
      for (const target of [...targets].slice(0, 2)) {
        const found = await this.#senses(target, hops - 1);
        senses.push(...found.map((s) => ({ ...s, from: s.from ?? target })));
      }
    }
    return senses;
  }

  async lookup(word) {
    const base = word.replace(/'s$/, '');
    for (const form of new Set([base.toLowerCase(), base])) {
      const senses = await this.#senses(form, 2);
      if (senses.length) {
        return { lowercase: form === form.toLowerCase(), senses: senses.slice(0, 8) };
      }
    }
    return null;
  }
}
