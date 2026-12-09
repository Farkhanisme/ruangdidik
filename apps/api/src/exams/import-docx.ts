import mammoth from 'mammoth';
import WordExtractor from 'word-extractor';

export type DocumentKind = 'docx' | 'doc';

export interface ParsedOption {
  label: string;
  text: string;
  isCorrect: boolean;
}

export interface ParsedQuestion {
  stem: string;
  direction: 'ltr' | 'rtl';
  options: ParsedOption[];
  warning?: string;
}

export interface ParseResult {
  questions: ParsedQuestion[];
  warnings: string[];
}

const QUESTION_RE = /^\s*(\d{1,3})[.)]\s+(.+)$/;
const OPTION_RE = /^\s*([A-Ea-e])[.)]\s+(.+)$/;
const KEY_RE = /^\s*(?:kunci|jawaban)(?:\s+jawaban)?\s*[:=]?\s*([A-Ea-e])\b/i;
const ARABIC_RE = /[\u0600-\u06FF]/;

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** .docx lewat mammoth (OOXML), .doc lewat word-extractor (format biner lama). */
export async function extractDocumentText(buffer: Buffer, kind: DocumentKind): Promise<string> {
  if (kind === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }
  const extractor = new WordExtractor();
  const document = await extractor.extract(buffer);
  return document.getBody();
}

interface WorkingOption {
  label: string;
  text: string[];
  isCorrect: boolean;
}

interface WorkingQuestion {
  stem: string[];
  options: WorkingOption[];
}

/**
 * Heuristik dokumen soal: nomor `1.` / `1)` memulai soal, `A.`/`A)` memulai
 * opsi, baris `Kunci: A` menandai jawaban. Teks lain dianggap lanjutan dari
 * stem/opsi terakhir. Bukan parser sempurna — hasilnya draft untuk ditinjau guru.
 */
export function parseQuestions(text: string): ParseResult {
  const warnings: string[] = [];
  const questions: ParsedQuestion[] = [];
  let current: WorkingQuestion | null = null;

  const finish = () => {
    if (!current) return;
    const stem = current.stem.join(' ').trim();
    if (!stem) {
      warnings.push('Soal tanpa teks dilewati');
      current = null;
      return;
    }

    const seen = new Set<string>();
    const options: ParsedOption[] = [];
    for (const option of current.options) {
      const label = option.label.toUpperCase();
      if (seen.has(label)) {
        warnings.push(`Opsi ${label} duplikat pada soal "${stem.slice(0, 40)}" dilewati`);
        continue;
      }
      seen.add(label);
      options.push({
        label,
        text: escapeHtml(option.text.join(' ').trim()),
        isCorrect: option.isCorrect,
      });
    }
    if (options.length < 2) {
      warnings.push(`Soal "${stem.slice(0, 40)}" punya kurang dari 2 opsi dan dilewati`);
      current = null;
      return;
    }

    const correct = options.filter((option) => option.isCorrect);
    let warning: string | undefined;
    if (correct.length === 0) {
      warning = 'Kunci jawaban belum ditemukan; isi saat meninjau draft';
      warnings.push(`Soal "${stem.slice(0, 40)}": ${warning}`);
    } else if (correct.length > 1) {
      for (const extra of correct.slice(1)) extra.isCorrect = false;
      warning = 'Lebih dari satu kunci terdeteksi; hanya yang pertama dipakai';
      warnings.push(`Soal "${stem.slice(0, 40)}": ${warning}`);
    }

    questions.push({
      stem: `<p>${escapeHtml(stem)}</p>`,
      direction: ARABIC_RE.test(stem) ? 'rtl' : 'ltr',
      options,
      ...(warning ? { warning } : {}),
    });
    current = null;
  };

  for (const rawLine of text.replaceAll('\r\n', '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const key = KEY_RE.exec(line);
    if (key && current) {
      const label = key[1]!.toUpperCase();
      const target = current.options.find((option) => option.label.toUpperCase() === label);
      if (!target) warnings.push(`Kunci ${label} tidak punya opsi yang cocok`);
      else target.isCorrect = true;
      continue;
    }

    const question = QUESTION_RE.exec(line);
    if (question) {
      finish();
      current = { stem: [question[2]!], options: [] };
      continue;
    }

    const option = OPTION_RE.exec(line);
    if (option) {
      if (!current) {
        warnings.push(`Opsi tanpa soal dilewati: "${line.slice(0, 40)}"`);
        continue;
      }
      current.options.push({ label: option[1]!, text: [option[2]!], isCorrect: false });
      continue;
    }

    if (current) {
      const lastOption = current.options.at(-1);
      if (lastOption) lastOption.text.push(line);
      else current.stem.push(line);
    } else {
      warnings.push(`Teks sebelum soal pertama dilewati: "${line.slice(0, 40)}"`);
    }
  }
  finish();

  return { questions, warnings };
}
