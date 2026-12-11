import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';

export interface QrCardInput {
  schoolName: string;
  studentName: string;
  nisn?: string | null;
  className?: string | null;
  qrToken: string;
}

/** Font standar PDF hanya WinAnsi; ganti karakter lain agar tidak melempar error. */
const safeText = (value: string) => value.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');

const CARD_WIDTH = 242; // ±85 mm
const CARD_HEIGHT = 153; // ±54 mm

/**
 * Kartu siswa ukuran kartu nama (85×54 mm) berisi QR token, bukan NISN:
 * pemindai memetakan token ke siswa, jadi kartu yang tersebar tidak membocorkan NISN.
 */
export async function buildQrCard(input: QrCardInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([CARD_WIDTH, CARD_HEIGHT]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const qrPng = await QRCode.toBuffer(input.qrToken, { type: 'png', width: 300, margin: 1 });
  const qr = await pdf.embedPng(qrPng);
  const qrSize = 96;

  page.drawRectangle({
    x: 0,
    y: 0,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    borderColor: rgb(0.15, 0.25, 0.45),
    borderWidth: 1,
  });
  page.drawRectangle({
    x: 0,
    y: CARD_HEIGHT - 30,
    width: CARD_WIDTH,
    height: 30,
    color: rgb(0.15, 0.25, 0.45),
  });

  page.drawText(safeText(input.schoolName).slice(0, 48), {
    x: 10,
    y: CARD_HEIGHT - 20,
    size: 10,
    font: bold,
    color: rgb(1, 1, 1),
  });

  page.drawText('KARTU SISWA', {
    x: 10,
    y: CARD_HEIGHT - 44,
    size: 8,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  page.drawText(safeText(input.studentName).slice(0, 30), {
    x: 10,
    y: CARD_HEIGHT - 64,
    size: 13,
    font: bold,
  });

  const details = [
    input.nisn ? `NISN ${safeText(input.nisn)}` : null,
    input.className ? `Kelas ${safeText(input.className)}` : null,
  ].filter(Boolean);

  details.forEach((line, index) => {
    page.drawText(line!, {
      x: 10,
      y: CARD_HEIGHT - 82 - index * 13,
      size: 9,
      font,
      color: rgb(0.2, 0.2, 0.25),
    });
  });

  page.drawText('Pindai saat absensi/ujian', {
    x: 10,
    y: 14,
    size: 7,
    font,
    color: rgb(0.45, 0.5, 0.58),
  });

  page.drawImage(qr, {
    x: CARD_WIDTH - qrSize - 12,
    y: (CARD_HEIGHT - qrSize) / 2 - 6,
    width: qrSize,
    height: qrSize,
  });

  return pdf.save();
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const COLUMNS = 2;
const ROWS = 4;
const GAP = 8;

/** Cetak massal: 8 kartu per halaman A4 (2 kolom × 4 baris), urut nama. */
export async function buildQrCardSheet(cards: QrCardInput[]): Promise<Uint8Array> {
  if (cards.length === 0) throw new Error('Tidak ada kartu untuk dicetak');

  const sheet = await PDFDocument.create();
  const marginX = (A4_WIDTH - (COLUMNS * CARD_WIDTH + (COLUMNS - 1) * GAP)) / 2;
  const marginY = (A4_HEIGHT - (ROWS * CARD_HEIGHT + (ROWS - 1) * GAP)) / 2;

  let page: ReturnType<typeof sheet.addPage> | null = null;
  for (const [index, card] of cards.entries()) {
    if (index % (COLUMNS * ROWS) === 0) page = sheet.addPage([A4_WIDTH, A4_HEIGHT]);
    const [embedded] = await sheet.embedPdf(await buildQrCard(card), [0]);
    const slot = index % (COLUMNS * ROWS);
    const column = slot % COLUMNS;
    const row = Math.floor(slot / COLUMNS);
    page!.drawPage(embedded!, {
      x: marginX + column * (CARD_WIDTH + GAP),
      y: A4_HEIGHT - marginY - CARD_HEIGHT - row * (CARD_HEIGHT + GAP),
    });
  }
  return sheet.save();
}
