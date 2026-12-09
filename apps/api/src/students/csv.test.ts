import { describe, expect, it } from 'vitest';
import { DomainError } from '../errors.js';
import { parseCsv, rowToSpec } from './csv.js';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof DomainError ? error.code : 'OTHER';
  }
  return 'NO_ERROR';
};

describe('parseCsv', () => {
  it('membaca BOM, CRLF, kutip, koma, dan baris baru di dalam kutip', () => {
    const csv =
      '\uFEFFnama,alamat,catatan\r\n' +
      '"Ahmad, S.Pd","Jl. A, No. 1","baris satu\nbaris dua"\r\n' +
      'Aminah,"kata ""kutip""",\r\n';
    const { header, rows } = parseCsv(csv);

    expect(header).toEqual(['nama', 'alamat', 'catatan']);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.values).toEqual({
      nama: 'Ahmad, S.Pd',
      alamat: 'Jl. A, No. 1',
      catatan: 'baris satu\nbaris dua',
    });
    // Baris kosong di akhir file tidak dihitung.
    expect(rows[1]?.values).toMatchObject({ nama: 'Aminah', alamat: 'kata "kutip"', catatan: '' });
    expect(rows[1]?.line).toBe(4);
  });

  it('melewati baris kosong dan menolak header tanpa kolom nama', () => {
    const { rows } = parseCsv('nama,kelas\n\nAhmad,7A\n,,\n');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.values.kelas).toBe('7A');

    expect(code(() => parseCsv('nisn,kelas\n123,7A'))).toBe('VALIDATION_ERROR');
    expect(code(() => parseCsv(''))).toBe('VALIDATION_ERROR');
  });
});

describe('rowToSpec', () => {
  const classes = new Map([['vii a', 'class-1']]);

  it('memetakan kolom siswa, kelas, dan wali dengan relasi bawaan', () => {
    const spec = rowToSpec(
      {
        nama: 'Ahmad',
        nisn: '001',
        gender: 'l',
        tanggal_lahir: '2013-01-02',
        kelas: 'VII A',
        wali_nama: 'Bapak Ahmad',
        wali_telepon: '0812',
      },
      classes,
    );

    expect(spec).toEqual({
      fullName: 'Ahmad',
      nisn: '001',
      gender: 'L',
      birthDate: '2013-01-02',
      classId: 'class-1',
      guardians: [{ relation: 'wali', fullName: 'Bapak Ahmad', phone: '0812' }],
    });
  });

  it('menolak baris yang tidak valid dengan kode domain', () => {
    const base = { nama: 'Ahmad' };

    expect(code(() => rowToSpec({}, classes))).toBe('ROW_INVALID');
    expect(code(() => rowToSpec({ ...base, gender: 'X' }, classes))).toBe('ROW_INVALID');
    expect(code(() => rowToSpec({ ...base, tanggal_lahir: '02/01/2013' }, classes))).toBe(
      'ROW_INVALID',
    );
    expect(code(() => rowToSpec({ ...base, wali_relasi: 'paman' }, classes))).toBe('ROW_INVALID');
    expect(code(() => rowToSpec({ ...base, kelas: 'IX Z' }, classes))).toBe('CLASS_NOT_FOUND');
  });
});
