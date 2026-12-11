import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import WordExtractor from 'word-extractor';
import { extractRtfText } from './rtf.js';

export type DocumentKind = 'docx' | 'doc' | 'rtf' | 'pdf';

export interface ParsedOption {
  label: string;
  text: string;
  isCorrect: boolean;
}

export interface ParsedQuestion {
  stem: string;
  direction: 'ltr' | 'rtl';
  options: ParsedOption[];
  /** Teks/stimulus bersama untuk beberapa soal (dibuat sebagai question group). */
  stimulus?: { text: string; direction: 'ltr' | 'rtl' };
  warning?: string;
}

export interface ParseResult {
  questions: ParsedQuestion[];
  warnings: string[];
}

export interface ExtractedImage {
  key: string;
  mime: string;
  buffer: Buffer;
}

export interface DocumentContent {
  text: string;
  html: string;
  images?: ExtractedImage[];
}

const QUESTION_RE = /^\s*(\d{1,3})\s*[.)]\s+(.+)$/;
const OPTION_RE = /^\s*([A-Ea-e]|[أإآابجده])\s*[.)]\s+(.+)$/;

/** Label opsi Arab disamakan ke A–E agar kunci dan paket ujian konsisten. */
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

const normalizeLabel = (label: string) => ARABIC_LABELS[label] ?? label.toUpperCase();

/** PDF/RTL menyisipkan tanda arah dan tab; keduanya mengganggu regex. */
const normalizeText = (text: string) =>
  text
    .replaceAll('\u200e', '')
    .replaceAll('\u200f', '')
    .replaceAll('\u200c', '')
    .replaceAll('\u00a0', ' ')
    .replaceAll('\t', ' ')
    .replace(/--\s*\d+\s+of\s+\d+\s*--/gi, ' ');
const KEY_RE = /^\s*(?:kunci|jawaban)(?:\s+jawaban)?\s*[:=]?\s*([A-Ea-e])\b/i;
const ARABIC_RE = /[\u0600-\u06FF]/;
const MAX_OPTIONS = 5;

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const decodeHtml = (text: string) =>
  text
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");

/** Pertahankan gambar sebagai token `{{media-N}}` agar bisa ditautkan setelah disimpan. */
const stripTagsKeepImages = (html: string) =>
  decodeHtml(
    html
      .replace(/<img\b[^>]*src="[^"]*__import_media__\/([^"]+)"[^>]*>/gi, ' {{$1}} ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );

const IMAGE_ONLY_RE = /^(?:\s*\{\{media-\d+\}\}\s*)+$/;

/** Pisahkan token gambar dari teks; aplikasi memakai kolom media terpisah. */
export function splitMediaTokens(html: string): { text: string; keys: string[] } {
  const keys = [...html.matchAll(/\{\{(media-\d+)\}\}/g)].map((match) => match[1]!);
  const text = html
    .replace(/\{\{media-\d+\}\}/g, ' ')
    .replace(/<p>\s*<\/p>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text, keys };
}

/** Ganti token gambar dengan tag img setelah berkas tersimpan. */
export function replaceImageTokens(html: string, urls: Map<string, string>): string {
  return html.replace(/\{\{(media-\d+)\}\}/g, (_match, key: string) => {
    const url = urls.get(key);
    return url ? `<img src="${url}" alt="">` : '';
  });
}

/** Soal biasanya diakhiri `?` atau elipsis; titik dua terlalu sering muncul di kop. */
const endsQuestion = (text: string) =>
  /[?]\s*$/.test(text) || /…\.?\s*$/.test(text) || /\.{3,}\s*$/.test(text);

/** Baris kop/instruksi yang bukan soal. */
// "Perhatikan/Bacalah" sering menjadi pembuka soal, jadi tidak dianggap kop.
const META_RE =
  /^(kementerian|kantor|fkk|forum|kelompok|asesmen|penilaian|ulangan|tahun pelajaran|mata pelajaran|hari|tanggal|kelas|waktu|nama|no\.?|petunjuk|pilihlah|jawablah|gunakanlah|gunakan|choose|read the following|read the text|study the)\b/i;

/** .docx lewat mammoth (teks + HTML), .doc lewat word-extractor, RTF/PDF teks saja. */
export async function extractDocument(
  buffer: Buffer,
  kind: DocumentKind,
): Promise<DocumentContent> {
  if (kind === 'docx') {
    const images: ExtractedImage[] = [];
    const [raw, html] = await Promise.all([
      mammoth.extractRawText({ buffer }),
      mammoth.convertToHtml(
        { buffer },
        {
          ignoreEmptyParagraphs: true,
          convertImage: mammoth.images.imgElement(async (image) => {
            const key = `media-${images.length}`;
            images.push({ key, mime: image.contentType, buffer: await image.readAsBuffer() });
            return { src: `__import_media__/${key}` };
          }),
        },
      ),
    ]);
    return { text: raw.value, html: html.value, images };
  }
  if (kind === 'rtf') {
    return { text: extractRtfText(buffer.toString('latin1')), html: '' };
  }
  if (kind === 'pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return { text: result.text, html: '' };
    } finally {
      await parser.destroy();
    }
  }
  const extractor = new WordExtractor();
  const document = await extractor.extract(buffer);
  return { text: document.getBody(), html: '' };
}

interface WorkingOption {
  label: string;
  text: string[];
  isCorrect: boolean;
}

interface WorkingQuestion {
  stem: string[];
  options: WorkingOption[];
  stimulus?: { text: string; direction: 'ltr' | 'rtl' };
}

function finishQuestion(
  current: WorkingQuestion,
  questions: ParsedQuestion[],
  warnings: string[],
): void {
  const stem = current.stem.join(' ').trim();
  if (!stem) return;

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
    ...(current.stimulus ? { stimulus: current.stimulus } : {}),
    ...(warning ? { warning } : {}),
  });
}

function applyKey(current: WorkingQuestion, line: string): boolean {
  const key = KEY_RE.exec(line);
  if (!key) return false;
  const label = key[1]!.toUpperCase();
  const target = current.options.find((option) => option.label.toUpperCase() === label);
  if (target) target.isCorrect = true;
  return true;
}

/**
 * Parser HTML dari Word. Dokumen nyata (contoh ASAS) menaruh soal dan opsi
 * sebagai satu daftar bernomor tanpa label A/B, jadi soal dikenali dari akhir
 * kalimat tanya/elipsis, bukan dari penomoran.
 */
export function parseHtmlBlocks(html: string): ParseResult {
  const warnings: string[] = [];
  const questions: ParsedQuestion[] = [];
  let current: WorkingQuestion | null = null;
  let activeStimulus: { text: string; direction: 'ltr' | 'rtl' } | null = null;
  let stimulusBuffer: string[] = [];

  const flushStimulusBuffer = () => {
    const joined = stimulusBuffer.join(' ').trim();
    stimulusBuffer = [];
    if (!joined) return;
    if (joined.length >= 40) {
      activeStimulus = {
        text: `<p>${escapeHtml(joined)}</p>`,
        direction: ARABIC_RE.test(joined) ? 'rtl' : 'ltr',
      };
    } else if (current && current.options.length > 0) {
      // Paragraf pendek setelah opsi biasanya lanjutan opsi terakhir.
      current.options.at(-1)!.text.push(joined);
    }
  };

  const blocks: { tag: string; text: string }[] = [];
  const regex = /<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of html.matchAll(regex)) {
    const text = normalizeText(stripTagsKeepImages(match[2]!));
    if (text) blocks.push({ tag: match[1]!.toLowerCase(), text });
  }

  for (const block of blocks) {
    const text = block.text;

    // Paragraf berisi gambar saja: tempel ke opsi terakhir, atau ke stem bila
    // opsi belum ada. Menghindari gambar menjadi opsi baru yang salah.
    if (IMAGE_ONLY_RE.test(text)) {
      if (!current) continue;
      if (current.options.length > 0) current.options.at(-1)!.text.push(text);
      else current.stem.push(text);
      continue;
    }

    const numbered = QUESTION_RE.exec(text);
    const labelled = OPTION_RE.exec(text);
    const isKey = /^(kunci|jawaban)\b/i.test(text);

    // Kumpulkan paragraf tanpa label sebagai kandidat stimulus. Buffer baru
    // dipakai saat soal berikutnya muncul; paragraf pendek menjadi lanjutan
    // opsi terakhir. Syarat opsi >= 4 mencegah opsi D/E panjang salah dianggap
    // stimulus.
    if (
      !numbered &&
      !labelled &&
      !isKey &&
      !endsQuestion(text) &&
      !META_RE.test(text) &&
      text.length >= 15 &&
      (!current || current.options.length >= 4)
    ) {
      stimulusBuffer.push(text);
      continue;
    }

    if (current && applyKey(current, text)) continue;

    if (numbered) {
      // Daftar "1. Petunjuk" di kop juga bernomor; abaikan berdasarkan kata kunci.
      if (META_RE.test(numbered[2]!)) continue;
      flushStimulusBuffer();
      if (current) finishQuestion(current, questions, warnings);
      current = {
        stem: [numbered[2]!],
        options: [],
        ...(activeStimulus ? { stimulus: activeStimulus } : {}),
      };
      continue;
    }

    if (!current) {
      if (!META_RE.test(text) && text.length > 15 && endsQuestion(text)) {
        flushStimulusBuffer();
        current = {
          stem: [text],
          options: [],
          ...(activeStimulus ? { stimulus: activeStimulus } : {}),
        };
      }
      continue;
    }

    if (labelled) {
      if (current.options.length >= MAX_OPTIONS) {
        warnings.push(
          `Opsi lebih dari ${MAX_OPTIONS} pada soal "${current.stem.join(' ').slice(0, 40)}"; sisanya dilewati`,
        );
        continue;
      }
      current.options.push({
        label: normalizeLabel(labelled[1]!),
        text: [labelled[2]!],
        isCorrect: false,
      });
      continue;
    }

    if (endsQuestion(text)) {
      if (current.options.length >= 2) {
        flushStimulusBuffer();
        finishQuestion(current, questions, warnings);
        current = {
          stem: [text],
          options: [],
          ...(activeStimulus ? { stimulus: activeStimulus } : {}),
        };
      } else {
        current.stem.push(text);
      }
      continue;
    }

    if (current.options.length >= MAX_OPTIONS) {
      warnings.push(
        `Opsi lebih dari ${MAX_OPTIONS} pada soal "${current.stem.join(' ').slice(0, 40)}"; sisanya dilewati`,
      );
      continue;
    }

    const label = String.fromCharCode(65 + current.options.length);
    current.options.push({ label, text: [text], isCorrect: false });
  }

  flushStimulusBuffer();
  if (current) finishQuestion(current, questions, warnings);
  return { questions, warnings };
}

/** Parser teks untuk format bernomor eksplisit (`1.`, `A.`, `Kunci: A`). */
export function parseQuestions(text: string): ParseResult {
  const warnings: string[] = [];
  const questions: ParsedQuestion[] = [];
  let current: WorkingQuestion | null = null;

  for (const rawLine of normalizeText(text).replaceAll('\r\n', '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    if (current && applyKey(current, line)) continue;

    const question = QUESTION_RE.exec(line);
    if (question) {
      if (META_RE.test(question[2]!)) continue;
      if (current) finishQuestion(current, questions, warnings);
      current = { stem: [question[2]!], options: [] };
      continue;
    }

    const option = OPTION_RE.exec(line);
    if (option) {
      if (!current) {
        warnings.push(`Opsi tanpa soal dilewati: "${line.slice(0, 40)}"`);
        continue;
      }
      current.options.push({
        label: normalizeLabel(option[1]!),
        text: [option[2]!],
        isCorrect: false,
      });
      continue;
    }

    if (current) {
      if (current.options.length > 0) current.options.at(-1)!.text.push(line);
      else current.stem.push(line);
    } else {
      warnings.push(`Teks sebelum soal pertama dilewati: "${line.slice(0, 40)}"`);
    }
  }
  if (current) finishQuestion(current, questions, warnings);
  return { questions, warnings };
}

/** Coba struktur HTML dulu; jika tidak terdeteksi, jatuh ke parser teks. */
export function parseDocument(content: DocumentContent): ParseResult {
  if (content.html) {
    const structured = parseHtmlBlocks(content.html);
    if (structured.questions.length > 0) return structured;
  }
  return parseQuestions(content.text);
}
