import { addRoots } from './roots.js';
import { isSendable } from './wiktionary.js';

// Fills in every pending word: WordNet first, which is instant and offline,
// then Wiktionary for the rest. One failure never stops the others.
export class DefinitionFinder {
  #library; #wordnet; #wiktionary; #onChange;
  #running = false;

  constructor({ library, wordnet, wiktionary, onChange }) {
    this.#library = library;
    this.#wordnet = wordnet;
    this.#wiktionary = wiktionary;
    this.#onChange = onChange ?? (() => {});
  }

  get running() {
    return this.#running;
  }

  // Safe to call at any time. Words WordNet knows are filled in at once, even
  // while an earlier run is still waiting on Wiktionary.
  async run() {
    this.#offline();
    this.#onChange();
    if (this.#running) return;
    this.#running = true;
    try {
      // One at a time, to stay within Wiktionary's limits. Every lookup settles
      // its word, and a word edited meanwhile simply comes round again.
      for (let item; ([item] = this.#library.pending()), item; ) {
        await this.#online(item);
        this.#onChange();
      }
    } finally {
      this.#running = false;
      this.#onChange();
    }
  }

  // Brings definitions saved by earlier versions up to date.
  refresh() {
    this.#library.refreshSenses((senses, word) => this.#withRoots(senses, word));
  }

  #withRoots(senses, word) {
    try {
      return addRoots(senses, word, this.#wordnet);
    } catch {
      return senses; // The plain definition is still worth having.
    }
  }

  #offline() {
    for (const { id, word } of this.#library.pending()) {
      try {
        const result = this.#wordnet.lookup(word);
        if (result) this.#library.saveLookup(id, word, {
          status: 'found', source: 'WordNet', ...result, senses: this.#withRoots(result.senses, word),
        });
      } catch {
        // Treat an unreadable WordNet like a miss and let Wiktionary try.
      }
    }
  }

  async #online({ id, word }) {
    if (!isSendable(word)) {
      this.#library.saveLookup(id, word, { status: 'missing' });
      return;
    }
    try {
      const result = await this.#wiktionary.lookup(word);
      this.#library.saveLookup(id, word, result
        ? { status: 'found', source: 'Wiktionary', ...result, senses: this.#withRoots(result.senses, word) }
        : { status: 'missing' });
    } catch {
      this.#library.saveLookup(id, word, { status: 'offline' });
    }
  }
}
