import { describe, expect, it } from 'vitest';
import { buildQrCard } from './qr-card.js';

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
