import sanitizeHtml from 'sanitize-html';

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'ol',
  'ul',
  'li',
  'blockquote',
  'span',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];

export type Direction = 'ltr' | 'rtl';

/**
 * Rich text dari editor guru dibersihkan sebelum disimpan: hanya tag format
 * dasar, gambar wajib dari /media/ (bukan URL luar), tanpa style/script/event.
 * `direction` menandai blok teks Arab agar editor dan aplikasi siswa konsisten.
 */
export function sanitizeRichText(input: string, direction: Direction = 'ltr'): string {
  return sanitizeHtml(input, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      span: ['dir'],
      p: ['dir'],
      img: ['src', 'alt', 'width', 'height'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: [],
    allowProtocolRelative: false,
    transformTags: {
      p: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, dir: attribs.dir ?? direction },
      }),
      img: (tagName, attribs) => {
        const src = attribs.src ?? '';
        // Hanya media milik aplikasi; mencegah gambar dari domain luar / data URI.
        if (!src.startsWith('/media/')) return { tagName: 'span', attribs: {} };
        return { tagName, attribs };
      },
    },
  });
}
