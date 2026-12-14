import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface ReceiptData {
  schoolName: string;
  receiptNo: string;
  paidAt: string;
  method: string;
  studentName: string;
  nisn: string | null;
  amount: number;
  allocations: { fundName: string; periodKey: string; amount: number }[];
  credit: number;
  note: string | null;
}

const safe = (value: string) => value.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');
const rupiah = (value: number) =>
  `Rp ${value.toLocaleString('id-ID', { maximumFractionDigits: 0 })}`;

/** Kuitansi A5 sederhana; satu halaman, tanpa logo agar tidak bergantung media. */
export async function buildReceiptPdf(data: ReceiptData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([420, 595]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = 550;

  const line = (text: string, size = 10, isBold = false) => {
    page.drawText(safe(text), {
      x: 40,
      y,
      size,
      font: isBold ? bold : font,
      color: rgb(0.1, 0.1, 0.15),
    });
    y -= size + 6;
  };

  line(data.schoolName, 14, true);
  line('KUITANSI PEMBAYARAN', 11, true);
  y -= 4;
  line(`No. ${data.receiptNo}`);
  line(`Tanggal: ${new Date(data.paidAt).toLocaleString('id-ID')}`);
  line(`Metode: ${data.method}`);
  y -= 4;
  line(`Siswa: ${data.studentName}`);
  if (data.nisn) line(`NISN: ${data.nisn}`);
  y -= 4;
  line(`Jumlah diterima: ${rupiah(data.amount)}`, 12, true);
  y -= 6;

  line('Rincian:', 10, true);
  for (const allocation of data.allocations) {
    line(`- ${allocation.fundName} ${allocation.periodKey}: ${rupiah(allocation.amount)}`, 9);
  }
  if (data.credit > 0) line(`- Saldo kredit siswa: ${rupiah(data.credit)}`, 9);
  if (data.note) {
    y -= 4;
    line(`Catatan: ${data.note}`, 9);
  }

  y = 90;
  line('Terima kasih.', 9);
  page.drawText('Tanda tangan penerima: ____________________', {
    x: 40,
    y: 50,
    size: 9,
    font,
    color: rgb(0.3, 0.3, 0.35),
  });

  return pdf.save();
}
