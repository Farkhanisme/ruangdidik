import type { ParsedQuestion } from './import-docx.js';

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ARABIC_LABELS: Record<string, string> = {
  أ: 'A',
  إ: 'A',
  آ: 'A',
  ا: 'A',
  ب: 'B',
  ج: 'C',
  د: 'D',
  ه: 'E',
};

const normalizeKeyText = (text: string) =>
  text
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[أإآابجده]/g, (letter) => ARABIC_LABELS[letter] ?? letter)
    .replaceAll('\u200e', '')
    .replaceAll('\u200f', '')
    .replaceAll('\u200c', '')
    .replaceAll('\t', ' ')
    .toUpperCase();

/**
 * Kunci dari dokumen terpisah. Dua format lazim:
 * pasangan nomor→huruf ("1 D 11 B", "31C41A") atau deretan huruf berurutan
 * ("B C A B A ..."). Deretan huruf dipakai bila jauh lebih banyak dari pasangan
 * (judul seperti "Kelas 7 B" bisa menghasilkan pasangan palsu).
 */
export function parseAnswerKey(raw: string): Map<number, string> {
  const text = normalizeKeyText(raw);
  const pairs = new Map<number, string>();
  for (const match of text.matchAll(/(\d{1,3})\s*[.):\-–=]?\s*([A-E])(?![A-Za-z])/g)) {
    const number = Number(match[1]);
    if (number < 1 || number > 200) continue;
    if (!pairs.has(number)) pairs.set(number, match[2]!);
  }

  const letters = [...text.matchAll(/(?:^|[\s(])([A-E])(?=$|[\s).,])/g)].map((match) => match[1]!);
  if (letters.length >= 15 && pairs.size < letters.length / 2) {
    return new Map(letters.map((letter, index) => [index + 1, letter]));
  }
  return pairs;
}

/** Terapkan kunci per nomor urut soal; soal tanpa kunci dibiarkan untuk ditinjau. */
export function applyAnswerKey(
  questions: ParsedQuestion[],
  key: Map<number, string>,
): { applied: number; missing: number[] } {
  let applied = 0;
  const missing: number[] = [];
  questions.forEach((question, index) => {
    const number = index + 1;
    const label = key.get(number);
    if (!label) {
      missing.push(number);
      return;
    }
    let found = false;
    for (const option of question.options) {
      option.isCorrect = option.label === label;
      if (option.isCorrect) found = true;
    }
    if (found) {
      delete question.warning;
      applied += 1;
    } else missing.push(number);
  });
  return { applied, missing };
}
