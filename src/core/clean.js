// Turns a word exactly as the Kobo saved it into one fit to show and look up.
// The original text is kept separately as the key for re-imports.
export function cleanWord(raw) {
  const text = String(raw ?? '')
    .normalize('NFC')
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  const stripped = text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
  return stripped || text;
}

// Two words with the same key would become two identical-looking cards.
export const frontKey = (word) => cleanWord(word).toLowerCase();
