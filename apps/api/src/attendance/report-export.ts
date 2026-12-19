import ExcelJS from 'exceljs';

export interface DailyReportStudent {
  studentId: string;
  fullName: string;
  nisn: string | null;
  classId: string;
  className: string;
  academicYearName: string;
  status: string | null;
  source: string | null;
  checkInAt: string | null;
  note: string | null;
  locked: boolean;
}

export interface DailyClassSummary {
  classId: string;
  className: string;
  academicYearName: string;
  total: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  sick: number;
  notRecorded: number;
}

export interface DailyAttendanceReport {
  schoolName: string;
  date: string;
  classId: string | null;
  classes: DailyClassSummary[];
  students: DailyReportStudent[];
}

export interface MonthlyReportStudent {
  studentId: string;
  fullName: string;
  nisn: string | null;
  classId: string;
  className: string;
  academicYearName: string;
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  sick: number;
}

export interface MonthlyAttendanceReport {
  schoolName: string;
  month: string;
  classId: string | null;
  students: MonthlyReportStudent[];
}

export function summarizeDailyClasses(students: DailyReportStudent[]): DailyClassSummary[] {
  const classes = new Map<string, DailyClassSummary>();
  for (const student of students) {
    let summary = classes.get(student.classId);
    if (!summary) {
      summary = {
        classId: student.classId,
        className: student.className,
        academicYearName: student.academicYearName,
        total: 0,
        present: 0,
        late: 0,
        absent: 0,
        excused: 0,
        sick: 0,
        notRecorded: 0,
      };
      classes.set(student.classId, summary);
    }
    summary.total += 1;
    switch (student.status) {
      case 'present':
        summary.present += 1;
        break;
      case 'late':
        summary.late += 1;
        break;
      case 'absent':
        summary.absent += 1;
        break;
      case 'excused':
        summary.excused += 1;
        break;
      case 'sick':
        summary.sick += 1;
        break;
      default:
        summary.notRecorded += 1;
    }
  }
  return [...classes.values()].sort((a, b) => a.className.localeCompare(b.className));
}

const STATUS_LABEL: Record<string, string> = {
  present: 'Hadir',
  late: 'Terlambat',
  absent: 'Absen',
  excused: 'Izin',
  sick: 'Sakit',
};

const statusLabel = (status: string | null) =>
  status ? (STATUS_LABEL[status] ?? status) : 'Belum tercatat';
const formulaSafe = (value: string | null | undefined) =>
  value && /^[=+\-@]/.test(value) ? `'${value}` : (value ?? '');

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true };
}

export async function buildDailyAttendanceXlsx(report: DailyAttendanceReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();

  const detail = workbook.addWorksheet('Rekap Harian');
  detail.columns = [
    { width: 14 },
    { width: 16 },
    { width: 28 },
    { width: 16 },
    { width: 14 },
    { width: 22 },
    { width: 28 },
    { width: 12 },
  ];
  detail.addRow(['Rekap Absensi Harian']);
  detail.mergeCells('A1:H1');
  detail.getRow(1).font = { bold: true, size: 14 };
  detail.addRow([`${report.schoolName} · ${report.date}`]);
  detail.mergeCells('A2:H2');
  detail.addRow([]);
  styleHeader(
    detail.addRow([
      'Kelas',
      'NISN',
      'Nama',
      'Status',
      'Sumber',
      'Jam masuk',
      'Catatan',
      'Terkunci',
    ]),
  );
  for (const student of report.students) {
    detail.addRow([
      formulaSafe(student.className),
      formulaSafe(student.nisn),
      formulaSafe(student.fullName),
      statusLabel(student.status),
      formulaSafe(student.source),
      student.checkInAt ? new Date(student.checkInAt).toLocaleString('id-ID') : '',
      formulaSafe(student.note),
      student.locked ? 'Ya' : 'Tidak',
    ]);
  }

  const summary = workbook.addWorksheet('Rekap Kelas');
  summary.columns = Array.from({ length: 9 }, () => ({ width: 14 }));
  summary.getColumn(1).width = 18;
  summary.getColumn(2).width = 16;
  summary.addRow(['Rekap per Kelas']);
  summary.mergeCells('A1:I1');
  summary.getRow(1).font = { bold: true, size: 14 };
  summary.addRow([`${report.schoolName} · ${report.date}`]);
  summary.mergeCells('A2:I2');
  summary.addRow([]);
  styleHeader(
    summary.addRow([
      'Kelas',
      'Tahun ajaran',
      'Total siswa',
      'Hadir',
      'Terlambat',
      'Absen',
      'Izin',
      'Sakit',
      'Belum tercatat',
    ]),
  );
  for (const row of report.classes) {
    summary.addRow([
      formulaSafe(row.className),
      formulaSafe(row.academicYearName),
      row.total,
      row.present,
      row.late,
      row.absent,
      row.excused,
      row.sick,
      row.notRecorded,
    ]);
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildMonthlyAttendanceXlsx(report: MonthlyAttendanceReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Rekap Bulanan');
  sheet.columns = Array.from({ length: 9 }, () => ({ width: 14 }));
  sheet.getColumn(1).width = 18;
  sheet.getColumn(2).width = 16;
  sheet.getColumn(3).width = 28;
  sheet.addRow(['Rekap Absensi Bulanan']);
  sheet.mergeCells('A1:I1');
  sheet.getRow(1).font = { bold: true, size: 14 };
  sheet.addRow([`${report.schoolName} · ${report.month}`]);
  sheet.mergeCells('A2:I2');
  sheet.addRow([]);
  styleHeader(
    sheet.addRow([
      'Kelas',
      'NISN',
      'Nama',
      'Hadir',
      'Terlambat',
      'Absen',
      'Izin',
      'Sakit',
      'Total tercatat',
    ]),
  );
  for (const student of report.students) {
    sheet.addRow([
      formulaSafe(student.className),
      formulaSafe(student.nisn),
      formulaSafe(student.fullName),
      student.present,
      student.late,
      student.absent,
      student.excused,
      student.sick,
      student.recorded,
    ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
