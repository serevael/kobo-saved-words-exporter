const field = (text) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

// Matches the file Noji accepted: no header, no byte-order mark, CRLF rows.
export const toCsv = (cards) =>
  cards.map((c) => `${field(c.front)},${field(c.back)}\r\n`).join('');

const flat = (text) => text.replace(/\s+/g, ' ').trim();

export const toTabbed = (cards) =>
  cards.map((c) => `${flat(c.front)}\t${flat(c.back)}`).join('\n');

export function cardBack(definition, title) {
  const text = (definition ?? '').replace(/\r\n?/g, '\n').trim();
  const book = title ? `(${title})` : '';
  return [text, book].filter(Boolean).join(' ');
}
