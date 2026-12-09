import { DomainError } from '../errors.js';
import type { GuardianRelation, StudentSpec } from './service.js';

export interface CsvRow {
  line: number;
  values: Record<string, string>;
}

const RELATIONS: readonly GuardianRelation[] = ['ayah', 'ibu', 'wali'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parser CSV minimal: dukungan kutip ganda, `""` sebagai kutip literal, dan
 * baris baru di dalam kutip. Cukup untuk ekspor spreadsheet; bukan implementasi
 * RFC 4180 penuh.
 */
export function parseCsv(text: string): { header: string[]; rows: CsvRow[] } {
  const clean = text.replace(/^\uFEFF/, '');
  const lines: { line: number; fields: string[] }[] = [];
  let field = '';
  let fields: string[] = [];
  let line = 1;
  let rowStart = 1;
  let inQuotes = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index]!;

    if (inQuotes) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line += 1;
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else if (char === '\r') {
      // Abaikan CR (CSV dari Windows).
    } else if (char === '\n') {
      fields.push(field);
      lines.push({ line: rowStart, fields });
      fields = [];
      field = '';
      line += 1;
      rowStart = line;
    } else {
      field += char;
    }
  }
  fields.push(field);
  if (fields.length > 1 || fields[0]!.trim() !== '') lines.push({ line: rowStart, fields });

  const headerLine = lines.shift();
  if (!headerLine) throw new DomainError('VALIDATION_ERROR', 'CSV kosong', 400);

  const header = headerLine.fields.map((value) => value.trim().toLowerCase());
  if (!header.includes('nama')) {
    throw new DomainError('VALIDATION_ERROR', 'Kolom "nama" wajib ada di baris pertama', 400);
  }

  const rows: CsvRow[] = [];
  for (const entry of lines) {
    if (entry.fields.every((value) => value.trim() === '')) continue;
    const values: Record<string, string> = {};
    header.forEach((key, position) => {
      values[key] = entry.fields[position]?.trim() ?? '';
    });
    rows.push({ line: entry.line, values });
  }

  return { header, rows };
}

/** Baris CSV → spec siswa; melempar DomainError dengan pesan siap tampil. */
export function rowToSpec(
  values: Record<string, string>,
  classIdByName: Map<string, string>,
): StudentSpec {
  const value = (key: string) => {
    const raw = values[key]?.trim();
    return raw ? raw : undefined;
  };

  const fullName = value('nama');
  if (!fullName) throw new DomainError('ROW_INVALID', 'Kolom nama kosong', 400);

  const genderRaw = value('gender')?.toUpperCase();
  if (genderRaw && genderRaw !== 'L' && genderRaw !== 'P') {
    throw new DomainError('ROW_INVALID', 'Gender harus L atau P', 400);
  }

  const birthDate = value('tanggal_lahir');
  if (birthDate && !DATE.test(birthDate)) {
    throw new DomainError('ROW_INVALID', 'Tanggal lahir harus YYYY-MM-DD', 400);
  }

  const className = value('kelas');
  let classId: string | undefined;
  if (className) {
    classId = classIdByName.get(className.toLowerCase());
    if (!classId) {
      throw new DomainError('CLASS_NOT_FOUND', `Kelas "${className}" tidak dikenal`, 404);
    }
  }

  const relationRaw = (value('wali_relasi') ?? 'wali').toLowerCase();
  if (!RELATIONS.includes(relationRaw as GuardianRelation)) {
    throw new DomainError('ROW_INVALID', 'Relasi wali harus ayah, ibu, atau wali', 400);
  }

  const guardianName = value('wali_nama');
  const guardianPhone = value('wali_telepon');

  return {
    fullName,
    ...(value('nisn') ? { nisn: value('nisn') } : {}),
    ...(value('nis') ? { nis: value('nis') } : {}),
    ...(genderRaw ? { gender: genderRaw as 'L' | 'P' } : {}),
    ...(birthDate ? { birthDate } : {}),
    ...(value('tempat_lahir') ? { birthPlace: value('tempat_lahir') } : {}),
    ...(value('alamat') ? { address: value('alamat') } : {}),
    ...(classId ? { classId } : {}),
    ...(guardianName
      ? {
          guardians: [
            {
              relation: relationRaw as GuardianRelation,
              fullName: guardianName,
              ...(guardianPhone ? { phone: guardianPhone } : {}),
            },
          ],
        }
      : {}),
  };
}
