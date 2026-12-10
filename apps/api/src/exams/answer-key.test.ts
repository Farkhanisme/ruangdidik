import { describe, expect, it } from 'vitest';
import { applyAnswerKey, parseAnswerKey } from './answer-key.js';
import { parseQuestions } from './import-docx.js';
import { extractRtfText } from './rtf.js';

describe('extractRtfText', () => {
  it('mengambil teks badan dan melewati tabel font', () => {
    const rtf =
      '{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Times New Roman;}}\\f0 ' +
      '1. Berapa 1 + 1?\\par A. 2\\par B. 3\\par}';
    expect(extractRtfText(rtf)).toBe('1. Berapa 1 + 1?\nA. 2\nB. 3');
  });

  it('mendekode hex cp1252 dan unicode', () => {
    const rtf = "{\\rtf1\\ansi\\uc1 \\'93kutip\\'94 dan \\u8212?}";
    expect(extractRtfText(rtf)).toBe('“kutip” dan —');
  });
});

describe('parseAnswerKey', () => {
  it('membaca pasangan nomor-huruf berderet tanpa pemisah', () => {
    const key = parseAnswerKey('NOKUNCI 1C 11D 21A 31C 41A');
    expect(key.get(1)).toBe('C');
    expect(key.get(11)).toBe('D');
    expect(key.get(41)).toBe('A');
    expect(key.size).toBe(5);
  });

  it('membaca format bertitik dan mengabaikan teks lain', () => {
    const key = parseAnswerKey('Kunci Jawaban\n1. A\n2) b\n3 = C\nNomor 4 kosong');
    expect([...key.entries()]).toEqual([
      [1, 'A'],
      [2, 'B'],
      [3, 'C'],
    ]);
  });
});

describe('applyAnswerKey', () => {
  it('menandai opsi sesuai nomor soal dan melaporkan yang hilang', () => {
    const { questions } = parseQuestions(
      ['1. Satu?', 'A. x', 'B. y', '2. Dua?', 'A. p', 'B. q', '3. Tiga?', 'A. m', 'B. n'].join(
        '\n',
      ),
    );
    const result = applyAnswerKey(
      questions,
      new Map([
        [1, 'B'],
        [2, 'A'],
      ]),
    );
    expect(result).toEqual({ applied: 2, missing: [3] });
    expect(questions[0]?.options.find((option) => option.isCorrect)?.label).toBe('B');
    expect(questions[1]?.options.find((option) => option.isCorrect)?.label).toBe('A');
    expect(questions[2]?.options.some((option) => option.isCorrect)).toBe(false);
  });
});
