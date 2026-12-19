import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleMinus, Download, GraduationCap, Plus, Printer } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.js';
import { Input } from '@/components/ui/input.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select.js';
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
  exportStudentCredentials,
  importStudents,
  listClasses,
  listStudents,
  studentQrCard,
  studentQrCards,
  type ClassOption,
  type CreatedStudent,
  type ImportReport,
  type StudentRow,
} from './api.js';
import { downloadCsv } from './lib/csv.js';
import { EmptyState } from './components/common/empty-state.js';
import { FormField } from './components/common/form-field.js';
import { PageHeader } from './components/common/page-header.js';
import { StatusBadge } from './components/common/status-badge.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { toast } from 'sonner';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const credentialCsv = (className: string, rows: [string, string, string, string][]) =>
  downloadCsv(
    `kredensial-${className.replaceAll(' ', '-')}-${new Date().toISOString().slice(0, 10)}.csv`,
    ['kelas', 'nama', 'nisn', 'username', 'password'],
    rows.map(([name, nisn, username, password]) => [className, name, nisn, username, password]),
  );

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
        <div className="grid gap-2 sm:flex sm:flex-wrap">
          <Button
            type="button"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => navigator.clipboard?.writeText(text)}
          >
            Salin semua
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() =>
              downloadCsv(
                `kredensial-${student.fullName.replaceAll(' ', '-')}.csv`,
                ['nama', 'username', 'password'],
                lines.map((line) => [
                  line.label,
                  line.credential.username,
                  line.credential.temporaryPassword,
                ]),
              )
            }
          >
            Unduh CSV
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={onClose}
          >
            Tutup
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function CreateStudent({
  onCreated,
  onCancel,
}: {
  onCreated: (student: CreatedStudent) => void;
  onCancel: () => void;
}) {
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
    <form onSubmit={submit} className="grid gap-4">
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
            <Select
              value={gender || 'none'}
              onValueChange={(value) => setGender(value === 'none' ? '' : value)}
            >
              <SelectTrigger id="student-gender" aria-label="Jenis kelamin">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Tidak diisi</SelectItem>
                <SelectItem value="L">Laki-laki</SelectItem>
                <SelectItem value="P">Perempuan</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            label="Kelas"
            htmlFor="student-class"
            hint="Kelas diambil dari tahun ajaran yang terdaftar."
          >
            <Select
              value={classId || 'none'}
              onValueChange={(value) => setClassId(value === 'none' ? '' : value)}
            >
              <SelectTrigger id="student-class" aria-label="Kelas">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Tanpa kelas</SelectItem>
                {classes.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.name} · {option.academic_year_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
            <Select value={relation} onValueChange={setRelation}>
              <SelectTrigger id="guardian-relation" aria-label="Relasi wali">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="wali">Wali</SelectItem>
                <SelectItem value="ayah">Ayah</SelectItem>
                <SelectItem value="ibu">Ibu</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Menyimpan…' : 'Daftarkan'}
            </Button>
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
              Batal
            </Button>
          </div>
    </form>
  );
}

function ImportPanel({
  onReport,
  onCancel,
}: {
  onReport: (report: ImportReport) => void;
  onCancel: () => void;
}) {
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
    <form onSubmit={submit} className="grid gap-4">
      <label className="grid gap-2 text-sm font-medium">
        Berkas CSV
        <Input type="file" accept=".csv,text/csv" onChange={(event) => void pick(event)} />
      </label>
      {fileName && <p className="text-xs text-muted-foreground">{fileName}</p>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !csv}>
          {busy ? 'Mengunggah…' : 'Unggah'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
      </div>
    </form>
  );
}

function ImportResult({ report, onClose }: { report: ImportReport; onClose: () => void }) {
  const created = report.rows.filter((row) => row.status === 'ok');
  const download = () => {
    downloadCsv(
      'kredensial-import.csv',
      ['nama', 'username', 'password', 'username_wali', 'password_wali'],
      created.map((row) => {
        const guardian = row.guardianCredentials?.[0];
        return [
          row.name ?? '',
          row.username ?? '',
          row.temporaryPassword ?? '',
          guardian?.username ?? '',
          guardian?.temporaryPassword ?? '',
        ];
      }),
    );
  };

  return (
    <Card>
      <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <CardTitle className="text-lg">Hasil import</CardTitle>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          <span className="text-xs text-muted-foreground">
            {report.created} dibuat · {report.failed} gagal
          </span>
          {created.length > 0 && (
            <Button type="button" size="sm" className="w-full sm:w-auto" onClick={download}>
              Unduh kredensial
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={onClose}
          >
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedStudent | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportClassId, setExportClassId] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrClassId, setQrClassId] = useState('');
  const [qrBusy, setQrBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const createReturnRef = useRef<HTMLButtonElement | null>(null);
  const importReturnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (search.trim()) params.set('q', search.trim());
    setLoading(true);
    setError('');
    try {
      setRows(await listStudents(params.toString()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  const ensureClasses = async () => {
    if (classes.length > 0) return;
    try {
      setClasses(await listClasses());
    } catch (err) {
      setError(errorText(err));
    }
  };

  const openExport = async () => {
    setExportOpen(true);
    await ensureClasses();
  };

  const openQr = async () => {
    setQrOpen(true);
    await ensureClasses();
  };

  const downloadQr = async () => {
    const target = classes.find((option) => option.id === qrClassId);
    if (!target) return;
    setQrBusy(true);
    setError('');
    try {
      const blob = await studentQrCards(target.id);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setQrOpen(false);
      setQrClassId('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setQrBusy(false);
    }
  };

  const submitExport = async () => {
    const target = classes.find((option) => option.id === exportClassId);
    if (!target) return;
    setExportBusy(true);
    setError('');
    try {
      const result = await exportStudentCredentials(target.id);
      credentialCsv(
        target.name,
        result.rows.map((row) => [
          row.fullName,
          row.nisn ?? '',
          row.username,
          row.temporaryPassword,
        ]),
      );
      toast.success(
        `${result.count} kredensial ${target.name} diunduh; password lama tidak berlaku`,
      );
      setExportOpen(false);
      setExportClassId('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setExportBusy(false);
    }
  };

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
    <div className="grid gap-4">
      <section className="grid min-w-0 gap-4">
        <PageHeader
          title="Siswa"
          description="Pendaftaran siswa, enrollment kelas, kredensial, dan kartu QR."
        >
          {canManage && (
            <>
              <Button
                ref={createReturnRef}
                type="button"
                size="sm"
                onClick={() => setCreateOpen(true)}
              >
                <Plus aria-hidden="true" /> Daftarkan siswa
              </Button>
              <Button
                ref={importReturnRef}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setImportOpen(true)}
              >
                Import CSV
              </Button>
            </>
          )}
        </PageHeader>
        {created && <CredentialList student={created} onClose={() => setCreated(null)} />}
        {report && <ImportResult report={report} onClose={() => setReport(null)} />}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Input
                className="w-full sm:max-w-xs"
                placeholder="Cari nama, NISN, atau username"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => void load()}
              >
                Muat ulang
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => void openQr()}
              >
                <Printer /> Kartu QR kelas
              </Button>
              {canManage && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => void openExport()}
                >
                  <Download /> Unduh kredensial
                </Button>
              )}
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
                {loading && <TableLoadingRows columns={4} label="Memuat siswa…" />}
                {!loading &&
                  rows.map((row) => (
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
                      <StatusBadge
                        tone={row.status === 'active' ? 'success' : 'outline'}
                        icon={
                          row.status === 'active'
                            ? CircleCheck
                            : row.status === 'graduated'
                              ? GraduationCap
                              : CircleMinus
                        }
                      >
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
                {!loading && rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4}>
                      <EmptyState
                        icon={GraduationCap}
                        title="Belum ada siswa"
                        description="Daftarkan siswa lewat tombol Daftarkan siswa atau impor CSV."
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <AlertDialog open={exportOpen} onOpenChange={setExportOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Unduh kredensial kelas?</AlertDialogTitle>
              <AlertDialogDescription>
                Password seluruh siswa aktif di kelas ini akan <strong>direset</strong>, semua sesi
                mereka dicabut, dan CSV hanya bisa diunduh sekali. Siswa yang sedang login harus
                masuk ulang dengan password baru.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-1.5">
              <label htmlFor="export-class" className="text-xs font-semibold text-muted-foreground">
                Kelas
              </label>
              <Select
                value={exportClassId || 'none'}
                onValueChange={(value) => setExportClassId(value === 'none' ? '' : value)}
              >
                <SelectTrigger id="export-class" aria-label="Kelas">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Pilih kelas</SelectItem>
                  {classes.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.name} · {option.academic_year_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <Button
                type="button"
                disabled={!exportClassId || exportBusy}
                onClick={() => void submitExport()}
              >
                {exportBusy ? 'Mereset…' : 'Reset & unduh'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={qrOpen} onOpenChange={setQrOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cetak kartu QR kelas</AlertDialogTitle>
              <AlertDialogDescription>
                Satu PDF berisi kartu seluruh siswa aktif di kelas (8 kartu per halaman A4),
                diurutkan menurut nama. Buka lalu cetak dari browser.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-1.5">
              <label htmlFor="qr-class" className="text-xs font-semibold text-muted-foreground">
                Kelas
              </label>
              <Select
                value={qrClassId || 'none'}
                onValueChange={(value) => setQrClassId(value === 'none' ? '' : value)}
              >
                <SelectTrigger id="qr-class" aria-label="Kelas">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Pilih kelas</SelectItem>
                  {classes.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.name} · {option.academic_year_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <Button
                type="button"
                disabled={!qrClassId || qrBusy}
                onClick={() => void downloadQr()}
              >
                {qrBusy ? 'Menyiapkan…' : 'Buka PDF'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
      {canManage && (
        <>
          <Dialog
            open={createOpen}
            onOpenChange={(open) => {
              if (!open) setCreateOpen(false);
            }}
          >
            <DialogContent
              className="max-h-[92vh] overflow-y-auto sm:max-w-2xl"
              onCloseAutoFocus={(event) => {
                if (createReturnRef.current) {
                  event.preventDefault();
                  createReturnRef.current.focus();
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>Daftarkan siswa</DialogTitle>
                <DialogDescription>
                  Buat akun siswa, enrollment kelas, dan wali opsional. Kredensial sementara
                  hanya tampil sekali.
                </DialogDescription>
              </DialogHeader>
              <CreateStudent
                onCreated={(student) => {
                  setCreateOpen(false);
                  setCreated(student);
                  void load();
                }}
                onCancel={() => setCreateOpen(false)}
              />
            </DialogContent>
          </Dialog>

          <Dialog
            open={importOpen}
            onOpenChange={(open) => {
              if (!open) setImportOpen(false);
            }}
          >
            <DialogContent
              className="max-h-[92vh] overflow-y-auto"
              onCloseAutoFocus={(event) => {
                if (importReturnRef.current) {
                  event.preventDefault();
                  importReturnRef.current.focus();
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>Import CSV</DialogTitle>
                <DialogDescription>
                  Header wajib <code>nama</code>. Opsional: <code>nisn</code>,{' '}
                  <code>kelas</code>, <code>wali_nama</code>, <code>wali_telepon</code>,{' '}
                  <code>wali_relasi</code>. Maks 200 baris, simpan sebagai CSV UTF-8.
                </DialogDescription>
              </DialogHeader>
              <ImportPanel
                onReport={(result) => {
                  setImportOpen(false);
                  setReport(result);
                  void load();
                }}
                onCancel={() => setImportOpen(false)}
              />
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
