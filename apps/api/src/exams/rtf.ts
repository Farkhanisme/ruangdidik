/**
 * Ekstrak teks dari RTF. Cukup untuk dokumen soal hasil ekspor Word/LibreOffice:
 * tabel font, gambar, dan metadata dilewati; teks badan dipertahankan.
 */
const DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'header',
  'footer',
  'object',
  'themedata',
  'datastore',
  'filedata',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'generator',
  'xmlnstbl',
  'latentstyles',
  'pgdsctbl',
  'revtbl',
]);

const WIN1252 = new TextDecoder('windows-1252');

export function extractRtfText(rtf: string): string {
  const chunks: string[] = [];
  const stack: boolean[] = [];
  let skip = false;
  let ucSkip = 0;
  let unicodePending = 0;

  const push = (text: string) => {
    if (!skip) chunks.push(text);
  };

  const token =
    /\\([A-Za-z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^A-Za-z])|\r\n|\r|\n|([{}])|([^\\{}\r\n]+)/g;

  for (const match of rtf.matchAll(token)) {
    const [raw, word, argument, hex, symbol, brace, text] = match;

    if (brace === '{') {
      stack.push(skip);
      continue;
    }
    if (brace === '}') {
      skip = stack.pop() ?? false;
      continue;
    }
    if (text !== undefined) {
      if (unicodePending > 0) {
        const drop = Math.min(unicodePending, text.length);
        unicodePending -= drop;
        push(text.slice(drop));
      } else {
        push(text);
      }
      continue;
    }
    if (raw === '\n' || raw === '\r\n' || raw === '\r') continue;

    if (hex !== undefined) {
      if (unicodePending > 0) unicodePending -= 1;
      else push(WIN1252.decode(Uint8Array.of(Number.parseInt(hex, 16))));
      continue;
    }

    if (symbol !== undefined) {
      if (symbol === '*') skip = true;
      else if (symbol === '\\' || symbol === '{' || symbol === '}') push(symbol);
      else if (symbol === '~') push(' ');
      continue;
    }

    if (word === undefined) continue;

    if (DESTINATIONS.has(word)) {
      skip = true;
      continue;
    }
    if (word === 'uc') {
      ucSkip = Number(argument ?? 1);
      continue;
    }
    if (word === 'u') {
      const code = Number(argument ?? 0);
      push(String.fromCodePoint(code < 0 ? code + 65_536 : code));
      unicodePending = ucSkip;
      continue;
    }
    if (skip) continue;
    if (word === 'par' || word === 'line') chunks.push('\n');
    else if (word === 'tab') chunks.push(' ');
  }

  return chunks
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
