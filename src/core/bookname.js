// Recovers a readable title and author from a Kobo VolumeId when the book is
// no longer on the device. Sideloaded books keep their file path, commonly in
// Calibre's layout: "Last, First/Title (series-4), The - First Last.kepub.epub".

const EXTENSIONS = /(\.kepub)?\.(epub|pdf|mobi|azw3?|cbz|cbr|txt|html?|rtf)$|\.kepub$/i;
const ARTICLES = /^(.*\S), (The|An?)$/i;
const SERIES = /\s*[([][^()[\]]*[-#\s]\d+(\.\d+)?[)\]]/g;

const tokens = (name) =>
  (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).sort().join(' ');

const flipName = (name) =>
  name
    .split(/\s*&\s*/)
    .map((part) => {
      const bits = part.split(/,\s*/);
      return bits.length === 2 ? `${bits[1]} ${bits[0]}` : part;
    })
    .join(' & ');

function decode(path) {
  try {
    return /%[0-9a-f]{2}/i.test(path) ? decodeURIComponent(path) : path;
  } catch {
    return path; // A literal % in the file name, not an encoding.
  }
}

export function bookFromVolumeId(volumeId) {
  const none = { title: null, author: null };
  if (!/^file:\/\//i.test(volumeId ?? '')) return none;

  const parts = decode(volumeId)
    .replace(/^file:\/\/\/?(mnt\/(onboard|sd)\/)?/i, '')
    .split('/')
    .filter(Boolean);
  if (!parts.length) return none;

  let title = parts.at(-1).replace(EXTENSIONS, '');
  const folder = parts.length > 1 ? parts.at(-2) : null;
  let author = null;

  // "Title - Author" is only split when the folder confirms the author, or when
  // there is no folder to ask. Otherwise "Dune - Part Two" would lose its end.
  const dash = title.lastIndexOf(' - ');
  if (dash > 0) {
    const tail = title.slice(dash + 3).trim();
    const confirmed = folder && tokens(folder) === tokens(tail);
    const looksLikeName = !folder && /^(\p{Lu}[\p{L}.'’-]*\s?){2,4}$/u.test(tail);
    if (confirmed || looksLikeName) {
      author = flipName(tail);
      title = title.slice(0, dash);
    }
  }
  if (!author && folder && /^[^,]+, [^,]+$/.test(folder)) author = flipName(folder);

  const withoutSeries = title.replace(SERIES, '').trim();
  title = (withoutSeries || title)
    .replace(/_ /g, ': ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const article = title.match(ARTICLES);
  if (article) title = `${article[2]} ${article[1]}`;

  return { title: title || null, author };
}
