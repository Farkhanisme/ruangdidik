const cell = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** Unduh CSV dengan kutip sel; dipakai daftar kredensial sekali pakai. */
export function downloadCsv(filename: string, header: string[], rows: string[][]): void {
  const lines = [header.map(cell).join(','), ...rows.map((row) => row.map(cell).join(','))];
  const url = URL.createObjectURL(
    new Blob([`${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
