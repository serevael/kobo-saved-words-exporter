const capitalise = (text) => text.replace(/^\p{Ll}/u, (c) => c.toUpperCase());

const plainText = (sense) =>
  (sense.from ? `From ${sense.from}: ${sense.text}` : capitalise(sense.text));

// The text that goes on the card for one dictionary sense.
export function senseText(sense) {
  if (!sense.root) return plainText(sense);
  const { word, text } = sense.root;
  const named = sense.text.toLowerCase().endsWith(word);
  return `${plainText(sense)} (${named ? '' : `${word}: `}${text})`;
}

// Every version the user can choose from, with and without the root's meaning.
export const senseChoices = (senses) => senses.flatMap((sense) =>
  [...new Set([senseText(sense), plainText(sense)])].map((text) => ({ pos: sense.pos, text })));
