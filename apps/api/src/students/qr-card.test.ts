import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildQrCard, buildQrCardSheet } from './qr-card.js';

const startsWithPdf = (bytes: Uint8Array) =>
  new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';

describe('buildQrCard', () => {
  it('menghasilkan PDF satu halaman dengan QR', async () => {
    const bytes = await buildQrCard({
      schoolName: 'MTs Contoh',
      studentName: 'Ahmad Siswa',
      nisn: '0012345678',
      className: 'VII A',
      qrToken: 'token-rahasia-siswa',
    });

    expect(bytes.length).toBeGreaterThan(2000);
    expect(startsWithPdf(bytes)).toBe(true);
  });

  it('tidak gagal untuk nama non-Latin dan data opsional kosong', async () => {
    const bytes = await buildQrCard({
      schoolName: 'مدرسة نور',
      studentName: 'عائشة',
      qrToken: 'token-lain',
    });

    expect(startsWithPdf(bytes)).toBe(true);
  });
});

describe('buildQrCardSheet', () => {
  it('menata 9 kartu menjadi 2 halaman A4 (8 per halaman)', async () => {
    const cards = Array.from({ length: 9 }, (_, index) => ({
      schoolName: 'MTs Contoh',
      studentName: `Siswa ${index + 1}`,
      nisn: `00123456${index}`,
      className: '7A',
      qrToken: `token-${index}`,
    }));

    const bytes = await buildQrCardSheet(cards);
    expect(startsWithPdf(bytes)).toBe(true);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    const [first] = pdf.getPages();
    expect(first!.getWidth()).toBeCloseTo(595.28, 1);
  });
});
