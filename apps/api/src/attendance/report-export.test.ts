import { describe, expect, it } from 'vitest';
import { summarizeDailyClasses, type DailyReportStudent } from './report-export.js';

const row = (classId: string, className: string, status: string | null): DailyReportStudent => ({
  studentId: `s-${Math.random()}`,
  fullName: 'Siswa',
  nisn: null,
  classId,
  className,
  academicYearName: '2026/2027',
  status,
  source: status ? 'qr' : null,
  checkInAt: null,
  note: null,
  locked: false,
});

describe('rekap harian', () => {
  it('menghitung status per kelas dan mengurutkan nama kelas', () => {
    const result = summarizeDailyClasses([
      row('b', 'VII B', 'present'),
      row('a', 'VII A', 'present'),
      row('a', 'VII A', 'late'),
      row('a', 'VII A', null),
      row('b', 'VII B', 'sick'),
    ]);
    expect(result).toEqual([
      {
        classId: 'a',
        className: 'VII A',
        academicYearName: '2026/2027',
        total: 3,
        present: 1,
        late: 1,
        absent: 0,
        excused: 0,
        sick: 0,
        notRecorded: 1,
      },
      {
        classId: 'b',
        className: 'VII B',
        academicYearName: '2026/2027',
        total: 2,
        present: 1,
        late: 0,
        absent: 0,
        excused: 0,
        sick: 1,
        notRecorded: 0,
      },
    ]);
  });
});
