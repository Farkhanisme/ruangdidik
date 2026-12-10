// Impor data siswa dari ekspor Excel sekolah (dry-run default).
// Sumber: DATA ROMBEL (kelas), DATA SISWA ... VALID (NISN, TTL, L/P).
// Jalankan: pnpm --filter @simos/api exec tsx scripts/import-students.ts
// Apply:    ... scripts/import-students.ts --apply
import { writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { Pool } from 'pg';
import { appDatabaseUrl, withPlatform, withTenant } from '../src/db.js';
import { registerStudent } from '../src/students/service.js';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // Env boleh disuntik langsung.
}

const SAMPLES = '/data/project/samples/DATA SISWA TP. 2026-2027';
const ROMBEL_FILE = `${SAMPLES}/DATA ROMBEL MTS TIENG GANJIL 20262027.xlsx`;
const VALID_FILE = `${SAMPLES}/DATA SISWA 2026 - 2027 VALID.xlsx`;
const ROSTER_FILE = `${SAMPLES}/DATA SISWA NISN DAN TTL.xlsx`;
const REPORT = '/tmp/simos-import-siswa-report.md';
const CREDENTIALS = '/tmp/simos-import-siswa-kredensial.json';

interface StudentRow {
  name: string;
  className: string;
  gender: 'L' | 'P' | null;
  nisn: string | null;
  birthDate: string | null;
  birthPlace: string | null;
}

const normalize = (value: string) =>
  value
    .toUpperCase()
    .replaceAll('`', "'")
    .replaceAll('’', "'")
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const cellText = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => part.text)
        .join('')
        .trim();
    }
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    return '';
  }
  return String(value).trim();
};

const sheetMatrix = (sheet: ExcelJS.Worksheet): string[][] => {
  const rows: string[][] = [];
  for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values: string[] = [];
    for (let column = 1; column <= sheet.columnCount; column += 1) {
      values[column - 1] = cellText(row.getCell(column).value);
    }
    rows.push(values);
  }
  return rows;
};

const isClassLabel = (value: string) => /^[789][AB]$/.test(value.trim().toUpperCase());
const isHeaderName = (value: string) => /^NAMA$/i.test(value.trim());
const isNoiseName = (value: string) =>
  !value ||
  /^(NO|NAMA|JK|L\/P|KELAS|JUMLAH|WALI KELAS)/i.test(value) ||
  /^(LAKI-LAKI|LAKI LAKI|PEREMPUAN|L|P)$/i.test(value) ||
  /WALI KELAS|DATA ROMBEL|PEMBAYARAN|STUDY TOUR|PEMBNAYARAN/i.test(value);

const levenshtein = (a: string, b: string): number => {
  const rows = a.length + 1;
  const cols = b.length + 1;
  let previous = Array.from({ length: cols }, (_, index) => index);
  for (let i = 1; i < rows; i += 1) {
    const current = [i];
    for (let j = 1; j < cols; j += 1) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[cols - 1] ?? 0;
};

function parseRombel(workbook: ExcelJS.Workbook): { students: StudentRow[]; warnings: string[] } {
  const students: StudentRow[] = [];
  const warnings: string[] = [];
  const usedSheets = ['ROMBEL 7 FIX', 'ROMBEL 8', 'ROMBEL 9'];

  for (const sheetName of usedSheets) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) {
      warnings.push(`Sheet "${sheetName}" tidak ditemukan`);
      continue;
    }
    const rows = sheetMatrix(sheet);

    // Sheet "ROMBEL 9" berisi satu kelas; tabel sampingnya punya label 8A/9
    // sehingga label kolom tidak dipakai untuk sheet ini.
    const singleClass = sheetName === 'ROMBEL 9' ? '9' : null;
    const labelRowIndex = singleClass ? -1 : rows.findIndex((row) => row.some(isClassLabel));
    const labels =
      labelRowIndex >= 0
        ? rows[labelRowIndex]!.map((value, index) => ({
            value: value.toUpperCase(),
            index,
          })).filter((cell) => isClassLabel(cell.value))
        : [];
    const titleClass =
      singleClass ?? sheetName.match(/KELAS\s+(\d)/i)?.[1] ?? sheetName.match(/(\d)/)?.[1] ?? null;

    const headerRowIndex = rows.findIndex(
      (row, index) => index > labelRowIndex && row.some(isHeaderName),
    );
    if (headerRowIndex < 0) {
      warnings.push(`Sheet "${sheetName}" tidak punya baris NAMA`);
      continue;
    }
    const nameColumns = rows[headerRowIndex]!.map((value, index) => ({ value, index })).filter(
      (cell) => isHeaderName(cell.value),
    );

    const classForColumn = (columnIndex: number): string | null => {
      if (labels.length > 0) {
        const label = labels.filter((entry) => entry.index <= columnIndex).at(-1);
        if (label) return label.value;
      }
      return titleClass;
    };

    if (process.env.DEBUG_IMPORT) {
      console.log('DEBUG', sheetName, {
        labelRowIndex,
        labels,
        headerRowIndex,
        nameColumns,
        titleClass,
      });
    }
    for (const row of rows.slice(headerRowIndex + 1)) {
      for (const nameColumn of nameColumns) {
        const name = row[nameColumn.index]?.trim() ?? '';
        if (isNoiseName(name)) continue;
        const className = classForColumn(nameColumn.index);
        if (!className) {
          warnings.push(`Kelas tidak diketahui untuk "${name}" di ${sheetName}`);
          continue;
        }
        const genderRaw = (row[nameColumn.index + 1] ?? '').toUpperCase();
        const gender = genderRaw === 'L' ? 'L' : genderRaw === 'P' ? 'P' : null;
        students.push({
          name: name.replace(/\s+/g, ' ').trim(),
          className: `${className}`,
          gender,
          nisn: null,
          birthDate: null,
          birthPlace: null,
        });
      }
    }
  }
  return { students, warnings };
}

function parseValid(workbook: ExcelJS.Workbook): {
  byName: Map<
    string,
    {
      name: string;
      grade: string | null;
      nisn: string;
      gender: 'L' | 'P' | null;
      birthDate: string | null;
      birthPlace: string | null;
    }
  >;
  warnings: string[];
} {
  const byName = new Map<
    string,
    {
      name: string;
      grade: string | null;
      nisn: string;
      gender: 'L' | 'P' | null;
      birthDate: string | null;
      birthPlace: string | null;
    }
  >();
  const warnings: string[] = [];
  const sheet = workbook.getWorksheet('DATA SISWA 2025 2026') ?? workbook.worksheets[0];
  if (!sheet) return { byName, warnings: ['Sheet VALID tidak ditemukan'] };

  const rows = sheetMatrix(sheet);
  let grade: string | null = null;
  for (const row of rows) {
    const section = row.join(' ').match(/KELAS\s*:\s*(IX|VIII|VII)\b/i)?.[1];
    if (section) {
      grade = section.toUpperCase() === 'IX' ? '9' : section.toUpperCase() === 'VIII' ? '8' : '7';
      continue;
    }

    const nisnIndex = row.findIndex((value) => /^\d{6,12}$/.test(value));
    if (nisnIndex < 0) continue;
    const nisn = row[nisnIndex]!;
    let nameIndex = nisnIndex + 1;
    while (nameIndex < row.length && !/[A-Za-z]{3}/.test(row[nameIndex]!)) nameIndex += 1;
    const name = row[nameIndex]?.replace(/\s+/g, ' ').trim() ?? '';
    if (!name || isNoiseName(name)) continue;

    const birthPlace = row[nameIndex + 1]?.trim() || null;
    const birthRaw = row[nameIndex + 2]?.trim() ?? '';
    const birthDate = /^\d{5}$/.test(birthRaw)
      ? new Date(Date.UTC(1899, 11, 30) + Number(birthRaw) * 86_400_000).toISOString().slice(0, 10)
      : /^\d{4}-\d{2}-\d{2}$/.test(birthRaw)
        ? birthRaw
        : null;

    let gender: 'L' | 'P' | null = null;
    for (const value of row.slice(nameIndex + 2, nameIndex + 5)) {
      const candidate = value.toUpperCase();
      if (['L', 'LAKI-LAKI', 'LAKI LAKI'].includes(candidate)) gender = 'L';
      else if (['P', 'PEREMPUAN'].includes(candidate)) gender = 'P';
      if (gender) break;
    }

    const key = normalize(name);
    if (!key) continue;
    if (byName.has(key)) {
      warnings.push(`Nama ganda di VALID: ${name}`);
      continue;
    }
    byName.set(key, { name, grade, nisn, gender, birthDate, birthPlace });
  }
  return { byName, warnings };
}

const MONTHS = [
  'januari',
  'februari',
  'maret',
  'april',
  'mei',
  'juni',
  'juli',
  'agustus',
  'september',
  'oktober',
  'november',
  'desember',
];

const parseBirthDate = (value: string): string | null => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (/^\d{5}$/.test(value)) {
    return new Date(Date.UTC(1899, 11, 30) + Number(value) * 86_400_000).toISOString().slice(0, 10);
  }
  const match = value.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const month = MONTHS.indexOf(match[2]!.toLowerCase().replace('pebruari', 'februari'));
  if (month < 0) return null;
  return `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
};

// Daftar NISN/TTL tanpa kolom kelas; dipakai sebagai pelengkap VALID.
function parseRoster(workbook: ExcelJS.Workbook): {
  byName: Map<
    string,
    { name: string; nisn: string | null; birthDate: string | null; birthPlace: string | null }
  >;
} {
  const byName = new Map<
    string,
    { name: string; nisn: string | null; birthDate: string | null; birthPlace: string | null }
  >();
  const sheet = workbook.worksheets[0];
  if (!sheet) return { byName };

  for (const row of sheetMatrix(sheet)) {
    const name = row[1]?.replace(/\s+/g, ' ').trim() ?? '';
    if (!name || !/[A-Za-z]{3}/.test(name) || isNoiseName(name)) continue;
    const key = normalize(name);
    if (!key || byName.has(key)) continue;

    let nisn: string | null = null;
    let birthPlace: string | null = null;
    let birthDate: string | null = null;
    for (const value of row.slice(2)) {
      if (!value) continue;
      if (!nisn && /^\d{6,12}$/.test(value)) nisn = value;
      else {
        const date = parseBirthDate(value);
        if (date) birthDate = date;
        else if (!birthPlace && /^[A-Za-z .]+$/.test(value)) birthPlace = value.trim();
      }
    }
    byName.set(key, { name, nisn, birthDate, birthPlace });
  }
  return { byName };
}

async function main() {
  const workbookRombel = new ExcelJS.Workbook();
  await workbookRombel.xlsx.readFile(ROMBEL_FILE);
  const rombel = parseRombel(workbookRombel);

  const workbookValid = new ExcelJS.Workbook();
  await workbookValid.xlsx.readFile(VALID_FILE);
  const valid = parseValid(workbookValid);

  const workbookRoster = new ExcelJS.Workbook();
  await workbookRoster.xlsx.readFile(ROSTER_FILE);
  const roster = parseRoster(workbookRoster);

  const merged: StudentRow[] = [];
  const unmatched: StudentRow[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];

  for (const student of rombel.students) {
    const key = normalize(student.name);
    if (!key) continue;
    if (seen.has(`${key}|${student.className}`)) {
      duplicates.push(`${student.name} (${student.className})`);
      continue;
    }
    seen.add(`${key}|${student.className}`);

    const detail = valid.byName.get(key);
    const extra = roster.byName.get(key);
    const row: StudentRow = {
      ...student,
      nisn: detail?.nisn ?? extra?.nisn ?? null,
      gender: student.gender ?? detail?.gender ?? null,
      birthDate: detail?.birthDate ?? extra?.birthDate ?? null,
      birthPlace: detail?.birthPlace ?? extra?.birthPlace ?? null,
    };
    merged.push(row);
    if (!detail && !extra) unmatched.push(student);
  }

  const byClass = new Map<string, StudentRow[]>();
  for (const student of merged) {
    byClass.set(student.className, [...(byClass.get(student.className) ?? []), student]);
  }

  const missingNisn = merged.filter((student) => !student.nisn);
  const catalog = [
    ...[...valid.byName.values()].map((entry) => ({ name: entry.name, grade: entry.grade })),
    ...[...roster.byName.values()].map((entry) => ({ name: entry.name, grade: null })),
  ];
  const candidates = new Map<string, string[]>();
  for (const student of unmatched) {
    const key = normalize(student.name);
    const grade = student.className.charAt(0);
    const near = catalog
      .filter((entry) => !entry.grade || entry.grade === grade)
      .map((entry) => ({ entry, distance: levenshtein(key, normalize(entry.name)) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 2)
      .filter((item) => item.distance <= 4)
      .map((item) => `${item.entry.name} (jarak ${item.distance})`);
    if (near.length) candidates.set(`${student.className} · ${student.name}`, near);
  }
  const lines = [
    '# Laporan dry-run impor siswa',
    '',
    `Total siswa dari ROMBEL: **${rombel.students.length}**`,
    `Setelah dedupe: **${merged.length}**`,
    `Dengan NISN: **${merged.length - missingNisn.length}** · tanpa NISN: **${missingNisn.length}**`,
    '',
    '## Per kelas',
    ...[...byClass.entries()]
      .sort()
      .map(([className, rows]) => `- ${className}: ${rows.length} siswa`),
    '',
    '## Peringatan parser',
    ...(rombel.warnings.length
      ? rombel.warnings.map((warning) => `- ${warning}`)
      : ['- tidak ada']),
    ...(valid.warnings.length ? valid.warnings.map((warning) => `- ${warning}`) : []),
    '',
    '## Nama tidak cocok dengan VALID (NISN kosong)',
    ...(unmatched.length
      ? unmatched.slice(0, 80).map((student) => `- ${student.className} · ${student.name}`)
      : ['- tidak ada']),
    ...(unmatched.length > 80 ? [`- … ${unmatched.length - 80} lainnya`] : []),
    '',
    '## Nama ganda dalam satu kelas (dilewati)',
    ...(duplicates.length ? duplicates.map((name) => `- ${name}`) : ['- tidak ada']),
    '',
    '## Kandidat cocok (perlu konfirmasi manual, tidak dipakai otomatis)',
    ...(candidates.size
      ? [...candidates.entries()]
          .slice(0, 80)
          .flatMap(([student, names]) => [
            `- ${student}`,
            ...names.map((name) => `  - kandidat: ${name}`),
          ])
      : ['- tidak ada']),
    '',
    '## Tanpa NISN',
    ...(missingNisn.length
      ? missingNisn.slice(0, 80).map((student) => `- ${student.className} · ${student.name}`)
      : ['- tidak ada']),
    ...(missingNisn.length > 80 ? [`- … ${missingNisn.length - 80} lainnya`] : []),
  ];

  await writeFile(REPORT, `${lines.join('\n')}\n`, 'utf8');
  console.log(
    JSON.stringify(
      {
        report: REPORT,
        classes: Object.fromEntries(
          [...byClass.entries()].map(([name, rows]) => [name, rows.length]),
        ),
        total: merged.length,
        withNisn: merged.length - missingNisn.length,
        withoutNisn: missingNisn.length,
        unmatched: unmatched.length,
        duplicates: duplicates.length,
      },
      null,
      2,
    ),
  );

  if (process.argv.includes('--apply')) {
    await apply(merged);
  }
}

async function apply(students: StudentRow[]) {
  const ownerUrl = process.env.DATABASE_URL;
  const appPassword = process.env.APP_RW_PASSWORD;
  if (!ownerUrl || !appPassword) throw new Error('DATABASE_URL / APP_RW_PASSWORD belum diset');
  const pool = new Pool({ connectionString: appDatabaseUrl(ownerUrl, appPassword) });
  const schoolCode = process.env.IMPORT_SCHOOL ?? 'MTSTIENG';

  try {
    const school = await withTenantSchool(pool, schoolCode);
    const yearId = await activeYear(pool, school.id);
    const classes = await ensureClasses(pool, school.id, yearId, students);
    const adminId = await firstAdmin(pool, school.id);
    const existing = await existingStudents(pool, school.id);

    const credentials: {
      name: string;
      className: string;
      username: string;
      temporaryPassword: string;
    }[] = [];
    const skipped: string[] = [];
    const failed: { name: string; error: string }[] = [];

    for (const student of students) {
      if (student.nisn && existing.nisn.has(student.nisn)) {
        skipped.push(`${student.className} · ${student.name} (NISN sudah ada)`);
        continue;
      }
      if (existing.nameClass.has(`${normalize(student.name)}|${student.className}`)) {
        skipped.push(`${student.className} · ${student.name} (sudah terdaftar)`);
        continue;
      }
      try {
        const result = await registerStudent(
          pool,
          school.id,
          adminId,
          {
            fullName: student.name,
            nisn: student.nisn ?? undefined,
            gender: student.gender ?? undefined,
            birthDate: student.birthDate ?? undefined,
            birthPlace: student.birthPlace ?? undefined,
            classId: classes.get(student.className),
          },
          { ip: '127.0.0.1', userAgent: 'import-students' },
        );
        existing.nameClass.add(`${normalize(student.name)}|${student.className}`);
        if (student.nisn) existing.nisn.add(student.nisn);
        credentials.push({
          name: student.name,
          className: student.className,
          username: result.credentials.username,
          temporaryPassword: result.credentials.temporaryPassword,
        });
      } catch (error) {
        failed.push({
          name: `${student.className} · ${student.name}`,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (credentials.length > 0) {
      await writeFile(CREDENTIALS, `${JSON.stringify(credentials, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
    console.log(
      JSON.stringify(
        {
          applied: credentials.length,
          skipped: skipped.length,
          failed: failed.length,
          credentials: credentials.length ? CREDENTIALS : null,
          failures: failed.slice(0, 20),
          skippedRows: skipped.slice(0, 20),
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

async function withTenantSchool(pool: Pool, code: string) {
  const school = await withPlatform(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>('select id from schools where code = $1', [
      code,
    ]);
    return rows[0];
  });
  if (!school) throw new Error(`Sekolah ${code} tidak ditemukan`);
  return school;
}

async function activeYear(pool: Pool, schoolId: string): Promise<string> {
  const id = await withTenant(pool, schoolId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from academic_years where is_active',
    );
    return rows[0]?.id;
  });
  if (!id) throw new Error('Tahun ajaran aktif tidak ditemukan');
  return id;
}

async function ensureClasses(
  pool: Pool,
  schoolId: string,
  yearId: string,
  students: StudentRow[],
): Promise<Map<string, string>> {
  const needed = [...new Set(students.map((student) => student.className))].sort();
  return withTenant(pool, schoolId, async (client) => {
    const { rows } = await client.query<{ id: string; name: string }>(
      'select id, name from classes where academic_year_id = $1',
      [yearId],
    );
    const byName = new Map(rows.map((row) => [row.name, row.id] as const));
    for (const name of needed) {
      if (byName.has(name)) continue;
      const { rows: created } = await client.query<{ id: string }>(
        `insert into classes (school_id, academic_year_id, grade_level, name)
         values ($1, $2, $3, $4) returning id`,
        [schoolId, yearId, Number(name.charAt(0)), name],
      );
      byName.set(name, created[0]!.id);
    }
    return byName;
  });
}

async function firstAdmin(pool: Pool, schoolId: string): Promise<string> {
  return withTenant(pool, schoolId, async (client) => {
    const { rows } = await client.query<{ user_id: string }>(
      `select u.id as user_id from users u
         join user_roles r on r.user_id = u.id
        where r.role = 'school_admin'
        order by u.created_at limit 1`,
    );
    if (!rows[0]) throw new Error('Admin sekolah tidak ditemukan');
    return rows[0].user_id;
  });
}

async function existingStudents(pool: Pool, schoolId: string) {
  return withTenant(pool, schoolId, async (client) => {
    const { rows } = await client.query<{
      full_name: string;
      nisn: string | null;
      class_name: string | null;
    }>(
      `select s.full_name, s.nisn, c.name as class_name
         from students s
         left join student_enrollments e on e.student_id = s.id and e.status = 'active'
         left join classes c on c.id = e.class_id`,
    );
    const nisn = new Set(rows.map((row) => row.nisn).filter((value): value is string => !!value));
    const nameClass = new Set(
      rows
        .filter((row) => row.class_name)
        .map((row) => `${normalize(row.full_name)}|${row.class_name}`),
    );
    return { nisn, nameClass };
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
