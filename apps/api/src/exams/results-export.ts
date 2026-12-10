import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface ResultRow {
  participantId: string;
  studentName: string;
  nisn: string | null;
  className: string | null;
  status: string;
  score: number | null;
  correctCount: number | null;
  totalCount: number | null;
  submittedAt: string | null;
  submitReason: string | null;
  integrityFlagCount: number;
}

export interface ResultSummary {
  total: number;
  submitted: number;
  averageScore: number | null;
  highestScore: number | null;
  lowestScore: number | null;
  passed: number | null;
  integrityFlags: number;
}

export function summarizeResults(rows: ResultRow[], passingScore: number | null): ResultSummary {
  const submitted = rows.filter((row) => row.status === 'submitted');
  const scores = submitted.map((row) => Number(row.score ?? 0));
  const average =
    scores.length > 0
      ? Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 100) / 100
      : null;
  return {
    total: rows.length,
    submitted: submitted.length,
    averageScore: average,
    highestScore: scores.length ? Math.max(...scores) : null,
    lowestScore: scores.length ? Math.min(...scores) : null,
    passed: passingScore === null ? null : scores.filter((value) => value >= passingScore).length,
    integrityFlags: rows.reduce((sum, row) => sum + row.integrityFlagCount, 0),
  };
}

const STATUS_LABEL: Record<string, string> = {
  invited: 'Diundang',
  started: 'Mengerjakan',
  submitted: 'Selesai',
  expired: 'Kedaluwarsa',
  void: 'Dibatalkan',
};

export async function buildResultsXlsx(
  exam: { title: string; subjectName: string; scheduledStartAt: string },
  summary: ResultSummary,
  rows: ResultRow[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Rekap');
  sheet.columns = [
    { header: 'No', key: 'no', width: 6 },
    { header: 'Nama siswa', key: 'name', width: 30 },
    { header: 'NISN', key: 'nisn', width: 16 },
    { header: 'Kelas', key: 'class', width: 12 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Skor', key: 'score', width: 10 },
    { header: 'Benar', key: 'correct', width: 8 },
    { header: 'Total soal', key: 'total', width: 10 },
    { header: 'Dikirim pada', key: 'submitted', width: 22 },
    { header: 'Flag integritas', key: 'flags', width: 14 },
  ];

  sheet.insertRow(1, [exam.title]);
  sheet.mergeCells(1, 1, 1, 10);
  sheet.getRow(1).font = { bold: true, size: 14 };
  sheet.insertRow(2, [
    `${exam.subjectName} · ${new Date(exam.scheduledStartAt).toLocaleString('id-ID')}`,
  ]);
  sheet.mergeCells(2, 1, 2, 10);
  sheet.insertRow(3, [
    `Peserta ${summary.total} · selesai ${summary.submitted} · rata-rata ${summary.averageScore ?? '—'} · ` +
      `tertinggi ${summary.highestScore ?? '—'} · terendah ${summary.lowestScore ?? '—'} · ` +
      `lulus ${summary.passed ?? '—'} · flag ${summary.integrityFlags}`,
  ]);
  sheet.mergeCells(3, 1, 3, 10);
  sheet.getRow(5).values = [
    'No',
    'Nama siswa',
    'NISN',
    'Kelas',
    'Status',
    'Skor',
    'Benar',
    'Total soal',
    'Dikirim pada',
    'Flag integritas',
  ];
  sheet.getRow(5).font = { bold: true };

  rows.forEach((row, index) => {
    sheet.addRow([
      index + 1,
      row.studentName,
      row.nisn ?? '',
      row.className ?? '',
      STATUS_LABEL[row.status] ?? row.status,
      row.score ?? '',
      row.correctCount ?? '',
      row.totalCount ?? '',
      row.submittedAt ? new Date(row.submittedAt).toLocaleString('id-ID') : '',
      row.integrityFlagCount,
    ]);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

const safeText = (value: string) => value.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');
const clip = (value: string, length: number) =>
  value.length > length ? value.slice(0, length) : value;

export async function buildResultsPdf(
  exam: { title: string; subjectName: string; scheduledStartAt: string },
  summary: ResultSummary,
  rows: ResultRow[],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const width = 842;
  const height = 595;
  const margin = 36;
  const columns = [
    { key: 'name', label: 'Nama', x: margin, size: 26 },
    { key: 'nisn', label: 'NISN', x: 250, size: 12 },
    { key: 'class', label: 'Kelas', x: 330, size: 8 },
    { key: 'status', label: 'Status', x: 400, size: 10 },
    { key: 'score', label: 'Skor', x: 490, size: 8 },
    { key: 'correct', label: 'Benar', x: 540, size: 8 },
    { key: 'flags', label: 'Flag', x: 600, size: 6 },
  ] as const;

  let page = pdf.addPage([width, height]);
  let y = height - margin;

  const header = () => {
    page.drawText(safeText(exam.title).slice(0, 80), {
      x: margin,
      y,
      size: 14,
      font: bold,
    });
    y -= 18;
    page.drawText(
      safeText(
        `${exam.subjectName} · ${new Date(exam.scheduledStartAt).toLocaleString('id-ID')}`,
      ).slice(0, 110),
      { x: margin, y, size: 9, font, color: rgb(0.35, 0.4, 0.5) },
    );
    y -= 14;
    page.drawText(
      `Peserta ${summary.total} · selesai ${summary.submitted} · rata-rata ${summary.averageScore ?? '-'} · ` +
        `tertinggi ${summary.highestScore ?? '-'} · terendah ${summary.lowestScore ?? '-'} · lulus ${summary.passed ?? '-'}`,
      { x: margin, y, size: 9, font },
    );
    y -= 22;
    columns.forEach((column) => {
      page.drawText(column.label, { x: column.x, y, size: 9, font: bold });
    });
    y -= 14;
  };

  header();

  rows.forEach((row, index) => {
    if (y < margin + 24) {
      page = pdf.addPage([width, height]);
      y = height - margin;
      header();
    }
    const values: Record<string, string> = {
      name: clip(safeText(row.studentName), 40),
      nisn: row.nisn ?? '',
      class: row.className ?? '',
      status: STATUS_LABEL[row.status] ?? row.status,
      score: row.score === null ? '' : String(row.score),
      correct: row.correctCount === null ? '' : `${row.correctCount}/${row.totalCount ?? 0}`,
      flags: String(row.integrityFlagCount),
    };
    columns.forEach((column) => {
      page.drawText(values[column.key] ?? '', {
        x: column.x,
        y,
        size: 9,
        font,
      });
    });
    page.drawText(`${index + 1}.`, { x: margin - 20, y, size: 8, font });
    y -= 16;
  });

  return pdf.save();
}
