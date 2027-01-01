// Some definitions only point at another word: "of or relating to a sepulchre".
// This finds that word so its own meaning can be shown alongside.

const LINK = '(?:of|in|like|(?:relating|pertaining|belonging|related) to|(?:characteristic|suggestive|typical) of|resembling|befitting)';
const POINTER = new RegExp(`^(?:\\([^)]*\\) )?${LINK}(?:(?:,? (?:or|and) |, )${LINK})* (?:an? |the )?(.+)$`, 'i');
const QUALITY = /^the (?:quality|state|property|condition|trait) of being (.+)$/i;
const MANNER = /^in an? (.+) (?:manner|way|fashion)$/i;

// The same word in another form: "laconic" for "laconically".
function isRelated(candidate, word) {
  let shared = 0;
  while (shared < candidate.length && candidate[shared] === word[shared]) shared++;
  return shared >= 4 && shared >= candidate.length - 2;
}

// Returns { root, pos } candidates, best first. `word` is the word being defined.
export function rootCandidates(text, word) {
  // Several clauses, or a long one, already explain themselves.
  if (text.includes(';') || text.split(' ').length > 12) return [];
  const manner = text.match(MANNER);
  const match = manner ?? text.match(QUALITY) ?? text.match(POINTER);
  if (!match) return [];
  const pos = match[0] === text && (manner || QUALITY.test(text)) ? 'adjective' : 'noun';
  const self = word.toLowerCase();
  const rest = match[1].toLowerCase();
  const found = (rest.match(/[\p{L}'-]+/gu) ?? []).filter((t) => isRelated(t, self));
  if (rest.split(' ').length <= 2) found.push(rest);
  return [...new Set(found)].filter((root) => root !== self).map((root) => ({ root, pos }));
}

// A root only needs a brief gloss: no subject label, and just the first clause.
const brief = (text) => text.replace(/^\([^)]*\) /, '').split(';')[0].trim();

// Adds `root: { word, text }` to senses that need one. Everyday roots are
// skipped, since nobody needs "fox" explained to understand "vulpine".
export function addRoots(senses, word, wordnet) {
  return senses.map(({ root: _old, ...sense }) => {
    const self = sense.from ?? word;
    for (const { root, pos } of rootCandidates(sense.text, self)) {
      const text = brief(wordnet.explain(root, pos) ?? '');
      if (!text || POINTER.test(text)) continue; // Another pointer explains nothing.
      const circular = text.toLowerCase().split(/[^\p{L}'-]+/u).includes(self.toLowerCase());
      if (!circular) return { ...sense, root: { word: root, text } };
    }
    return sense;
  });
}
