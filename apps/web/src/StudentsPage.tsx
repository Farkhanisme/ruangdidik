import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  createStudent,
  importStudents,
  listClasses,
  listStudents,
  studentQrCard,
  type ClassOption,
  type CreatedStudent,
  type ImportReport,
  type StudentRow,
} from './api.js';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS: Record<string, string> = {
  active: 'Aktif',
  inactive: 'Nonaktif',
  graduated: 'Lulus',
};

function CredentialList({ student, onClose }: { student: CreatedStudent; onClose: () => void }) {
  const lines = [
    { label: 'Akun siswa', credential: student.credentials },
    ...student.guardians
      .filter((guardian) => guardian.credentials)
      .map((guardian) => ({
        label: `Wali ${guardian.fullName}`,
        credential: guardian.credentials!,
      })),
  ];
  const text = lines
    .map(
      (line) => `${line.label}: ${line.credential.username} / ${line.credential.temporaryPassword}`,
    )
    .join('\n');

  return (
    <div className="credential">
      <div>
        <strong>{student.fullName} — kredensial hanya tampil sekali</strong>
        {lines.map((line) => (
          <p key={line.credential.username}>
            <span className="muted small">{line.label}</span>
            <br />
            <code>{line.credential.username}</code> ·{' '}
            <code>{line.credential.temporaryPassword}</code>
          </p>
        ))}
      </div>
      <div className="row">
        <button type="button" onClick={() => navigator.clipboard?.writeText(text)}>
          Salin semua
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          Tutup
        </button>
      </div>
    </div>
  );
}

function CreateStudent({ onCreated }: { onCreated: (student: CreatedStudent) => void }) {
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [fullName, setFullName] = useState('');
  const [nisn, setNisn] = useState('');
  const [gender, setGender] = useState('');
  const [classId, setClassId] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [relation, setRelation] = useState('wali');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void listClasses()
      .then(setClasses)
      .catch(() => setClasses([]));
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const created = await createStudent({
        fullName: fullName.trim(),
        ...(nisn.trim() ? { nisn: nisn.trim() } : {}),
        ...(gender ? { gender: gender as 'L' | 'P' } : {}),
        ...(classId ? { classId } : {}),
        ...(guardianName.trim()
          ? {
              guardians: [
                {
                  relation,
                  fullName: guardianName.trim(),
                  ...(guardianPhone.trim() ? { phone: guardianPhone.trim() } : {}),
                },
              ],
            }
          : {}),
      });
      setFullName('');
      setNisn('');
      setGender('');
      setClassId('');
      setGuardianName('');
      setGuardianPhone('');
      setRelation('wali');
      onCreated(created);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>Daftarkan siswa</h2>
      <label>
        Nama lengkap
        <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
      </label>
      <label>
        NISN (opsional)
        <input value={nisn} onChange={(e) => setNisn(e.target.value)} />
      </label>
      <label>
        Jenis kelamin
        <select value={gender} onChange={(e) => setGender(e.target.value)}>
          <option value="">—</option>
          <option value="L">Laki-laki</option>
          <option value="P">Perempuan</option>
        </select>
      </label>
      <label>
        Kelas (tahun ajaran aktif)
        <select value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">Tanpa kelas</option>
          {classes.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name} · {option.academic_year_name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Nama wali (opsional)
        <input value={guardianName} onChange={(e) => setGuardianName(e.target.value)} />
      </label>
      <label>
        Telepon wali
        <input value={guardianPhone} onChange={(e) => setGuardianPhone(e.target.value)} />
      </label>
      <label>
        Relasi wali
        <select value={relation} onChange={(e) => setRelation(e.target.value)}>
          <option value="wali">Wali</option>
          <option value="ayah">Ayah</option>
          <option value="ibu">Ibu</option>
        </select>
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Menyimpan…' : 'Daftarkan'}
      </button>
    </form>
  );
}

const csvCell = (value: string) => `"${value.replaceAll('"', '""')}"`;

function ImportPanel({ onReport }: { onReport: (report: ImportReport) => void }) {
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const pick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
    setError('');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!csv.trim()) {
      setError('Pilih file CSV dulu');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onReport(await importStudents(csv));
      setFileName('');
      setCsv('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>Import CSV</h2>
      <p className="muted small">
        Header wajib <code>nama</code>. Kolom opsional: <code>nisn</code>, <code>kelas</code>,{' '}
        <code>wali_nama</code>, <code>wali_telepon</code>, <code>wali_relasi</code>. Maks 200 baris,
        simpan sebagai CSV UTF-8.
      </p>
      <input type="file" accept=".csv,text/csv" onChange={(event) => void pick(event)} />
      {fileName && <p className="muted small">{fileName}</p>}
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy || !csv}>
        {busy ? 'Mengunggah…' : 'Unggah'}
      </button>
    </form>
  );
}

function ImportResult({ report, onClose }: { report: ImportReport; onClose: () => void }) {
  const created = report.rows.filter((row) => row.status === 'ok');
  const download = () => {
    const lines = ['nama,username,password,username_wali,password_wali'];
    for (const row of created) {
      const guardian = row.guardianCredentials?.[0];
      lines.push(
        [
          csvCell(row.name ?? ''),
          csvCell(row.username ?? ''),
          csvCell(row.temporaryPassword ?? ''),
          csvCell(guardian?.username ?? ''),
          csvCell(guardian?.temporaryPassword ?? ''),
        ].join(','),
      );
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'kredensial-import.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="card">
      <div className="row space">
        <h2>Hasil import</h2>
        <div className="row">
          <span className="muted small">
            {report.created} dibuat · {report.failed} gagal
          </span>
          {created.length > 0 && (
            <button type="button" onClick={download}>
              Unduh kredensial
            </button>
          )}
          <button type="button" className="ghost" onClick={onClose}>
            Tutup
          </button>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Baris</th>
            <th>Status</th>
            <th>Keterangan</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <tr key={row.line}>
              <td>{row.line}</td>
              <td>{row.status === 'ok' ? 'Berhasil' : 'Gagal'}</td>
              <td>
                {row.status === 'ok' ? (
                  <code>{row.username}</code>
                ) : (
                  <span className="error small">
                    {row.code}: {row.message}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StudentsPage({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedStudent | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (search.trim()) params.set('q', search.trim());
    try {
      setRows(await listStudents(params.toString()));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCard = async (row: StudentRow) => {
    try {
      const blob = await studentQrCard(row.id);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="layout">
      <section className="wide">
        <h1>Siswa</h1>
        {created && <CredentialList student={created} onClose={() => setCreated(null)} />}
        {report && <ImportResult report={report} onClose={() => setReport(null)} />}
        {error && <p className="error">{error}</p>}
        <div className="card">
          <div className="row">
            <input
              placeholder="Cari nama, NISN, atau username"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="button" onClick={() => void load()}>
              Muat ulang
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Nama</th>
                <th>NISN</th>
                <th>Kelas</th>
                <th>Akun</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.full_name}</td>
                  <td>{row.nisn ?? '—'}</td>
                  <td>{row.class_name ?? '—'}</td>
                  <td>
                    <code>{row.username}</code>
                  </td>
                  <td>{STATUS[row.status] ?? row.status}</td>
                  <td>
                    <button type="button" className="ghost" onClick={() => void openCard(row)}>
                      Kartu QR
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    Belum ada siswa.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {canManage && (
        <aside>
          <CreateStudent
            onCreated={(student) => {
              setCreated(student);
              void load();
            }}
          />
          <ImportPanel
            onReport={(result) => {
              setReport(result);
              void load();
            }}
          />
        </aside>
      )}
    </div>
  );
}
