import ExcelJS from 'exceljs';

type Row = Record<string, unknown>;

export interface FinanceReportExportData {
  from: string | null;
  to: string | null;
  cashBook: { accounts: Row[]; rows: Row[] };
  funds: Row[];
  outstanding: { total: number; rows: Row[] };
  payments: { total: number; count: number; rows: Row[] };
  loans: { totalPrincipal: number; totalOutstanding: number; rows: Row[] };
  balanceSheet: {
    asOf: string | null;
    assets: { total: number; accounts: Row[] };
    liabilities: { total: number; accounts: Row[] };
    equity: { total: number; funds: Row[] };
    balanced: boolean;
    difference: number;
  };
  auditTrail: Row[];
}

const text = (value: unknown) => (value == null ? '' : String(value));
const date = (value: unknown) => (value == null ? '' : String(value).slice(0, 10));
const money = (value: unknown) => Number(value ?? 0);
const json = (value: unknown) => (value == null ? '' : JSON.stringify(value));

export async function buildFinanceReportXlsx(data: FinanceReportExportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const period = `${data.from ?? 'awal'} s.d. ${data.to ?? 'akhir'}`;

  const addTable = (
    name: string,
    title: string,
    headers: string[],
    rows: unknown[][],
    widths: number[],
  ) => {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow([title]);
    sheet.mergeCells(1, 1, 1, headers.length);
    sheet.getRow(1).font = { bold: true, size: 13 };
    sheet.addRow([]);
    sheet.addRow(headers);
    sheet.getRow(3).font = { bold: true };
    headers.forEach((_, index) => {
      sheet.getColumn(index + 1).width = widths[index] ?? 18;
    });
    for (const row of rows) sheet.addRow(row);
    return sheet;
  };

  addTable(
    'Buku Kas',
    `Buku Kas (${period})`,
    ['Tanggal', 'Nomor', 'Keterangan', 'Akun', 'Debit', 'Kredit', 'Saldo'],
    data.cashBook.rows.map((row) => [
      date(row.entry_date),
      text(row.entry_no),
      text(row.description),
      text(row.account_name),
      money(row.debit),
      money(row.credit),
      money(row.balance),
    ]),
    [12, 18, 34, 24, 14, 14, 14],
  );

  addTable(
    'Saldo Dana',
    `Saldo per Komponen Dana (${data.to ?? 'akhir'})`,
    ['Kode', 'Komponen', 'Saldo'],
    [
      ...data.funds.map((row) => [text(row.code), text(row.name), money(row.balance)]),
      ['', 'Total', data.funds.reduce((sum, row) => sum + money(row.balance), 0)],
    ],
    [14, 32, 16],
  );

  addTable(
    'Tunggakan',
    'Tunggakan Siswa',
    ['Siswa', 'NISN', 'Kelas', 'Dana', 'Periode', 'Jatuh tempo', 'Status', 'Sisa'],
    [
      ...data.outstanding.rows.map((row) => [
        text(row.full_name),
        text(row.nisn),
        text(row.class_name),
        text(row.fund_code),
        text(row.period_key),
        date(row.due_date),
        text(row.status),
        money(row.outstanding),
      ]),
      ['Total', '', '', '', '', '', '', data.outstanding.total],
    ],
    [28, 16, 12, 14, 14, 12, 12, 14],
  );

  addTable(
    'Rekap Pembayaran',
    `Rekap Pembayaran (${period})`,
    ['Tanggal', 'Metode', 'Jumlah transaksi', 'Total'],
    [
      ...data.payments.rows.map((row) => [
        date(row.day),
        text(row.method),
        money(row.count),
        money(row.total),
      ]),
      ['Total', '', data.payments.count, data.payments.total],
    ],
    [14, 16, 18, 16],
  );

  addTable(
    'Pinjaman',
    'Pinjaman Antar-Dana',
    [
      'Dana pemberi',
      'Dana penerima',
      'Pokok',
      'Sisa',
      'Mulai',
      'Jatuh tempo',
      'Status',
      'Tujuan',
      'Disetujui oleh',
    ],
    [
      ...data.loans.rows.map((row) => [
        `${text(row.from_fund_code)} - ${text(row.from_fund_name)}`,
        `${text(row.to_fund_code)} - ${text(row.to_fund_name)}`,
        money(row.principal_amount),
        money(row.outstanding_amount),
        date(row.start_date),
        date(row.due_date),
        text(row.status),
        text(row.purpose),
        text(row.approved_by_name),
      ]),
      ['Total', '', data.loans.totalPrincipal, data.loans.totalOutstanding, '', '', '', '', ''],
    ],
    [24, 24, 16, 16, 12, 12, 12, 30, 24],
  );

  addTable(
    'Neraca',
    `Neraca per ${data.balanceSheet.asOf ?? 'akhir'}`,
    ['Kelompok', 'Kode', 'Nama', 'Saldo'],
    [
      ...data.balanceSheet.assets.accounts.map((row) => [
        'Aset',
        text(row.code),
        text(row.name),
        money(row.balance),
      ]),
      ['Aset', '', 'Total aset', data.balanceSheet.assets.total],
      ...data.balanceSheet.liabilities.accounts.map((row) => [
        'Liabilitas',
        text(row.code),
        text(row.name),
        money(row.balance),
      ]),
      ['Liabilitas', '', 'Total liabilitas', data.balanceSheet.liabilities.total],
      ...data.balanceSheet.equity.funds.map((row) => [
        'Ekuitas',
        text(row.code),
        text(row.name),
        money(row.balance),
      ]),
      ['Ekuitas', '', 'Total ekuitas', data.balanceSheet.equity.total],
      [
        'Selisih',
        '',
        data.balanceSheet.balanced ? 'Seimbang' : 'Tidak seimbang',
        data.balanceSheet.difference,
      ],
    ],
    [16, 24, 32, 18],
  );

  addTable(
    'Audit Trail',
    `Audit Trail Keuangan (${period})`,
    ['Waktu', 'Pelaku', 'Aksi', 'Entitas', 'ID entitas', 'Detail'],
    data.auditTrail.map((row) => [
      text(row.created_at),
      text(row.actor_name),
      text(row.action),
      text(row.entity_type),
      text(row.entity_id),
      json(row.after ?? row.before),
    ]),
    [24, 26, 30, 18, 38, 56],
  );

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
