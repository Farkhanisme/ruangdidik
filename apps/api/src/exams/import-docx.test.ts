import { describe, expect, it } from 'vitest';
import { parseHtmlBlocks, parseQuestions } from './import-docx.js';

describe('parseQuestions', () => {
  it('memisahkan soal, opsi, dan kunci', () => {
    const { questions, warnings } = parseQuestions(
      [
        '1. Berapa 1 + 1?',
        'A. 2',
        'B. 3',
        'Kunci: A',
        '2) Ibukota Indonesia?',
        'a) Bandung',
        'b) Jakarta',
        'Jawaban = b',
      ].join('\n'),
    );

    expect(warnings).toEqual([]);
    expect(questions).toHaveLength(2);
    expect(questions[0]?.options.find((option) => option.isCorrect)?.label).toBe('A');
    expect(questions[0]?.direction).toBe('ltr');
    expect(questions[1]?.options.find((option) => option.isCorrect)?.label).toBe('B');
  });

  it('menandai arah RTL dan menjaga teks lanjutan', () => {
    const { questions } = parseQuestions(
      ['1. ما هو ٢ + ٢؟', 'A. ٣', 'B. ٤', 'Kunci: ب'].join('\n'),
    );
    // 'ب' bukan label Latin; kunci tidak cocok tetapi soal tetap dibuat.
    expect(questions).toHaveLength(1);
    expect(questions[0]?.direction).toBe('rtl');
    expect(questions[0]?.stem).toContain('<p>');
  });

  it('memberi peringatan untuk kunci ganda, kunci hilang, dan opsi kurang', () => {
    const doubleKey = parseQuestions(
      ['1. Soal', 'A. Satu', 'B. Dua', 'Kunci: A', 'Kunci: B'].join('\n'),
    );
    expect(doubleKey.questions[0]?.options.filter((option) => option.isCorrect)).toHaveLength(1);
    expect(doubleKey.warnings.join(' ')).toContain('Lebih dari satu kunci');

    const noKey = parseQuestions(['1. Soal', 'A. Satu', 'B. Dua'].join('\n'));
    expect(noKey.questions[0]?.warning).toContain('Kunci jawaban belum ditemukan');

    const short = parseQuestions(['1. Soal', 'A. Satu', 'Kunci: A'].join('\n'));
    expect(short.questions).toHaveLength(0);
    expect(short.warnings.join(' ')).toContain('kurang dari 2 opsi');
  });

  it('menggabungkan baris lanjutan ke stem atau opsi terakhir', () => {
    const { questions } = parseQuestions(
      [
        '1. Soal panjang',
        'yang berlanjut',
        'A. Opsi',
        'juga berlanjut',
        'B. Opsi dua',
        'Kunci: B',
      ].join('\n'),
    );
    expect(questions[0]?.stem).toContain('Soal panjang yang berlanjut');
    expect(questions[0]?.options[0]?.text).toBe('Opsi juga berlanjut');
  });
});

describe('parseHtmlBlocks (format Word daftar)', () => {
  it('mengenali soal dari tanda tanya/elipsis tanpa penomoran', () => {
    const html = [
      '<p>KEMENTERIAN AGAMA</p>',
      '<p>Pilihlah jawaban yang tepat!</p>',
      '<ol>',
      '<li>Fungsi printer adalah….</li>',
      '<li>Menampilkan dokumen</li>',
      '<li>Menggerakkan kursor</li>',
      '<li>Mencetak dokumen</li>',
      '<li>Alat pemindai barcode adalah…</li>',
      '<li>Scanner</li>',
      '<li>Monitor</li>',
      '<li>Keyboard</li>',
      '</ol>',
    ].join('');

    const { questions, warnings } = parseHtmlBlocks(html);
    expect(questions).toHaveLength(2);
    expect(questions[0]?.options.map((option) => option.label)).toEqual(['A', 'B', 'C']);
    expect(questions[0]?.options[2]?.text).toBe('Mencetak dokumen');
    expect(warnings.filter((warning) => warning.includes('kurang dari 2 opsi'))).toHaveLength(0);
  });

  it('menghormati label A-E dan kunci, serta mengabaikan header', () => {
    const html = [
      '<p>Judul dokumen</p>',
      '<ol><li>Apa ibukota Indonesia?</li><li>A. Bandung</li><li>B. Jakarta</li><li>Kunci: B</li></ol>',
    ].join('');

    const { questions } = parseHtmlBlocks(html);
    expect(questions).toHaveLength(1);
    expect(questions[0]?.options.find((option) => option.isCorrect)?.label).toBe('B');
  });
});
