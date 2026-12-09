import { describe, expect, it } from 'vitest';
import { sanitizeRichText } from './sanitize.js';

describe('sanitizeRichText', () => {
  it('membuang script, event handler, dan tautan luar', () => {
    const html =
      '<p onclick="alert(1)">Halo <strong>dunia</strong></p>' +
      '<script>alert(1)</script>' +
      '<a href="https://jahat.example">klik</a>';

    const clean = sanitizeRichText(html);

    expect(clean).toContain('<strong>dunia</strong>');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('https://jahat.example');
    expect(clean).not.toContain('<a ');
  });

  it('mengizinkan gambar hanya dari /media dan menandai arah paragraf', () => {
    const html =
      '<p style="color:red">أهلا</p><img src="/media/a/b.png"><img src="https://luar/x.png">';

    const clean = sanitizeRichText(html, 'rtl');

    expect(clean).toContain('dir="rtl"');
    expect(clean).toContain('<img src="/media/a/b.png"');
    expect(clean).not.toContain('https://luar');
    expect(clean).not.toContain('style=');
  });
});
