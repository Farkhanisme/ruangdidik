// Impor soal ASAS dari folder samples (dry-run default).
// Jalankan: pnpm --filter @simos/api exec tsx scripts/import-exams.ts
// Apply:    ... scripts/import-exams.ts --apply
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { appDatabaseUrl, withPlatform, withTenant } from '../src/db.js';
import {
  extractDocument,
  parseDocument,
  splitMediaTokens,
  type DocumentKind,
  type ExtractedImage,
  type ParsedQuestion,
} from '../src/exams/import-docx.js';
import { applyAnswerKey, parseAnswerKey } from '../src/exams/answer-key.js';
import { sanitizeRichText } from '../src/media/sanitize.js';
import { storeImage, type StoredImage } from '../src/media/store.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // Env boleh disuntik langsung.
}

const ROOT = '/data/project/samples/SOAL ASAS 26';
const REPORT = '/tmp/simos-import-soal-report.md';

const SUBJECTS = [
  { dir: '1.1. BAHASA INDONESIA', code: 'BIN', name: 'Bahasa Indonesia' },
  { dir: '1.2 FIQIH', code: 'FIQ', name: 'Fikih' },
  { dir: '2.1.  MATEMATIKA', code: 'MAT', name: 'Matematika' },
  { dir: '2.2. AKIDAH AKHLAK', code: 'AAK', name: 'Akidah Akhlak' },
  { dir: '3.1. BAHASA INGGRIS', code: 'BIG', name: 'Bahasa Inggris' },
  { dir: "3.2. AL QUR'AN HADIS", code: 'QUR', name: "Al-Qur'an Hadis" },
  { dir: '4.1 ILMU PENGETAHUAN ALAM', code: 'IPA', name: 'Ilmu Pengetahuan Alam' },
  { dir: '4.2. SENI BUDAYA', code: 'SBK', name: 'Seni Budaya' },
  { dir: '5.1. BAHASA ARAB', code: 'BAR', name: 'Bahasa Arab' },
  { dir: '5.2. BAHASA JAWA', code: 'BJW', name: 'Bahasa Jawa' },
  { dir: '6.1. IPS', code: 'IPS', name: 'Ilmu Pengetahuan Sosial' },
  { dir: '6.2.  Ke-Nu-An', code: 'KNU', name: 'Ke-NU-an' },
  { dir: '7.1. PENDIDIKAN PANCASILA', code: 'PPK', name: 'Pendidikan Pancasila' },
  { dir: '7.2. SEJARAH KEBUDAYAAN ISLAM', code: 'SKI', name: 'Sejarah Kebudayaan Islam' },
  { dir: '8.1. INFORMATIKA', code: 'INF', name: 'Informatika' },
  { dir: '8.2. PJOK', code: 'PJK', name: 'PJOK' },
] as const;

const WEIGHT: Record<DocumentKind, number> = { docx: 0, doc: 1, rtf: 2, pdf: 3 };
const ROMAN: Record<string, string> = { VII: '7', VIII: '8', IX: '9' };

interface FileInfo {
  path: string;
  kind: DocumentKind;
  grade: string;
  key: boolean;
}

interface ImportedExam {
  subjectCode: string;
  subjectName: string;
  grade: string;
  questions: ParsedQuestion[];
  groups: number;
  keyed: number;
  missing: number[];
  warnings: string[];
  images: ExtractedImage[];
  soalFile: string;
  keyFile: string | null;
}

async function detectKind(file: string): Promise<DocumentKind | null> {
  const head = (await readFile(file)).subarray(0, 8);
  if (head.subarray(0, 5).toString() === '{\\rtf') return 'rtf';
  if (head.subarray(0, 4).toString() === '%PDF') return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b) return 'docx';
  if (head[0] === 0xd0 && head[1] === 0xcf) return 'doc';
  return null;
}

function detectGrade(text: string): string | null {
  const clean = text
    .toUpperCase()
    .replace(/20\d{2}/g, ' ')
    .replace(/26[ _-]?27/g, ' ')
    .replace(/[_./\\-]+/g, ' ');
  const roman = clean.match(/\b(VIII|VII|IX)\b/);
  if (roman) return ROMAN[roman[1]!] ?? null;
  const digit = clean.match(/(?:^|[^0-9])([789])(?:[^0-9]|$)/);
  return digit ? digit[1]! : null;
}

async function collectFiles(dir: string, key: boolean): Promise<FileInfo[]> {
  const result: FileInfo[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name.startsWith('~$')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await collectFiles(full, key || /kunci/i.test(entry.name))));
      continue;
    }
    if (/matrik/i.test(entry.name)) continue;
    if (!/\.(docx?|rtf|pdf)$/i.test(entry.name)) continue;
    const kind = await detectKind(full);
    if (!kind) continue;
    const isKey = key || /^(kunci|jawaban)/i.test(entry.name);
    const grade = detectGrade(entry.name) ?? detectGrade(path.basename(dir));
    if (!grade) continue;
    result.push({ path: full, kind, grade, key: isKey });
  }
  return result;
}

async function parseFile(
  file: FileInfo,
): Promise<{ questions: ParsedQuestion[]; images: ExtractedImage[] }> {
  const content = await extractDocument(await readFile(file.path), file.kind);
  return { questions: parseDocument(content).questions, images: content.images ?? [] };
}

async function readKey(file: FileInfo): Promise<Map<number, string>> {
  const content = await extractDocument(await readFile(file.path), file.kind);
  return parseAnswerKey(content.text);
}

async function buildExams(): Promise<{ exams: ImportedExam[]; warnings: string[] }> {
  const exams: ImportedExam[] = [];
  const warnings: string[] = [];

  for (const subject of SUBJECTS) {
    const files = await collectFiles(path.join(ROOT, subject.dir), false);
    for (const grade of ['7', '8', '9']) {
      const soalFiles = files
        .filter((file) => !file.key && file.grade === grade)
        .sort((a, b) => WEIGHT[a.kind] - WEIGHT[b.kind]);
      const keyFiles = files
        .filter((file) => file.key && file.grade === grade)
        .sort((a, b) => WEIGHT[a.kind] - WEIGHT[b.kind]);

      if (soalFiles.length === 0) {
        warnings.push(`${subject.name} kelas ${grade}: tidak ada file soal`);
        continue;
      }

      // Docx diutamakan bila hasilnya wajar: hanya docx yang membawa gambar
      // dan strukturnya lebih bersih. PDF dipakai bila docx rusak/kehilangan
      // penomoran (mis. Akidah Akhlak 7 hanya terbaca 1 soal dari docx).
      const parsedFiles: {
        file: FileInfo;
        questions: ParsedQuestion[];
        images: ExtractedImage[];
      }[] = [];
      for (const file of soalFiles) {
        try {
          const parsed = await parseFile(file);
          if (parsed.questions.length > 0) parsedFiles.push({ file, ...parsed });
        } catch {
          // Coba kandidat berikutnya.
        }
      }
      const docxBest = parsedFiles
        .filter((entry) => entry.file.kind === 'docx' && entry.questions.length >= 20)
        .sort((a, b) => b.questions.length - a.questions.length)[0];
      const chosenEntry =
        docxBest ?? parsedFiles.sort((a, b) => b.questions.length - a.questions.length)[0];
      const chosen = chosenEntry?.file ?? null;
      const questions = chosenEntry?.questions ?? [];
      const images = chosenEntry?.images ?? [];
      if (!chosen) {
        warnings.push(`${subject.name} kelas ${grade}: semua file gagal diparse`);
        continue;
      }

      let keyFile: string | null = null;
      let best = new Map<number, string>();
      for (const file of keyFiles) {
        try {
          const key = await readKey(file);
          if (key.size > best.size) {
            best = key;
            keyFile = file.path;
          }
        } catch {
          // Coba kandidat kunci berikutnya.
        }
      }

      const result =
        best.size > 0 ? applyAnswerKey(questions, best) : { applied: 0, missing: [] as number[] };
      const unkeyed = questions
        .map((question, index) =>
          question.options.some((option) => option.isCorrect) ? null : index + 1,
        )
        .filter((value): value is number => value !== null);

      exams.push({
        subjectCode: subject.code,
        subjectName: subject.name,
        grade,
        questions,
        groups: new Set(
          questions.flatMap((question) => (question.stimulus ? [question.stimulus.text] : [])),
        ).size,
        keyed: questions.length - unkeyed.length,
        missing: unkeyed,
        warnings: result.applied === 0 && best.size > 0 ? ['kunci tidak cocok dengan opsi'] : [],
        images,
        soalFile: path.relative(ROOT, chosen.path),
        keyFile: keyFile ? path.relative(ROOT, keyFile) : null,
      });
    }
  }
  return { exams, warnings };
}

function reportMarkdown(exams: ImportedExam[], scanWarnings: string[]): string {
  const lines = [
    '# Laporan dry-run impor soal ASAS',
    '',
    `Total ujian: **${exams.length}**`,
    `Total soal: **${exams.reduce((sum, exam) => sum + exam.questions.length, 0)}**`,
    `Soal berkunci: **${exams.reduce((sum, exam) => sum + exam.keyed, 0)}**`,
    '',
    '| Mapel | Kelas | Soal | Kunci | Tanpa kunci | Gambar | Grup | File soal | File kunci |',
    '|---|---|---|---|---|---|---|---|---|',
    ...exams.map(
      (exam) =>
        `| ${exam.subjectName} | ${exam.grade} | ${exam.questions.length} | ${exam.keyed} | ` +
        `${exam.missing.length} | ${exam.images.length} | ${exam.groups} | ${exam.soalFile} | ${exam.keyFile ?? '—'} |`,
    ),
    '',
    '## Peringatan',
    ...(scanWarnings.length ? scanWarnings.map((warning) => `- ${warning}`) : ['- tidak ada']),
    ...exams
      .filter((exam) => exam.missing.length > 0)
      .map(
        (exam) =>
          `- ${exam.subjectName} kelas ${exam.grade}: tanpa kunci nomor ` +
          `${exam.missing.slice(0, 30).join(', ')}${exam.missing.length > 30 ? '…' : ''}`,
      ),
  ];
  return `${lines.join('\n')}\n`;
}

async function apply(exams: ImportedExam[]): Promise<void> {
  const ownerUrl = process.env.DATABASE_URL;
  const appPassword = process.env.APP_RW_PASSWORD;
  if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diset');
  const pool = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
  const schoolCode = process.env.IMPORT_SCHOOL ?? 'MTSTIENG';

  try {
    const school = await withPlatform(pool, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        'select id from schools where code = $1',
        [schoolCode],
      );
      return rows[0];
    });
    if (!school) throw new Error(`Sekolah ${schoolCode} tidak ditemukan`);

    const adminId = await withTenant(pool, school.id, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `select u.id from users u join user_roles r on r.user_id = u.id
          where r.role = 'school_admin' order by u.created_at limit 1`,
      );
      return rows[0]?.id;
    });
    if (!adminId) throw new Error('Admin sekolah tidak ditemukan');
    const mediaRoot = process.env.MEDIA_ROOT ?? '/data/media';
    const replace = process.argv.includes('--replace');
    const created: string[] = [];
    const skipped: string[] = [];
    const locked: string[] = [];
    let imagesStored = 0;

    for (const exam of exams) {
      const title = `${exam.subjectName} Kelas ${exam.grade} — ASAS Ganjil 2026/2027`;
      const result = await withTenant(pool, school.id, async (client) => {
        const dup = await client.query<{ id: string; status: string }>(
          'select id, status from exams where title = $1',
          [title],
        );
        if (dup.rowCount) {
          if (!replace) return 'skip';
          if (dup.rows[0]!.status !== 'draft') return 'locked';
          const participants = await client.query(
            'select 1 from exam_participants where exam_id = $1 limit 1',
            [dup.rows[0]!.id],
          );
          if (participants.rowCount) return 'locked';
          const oldQuestions = await client.query<{ question_id: string }>(
            'select question_id from exam_questions where exam_id = $1',
            [dup.rows[0]!.id],
          );
          await client.query('delete from exams where id = $1', [dup.rows[0]!.id]);
          const ids = oldQuestions.rows.map((row) => row.question_id);
          if (ids.length > 0) {
            await client.query('delete from question_options where question_id = any($1::uuid[])', [
              ids,
            ]);
            await client.query('delete from questions where id = any($1::uuid[])', [ids]);
          }
        }

        const imageMap = new Map<string, StoredImage>();
        for (const image of exam.images) {
          const stored = await storeImage(
            pool,
            school.id,
            adminId,
            mediaRoot,
            image.buffer,
            image.mime,
          );
          if (stored) {
            imageMap.set(image.key, stored);
            imagesStored += 1;
          }
        }

        const year = await client.query<{ id: string }>(
          'select id from academic_years where is_active',
        );
        const term = await client.query<{ id: string }>(
          'select id from terms where academic_year_id = $1 and name = $2',
          [year.rows[0]!.id, 'Ganjil'],
        );
        const subject = await client.query<{ id: string }>(
          'select id from subjects where code = $1',
          [exam.subjectCode],
        );
        if (!subject.rows[0]) {
          await client.query(`insert into subjects (school_id, code, name) values ($1, $2, $3)`, [
            school.id,
            exam.subjectCode,
            exam.subjectName,
          ]);
        }
        const subjectId = (
          await client.query<{ id: string }>('select id from subjects where code = $1', [
            exam.subjectCode,
          ])
        ).rows[0]!.id;

        const { rows: examRows } = await client.query<{ id: string }>(
          `insert into exams (school_id, academic_year_id, term_id, subject_id, title,
                              duration_minutes, scheduled_start_at, scheduled_end_at, status)
           values ($1, $2, $3, $4, $5, 90,
                   timestamptz '2026-11-23 03:00:00+00', timestamptz '2026-11-23 04:30:00+00',
                   'draft')
           returning id`,
          [school.id, year.rows[0]!.id, term.rows[0]!.id, subjectId, title],
        );
        const examId = examRows[0]!.id;

        const stimulusGroups = new Map<string, string>();
        const ensureStimulusGroup = async (stimulus: {
          text: string;
          direction: 'ltr' | 'rtl';
        }): Promise<string> => {
          const existing = stimulusGroups.get(stimulus.text);
          if (existing) return existing;
          const title =
            stimulus.text
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 80) || 'Stimulus';
          const { rows } = await client.query<{ id: string }>(
            `insert into question_groups
               (school_id, subject_id, title, stimulus_text, direction)
             values ($1, $2, $3, $4, $5) returning id`,
            [
              school.id,
              subjectId,
              title,
              sanitizeRichText(stimulus.text, stimulus.direction),
              stimulus.direction,
            ],
          );
          stimulusGroups.set(stimulus.text, rows[0]!.id);
          return rows[0]!.id;
        };

        let position = 0;
        for (const question of exam.questions) {
          position += 1;
          const stimulusGroupId = question.stimulus
            ? await ensureStimulusGroup(question.stimulus)
            : null;
          const stem = splitMediaTokens(question.stem);
          const stemMedia = stem.keys.map((key) => imageMap.get(key)).find(Boolean) ?? null;
          const { rows: questionRows } = await client.query<{ id: string }>(
            `insert into questions (school_id, subject_id, group_id, stem_text, direction,
                                    option_count, status, stem_media_id)
             values ($1, $2, $3, $4, $5, $6, 'draft', $7) returning id`,
            [
              school.id,
              subjectId,
              stimulusGroupId,
              sanitizeRichText(stem.text || '<p></p>', question.direction),
              question.direction,
              question.options.length,
              stemMedia?.id ?? null,
            ],
          );
          const questionId = questionRows[0]!.id;
          for (const [index, option] of question.options.entries()) {
            const content = splitMediaTokens(option.text);
            const optionMedia = content.keys.map((key) => imageMap.get(key)).find(Boolean) ?? null;
            await client.query(
              `insert into question_options
                 (school_id, question_id, label, content_text, content_media_id, is_correct, sort_order)
               values ($1, $2, $3, $4, $5, $6, $7)`,
              [
                school.id,
                questionId,
                option.label,
                sanitizeRichText(content.text || '<p></p>', question.direction),
                optionMedia?.id ?? null,
                option.isCorrect,
                index + 1,
              ],
            );
          }
          await client.query(
            'insert into exam_questions (school_id, exam_id, question_id, position) values ($1, $2, $3, $4)',
            [school.id, examId, questionId, position],
          );
        }

        await client.query(
          `insert into exam_classes (school_id, exam_id, class_id)
           select $1, $2, c.id from classes c
            where c.academic_year_id = $3 and c.grade_level = $4`,
          [school.id, examId, year.rows[0]!.id, Number(exam.grade)],
        );
        return dup.rowCount ? 'replaced' : 'created';
      });
      if (result === 'locked') locked.push(title);
      else if (result === 'skip') skipped.push(title);
      else created.push(title);
    }

    console.log(
      JSON.stringify(
        {
          created: created.length,
          skipped: skipped.length,
          locked: locked.length,
          imagesStored,
          lockedTitles: locked.slice(0, 5),
          skippedTitles: skipped.slice(0, 5),
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

async function main() {
  const { exams, warnings } = await buildExams();
  await writeFile(REPORT, reportMarkdown(exams, warnings), 'utf8');
  console.log(
    JSON.stringify(
      {
        report: REPORT,
        exams: exams.length,
        questions: exams.reduce((sum, exam) => sum + exam.questions.length, 0),
        groups: exams.reduce((sum, exam) => sum + exam.groups, 0),
        keyed: exams.reduce((sum, exam) => sum + exam.keyed, 0),
        withoutKey: exams.reduce((sum, exam) => sum + exam.missing.length, 0),
        warnings: warnings.length,
      },
      null,
      2,
    ),
  );
  if (process.argv.includes('--apply')) await apply(exams);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
