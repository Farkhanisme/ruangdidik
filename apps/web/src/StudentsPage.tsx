import { useCallback, useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Input } from '@/components/ui/input.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table.js';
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
import { selectClass } from './lib/ui.js';
import { EmptyState } from './components/common/empty-state.js';
import { FormField } from './components/common/form-field.js';
import { PageHeader } from './components/common/page-header.js';
import { StatusBadge } from './components/common/status-badge.js';
import { toast } from 'sonner';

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
    <Card className="border-warn/60 bg-warn/10">
      <CardHeader>
        <CardTitle className="text-base">
          {student.fullName} — kredensial hanya tampil sekali
        </CardTitle>
        <CardDescription>
          Serahkan ke siswa/wali; mereka wajib mengganti password saat login pertama.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid gap-2">
          {lines.map((line) => (
            <p key={line.credential.username} className="text-sm">
              <span className="text-xs text-muted-foreground">{line.label}</span>
              <br />
              <code>{line.credential.username}</code> ·{' '}
              <code>{line.credential.temporaryPassword}</code>
            </p>
          ))}
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={() => navigator.clipboard?.writeText(text)}>
            Salin semua
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </CardContent>
    </Card>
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
      toast.success(`${created.fullName} terdaftar; kredensial tampil sekali`);
      onCreated(created);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Daftarkan siswa</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <FormField label="Nama lengkap" htmlFor="student-name">
            <Input
              id="student-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          </FormField>
          <FormField label="NISN (opsional)" htmlFor="student-nisn">
            <Input id="student-nisn" value={nisn} onChange={(e) => setNisn(e.target.value)} />
          </FormField>
          <FormField label="Jenis kelamin" htmlFor="student-gender">
            <select
              id="student-gender"
              className={selectClass}
              value={gender}
              onChange={(e) => setGender(e.target.value)}
            >
              <option value="">—</option>
              <option value="L">Laki-laki</option>
              <option value="P">Perempuan</option>
            </select>
          </FormField>
          <FormField
            label="Kelas"
            htmlFor="student-class"
            hint="Kelas diambil dari tahun ajaran yang terdaftar."
          >
            <select
              id="student-class"
              className={selectClass}
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
            >
              <option value="">Tanpa kelas</option>
              {classes.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} · {option.academic_year_name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Nama wali (opsional)" htmlFor="guardian-name">
            <Input
              id="guardian-name"
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
            />
          </FormField>
          <FormField label="Telepon wali" htmlFor="guardian-phone">
            <Input
              id="guardian-phone"
              value={guardianPhone}
              onChange={(e) => setGuardianPhone(e.target.value)}
            />
          </FormField>
          <FormField label="Relasi wali" htmlFor="guardian-relation">
            <select
              id="guardian-relation"
              className={selectClass}
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
            >
              <option value="wali">Wali</option>
              <option value="ayah">Ayah</option>
              <option value="ibu">Ibu</option>
            </select>
          </FormField>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Daftarkan'}
          </Button>
        </CardContent>
      </Card>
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
      const report = await importStudents(csv);
      toast.success(`Import selesai: ${report.created} dibuat, ${report.failed} gagal`);
      onReport(report);
      setFileName('');
      setCsv('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Import CSV</CardTitle>
          <CardDescription>
            Header wajib <code>nama</code>. Opsional: <code>nisn</code>, <code>kelas</code>,{' '}
            <code>wali_nama</code>, <code>wali_telepon</code>, <code>wali_relasi</code>. Maks 200
            baris, simpan sebagai CSV UTF-8.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <Input type="file" accept=".csv,text/csv" onChange={(event) => void pick(event)} />
          {fileName && <p className="text-xs text-muted-foreground">{fileName}</p>}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={busy || !csv}>
            {busy ? 'Mengunggah…' : 'Unggah'}
          </Button>
        </CardContent>
      </Card>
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
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <CardTitle className="text-lg">Hasil import</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {report.created} dibuat · {report.failed} gagal
          </span>
          {created.length > 0 && (
            <Button type="button" size="sm" onClick={download}>
              Unduh kredensial
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Baris</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Keterangan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map((row) => (
              <TableRow key={row.line}>
                <TableCell>{row.line}</TableCell>
                <TableCell>
                  <Badge variant={row.status === 'ok' ? 'secondary' : 'destructive'}>
                    {row.status === 'ok' ? 'Berhasil' : 'Gagal'}
                  </Badge>
                </TableCell>
                <TableCell>
                  {row.status === 'ok' ? (
                    <code>{row.username}</code>
                  ) : (
                    <span className="text-xs text-destructive">
                      {row.code}: {row.message}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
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
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_336px]">
      <section className="grid min-w-0 gap-4">
        <PageHeader
          title="Siswa"
          description="Pendaftaran siswa, enrollment kelas, kredensial, dan kartu QR."
        />
        {created && <CredentialList student={created} onClose={() => setCreated(null)} />}
        {report && <ImportResult report={report} onClose={() => setReport(null)} />}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex flex-wrap gap-2">
              <Input
                className="max-w-xs"
                placeholder="Cari nama, NISN, atau username"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={() => void load()}>
                Muat ulang
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-xs text-muted-foreground md:hidden">
              Geser tabel untuk melihat semua kolom.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Siswa</TableHead>
                  <TableHead>Kelas</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="grid gap-0.5">
                        <span>{row.full_name}</span>
                        <span className="text-xs text-muted-foreground">
                          {row.nisn ? `NISN ${row.nisn} · ` : ''}
                          {row.username}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>{row.class_name ?? '—'}</TableCell>
                    <TableCell>
                      <StatusBadge tone={row.status === 'active' ? 'success' : 'outline'}>
                        {STATUS[row.status] ?? row.status}
                      </StatusBadge>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void openCard(row)}
                        >
                          Kartu QR
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4}>
                      <EmptyState
                        icon={GraduationCap}
                        title="Belum ada siswa"
                        description="Daftarkan siswa lewat panel di samping atau impor CSV."
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>
      {canManage && (
        <aside className="grid min-w-0 gap-4">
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
