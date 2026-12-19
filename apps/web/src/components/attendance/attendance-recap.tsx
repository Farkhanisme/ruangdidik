import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Download, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import {
  AlertDialog,
  AlertDialogAction,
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
import { Textarea } from '@/components/ui/textarea.js';
import { EmptyState } from '@/components/common/empty-state.js';
import { FormField } from '@/components/common/form-field.js';
import { TableLoadingRows } from '@/components/common/table-loading-rows.js';
import { toast } from 'sonner';
import {
  ApiError,
  correctAttendance,
  downloadAttendanceReport,
  getDailyAttendance,
  getMonthlyAttendance,
  listAttendanceMonthLocks,
  listClasses,
  lockAttendanceMonth,
  unlockAttendanceMonth,
  type AttendanceDailyStudent,
  type AttendanceMonthLock,
  type ClassOption,
  type DailyAttendanceReport,
  type MonthlyAttendanceReport,
} from '../../api.js';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS_LABEL: Record<string, string> = {
  present: 'Hadir',
  late: 'Terlambat',
  absent: 'Absen',
  excused: 'Izin',
  sick: 'Sakit',
};

const SOURCE_LABEL: Record<string, string> = {
  qr: 'QR',
  face: 'Wajah',
  manual: 'Manual',
  system: 'Sistem',
  import: 'Impor',
};

type CorrectionStatus = 'present' | 'late' | 'absent' | 'excused' | 'sick';

const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

const statusBadge = (status: string | null) => {
  if (!status) return <Badge variant="outline">Belum tercatat</Badge>;
  const variant =
    status === 'present' ? 'secondary' : status === 'absent' ? 'destructive' : 'outline';
  return <Badge variant={variant}>{STATUS_LABEL[status] ?? status}</Badge>;
};

export function AttendanceRecap({
  canCorrect,
  canManage,
}: {
  canCorrect: boolean;
  canManage: boolean;
}) {
  const [mode, setMode] = useState<'daily' | 'monthly'>('daily');
  const [date, setDate] = useState(localToday);
  const [month, setMonth] = useState(() => localToday().slice(0, 7));
  const [classId, setClassId] = useState('all');
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [daily, setDaily] = useState<DailyAttendanceReport | null>(null);
  const [monthly, setMonthly] = useState<MonthlyAttendanceReport | null>(null);
  const [locks, setLocks] = useState<AttendanceMonthLock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [correctTarget, setCorrectTarget] = useState<AttendanceDailyStudent | null>(null);
  const [correctStatus, setCorrectStatus] = useState<CorrectionStatus>('present');
  const [correctReason, setCorrectReason] = useState('');
  const [correctBusy, setCorrectBusy] = useState(false);
  const [correctError, setCorrectError] = useState('');
  const [lockTarget, setLockTarget] = useState<{ month: string; action: 'lock' | 'unlock' } | null>(
    null,
  );
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState('');
  const correctReturnRef = useRef<HTMLButtonElement | null>(null);
  const lockReturnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    void listClasses()
      .then(setClasses)
      .catch(() => setClasses([]));
  }, []);

  const load = useCallback(async () => {
    if (mode === 'daily' && !date) return;
    if (mode === 'monthly' && !month) return;
    setLoading(true);
    setError('');
    try {
      const selectedClass = classId === 'all' ? undefined : classId;
      const [report, nextLocks] = await Promise.all([
        mode === 'daily'
          ? getDailyAttendance(date, selectedClass)
          : getMonthlyAttendance(month, selectedClass),
        listAttendanceMonthLocks(),
      ]);
      if (mode === 'daily') setDaily(report as DailyAttendanceReport);
      else setMonthly(report as MonthlyAttendanceReport);
      setLocks(nextLocks);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [classId, date, mode, month]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeMonth = mode === 'daily' ? date.slice(0, 7) : month;
  const activeLock = locks.find((row) => row.month === activeMonth);
  const reportValue = mode === 'daily' ? date : month;
  const selectedClassName =
    classId === 'all'
      ? null
      : (classes.find((item) => item.id === classId)?.name ?? 'kelas terpilih');

  const openCorrection = (student: AttendanceDailyStudent, trigger: HTMLButtonElement) => {
    correctReturnRef.current = trigger;
    setCorrectTarget(student);
    setCorrectStatus((student.status as CorrectionStatus | null) ?? 'absent');
    setCorrectReason('');
    setCorrectError('');
  };

  const submitCorrection = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!correctTarget) return;
    setCorrectBusy(true);
    setCorrectError('');
    try {
      await correctAttendance({
        studentId: correctTarget.studentId,
        date: daily?.date ?? date,
        status: correctStatus,
        reason: correctReason.trim(),
      });
      toast.success(`Absensi ${correctTarget.fullName} dikoreksi`);
      setCorrectTarget(null);
      await load();
    } catch (err) {
      setCorrectError(errorText(err));
    } finally {
      setCorrectBusy(false);
    }
  };

  const confirmLock = async () => {
    const target = lockTarget;
    if (!target) return;
    setLockBusy(true);
    setLockError('');
    try {
      if (target.action === 'lock') await lockAttendanceMonth(target.month);
      else await unlockAttendanceMonth(target.month);
      toast.success(
        target.action === 'lock'
          ? `Bulan ${target.month} dikunci`
          : `Bulan ${target.month} dibuka kembali`,
      );
      setLockTarget(null);
      await load();
    } catch (err) {
      setLockError(errorText(err));
    } finally {
      setLockBusy(false);
    }
  };

  const download = async () => {
    setError('');
    try {
      await downloadAttendanceReport(mode, reportValue, classId === 'all' ? undefined : classId);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="grid gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="min-w-0">
        <CardHeader className="flex flex-col gap-3 space-y-0">
          <div>
            <CardTitle className="text-lg">Rekap absensi</CardTitle>
            <CardDescription>
              Lihat rekap harian per kelas atau rekap bulanan per siswa, lalu unduh XLSX.
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1">
              <Button
                type="button"
                size="sm"
                variant={mode === 'daily' ? 'default' : 'ghost'}
                aria-pressed={mode === 'daily'}
                onClick={() => setMode('daily')}
              >
                Harian
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === 'monthly' ? 'default' : 'ghost'}
                aria-pressed={mode === 'monthly'}
                onClick={() => setMode('monthly')}
              >
                Bulanan
              </Button>
            </div>
            {mode === 'daily' ? (
              <Input
                type="date"
                aria-label="Tanggal rekap"
                className="w-full sm:w-44"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            ) : (
              <Input
                type="month"
                aria-label="Bulan rekap"
                className="w-full sm:w-44"
                value={month}
                onChange={(event) => setMonth(event.target.value)}
              />
            )}
            <Select value={classId} onValueChange={setClassId}>
              <SelectTrigger className="w-full sm:w-56" aria-label="Filter kelas">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua kelas</SelectItem>
                {classes.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name} · {item.academic_year_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw aria-hidden="true" /> Muat ulang
            </Button>
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto lg:ml-auto"
              disabled={loading || !reportValue}
              onClick={() => void download()}
            >
              <Download aria-hidden="true" /> Unduh XLSX
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              {mode === 'daily'
                ? (daily?.schoolName ?? 'Memuat sekolah…')
                : (monthly?.schoolName ?? 'Memuat sekolah…')}
            </span>
            <span>·</span>
            {activeLock ? (
              <Badge variant="secondary">Bulan terkunci</Badge>
            ) : (
              <Badge variant="outline">Bulan terbuka</Badge>
            )}
            {canManage && activeMonth && (
              <Button
                ref={lockReturnRef}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setLockError('');
                  setLockTarget({
                    month: activeMonth,
                    action: activeLock ? 'unlock' : 'lock',
                  });
                }}
              >
                {activeLock ? 'Buka kunci bulan' : 'Kunci bulan'}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid gap-4">
          {mode === 'daily' && daily && daily.classes.length > 0 && (
            <div>
              <p className="mb-2 text-xs text-muted-foreground md:hidden">
                Geser tabel untuk melihat semua kolom.
              </p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kelas</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>Hadir</TableHead>
                    <TableHead>Terlambat</TableHead>
                    <TableHead>Absen</TableHead>
                    <TableHead>Izin</TableHead>
                    <TableHead>Sakit</TableHead>
                    <TableHead>Belum tercatat</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {daily.classes.map((row) => (
                    <TableRow key={row.classId}>
                      <TableCell className="font-medium">{row.className}</TableCell>
                      <TableCell>{row.total}</TableCell>
                      <TableCell>{row.present}</TableCell>
                      <TableCell>{row.late}</TableCell>
                      <TableCell>{row.absent}</TableCell>
                      <TableCell>{row.excused}</TableCell>
                      <TableCell>{row.sick}</TableCell>
                      <TableCell>{row.notRecorded}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                {mode === 'daily' ? 'Detail siswa' : 'Rekap per siswa'}
                {selectedClassName ? ` · ${selectedClassName}` : ''}
              </h3>
              {loading && (
                <span role="status" className="text-xs text-muted-foreground">
                  Memuat rekap…
                </span>
              )}
            </div>
            <p className="mb-2 text-xs text-muted-foreground md:hidden">
              Geser tabel untuk melihat semua kolom.
            </p>
            {mode === 'daily' ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Siswa</TableHead>
                    <TableHead>Kelas</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Sumber</TableHead>
                    <TableHead>Jam masuk</TableHead>
                    <TableHead>Catatan</TableHead>
                    {canCorrect && (
                      <TableHead>
                        <span className="sr-only">Aksi</span>
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableLoadingRows columns={canCorrect ? 7 : 6} label="Memuat rekap harian…" />
                  ) : (
                    (daily?.students ?? []).map((student) => (
                      <TableRow key={student.studentId}>
                        <TableCell>
                          <div className="grid gap-0.5">
                            <span className="font-medium">{student.fullName}</span>
                            <span className="text-xs text-muted-foreground">
                              {student.nisn ? `NISN ${student.nisn}` : 'Tanpa NISN'}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>{student.className}</TableCell>
                        <TableCell>{statusBadge(student.status)}</TableCell>
                        <TableCell>
                          {student.source ? (SOURCE_LABEL[student.source] ?? student.source) : '-'}
                        </TableCell>
                        <TableCell>
                          {student.checkInAt
                            ? new Date(student.checkInAt).toLocaleTimeString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '-'}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <span className="block max-w-[260px] whitespace-normal text-xs text-muted-foreground">
                            {student.note || '-'}
                          </span>
                        </TableCell>
                        {canCorrect && (
                          <TableCell>
                            {student.locked || activeLock ? (
                              <span className="block text-right text-xs text-muted-foreground">
                                Terkunci
                              </span>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={(event) => openCorrection(student, event.currentTarget)}
                              >
                                Koreksi
                              </Button>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    ))
                  )}
                  {!loading && (daily?.students.length ?? 0) === 0 && (
                    <TableRow>
                      <TableCell colSpan={canCorrect ? 7 : 6}>
                        <EmptyState
                          icon={CalendarDays}
                          title="Belum ada siswa"
                          description="Belum ada siswa aktif dengan enrollment untuk filter ini."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Siswa</TableHead>
                    <TableHead>Kelas</TableHead>
                    <TableHead>Hadir</TableHead>
                    <TableHead>Terlambat</TableHead>
                    <TableHead>Absen</TableHead>
                    <TableHead>Izin</TableHead>
                    <TableHead>Sakit</TableHead>
                    <TableHead>Total tercatat</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableLoadingRows columns={8} label="Memuat rekap bulanan…" />
                  ) : (
                    (monthly?.students ?? []).map((student) => (
                      <TableRow key={student.studentId}>
                        <TableCell>
                          <div className="grid gap-0.5">
                            <span className="font-medium">{student.fullName}</span>
                            <span className="text-xs text-muted-foreground">
                              {student.nisn ? `NISN ${student.nisn}` : 'Tanpa NISN'}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>{student.className}</TableCell>
                        <TableCell>{student.present}</TableCell>
                        <TableCell>{student.late}</TableCell>
                        <TableCell>{student.absent}</TableCell>
                        <TableCell>{student.excused}</TableCell>
                        <TableCell>{student.sick}</TableCell>
                        <TableCell>{student.recorded}</TableCell>
                      </TableRow>
                    ))
                  )}
                  {!loading && (monthly?.students.length ?? 0) === 0 && (
                    <TableRow>
                      <TableCell colSpan={8}>
                        <EmptyState
                          icon={CalendarDays}
                          title="Belum ada siswa"
                          description="Belum ada siswa aktif dengan enrollment untuk filter ini."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(correctTarget)}
        onOpenChange={(open) => {
          if (!open && !correctBusy) setCorrectTarget(null);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (correctReturnRef.current) {
              event.preventDefault();
              correctReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Koreksi absensi</DialogTitle>
            <DialogDescription>
              {correctTarget?.fullName} · {correctTarget?.className} · {daily?.date ?? date}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCorrection} className="grid gap-4">
            <FormField label="Status" htmlFor="correction-status">
              <Select
                value={correctStatus}
                onValueChange={(value) => setCorrectStatus(value as CorrectionStatus)}
              >
                <SelectTrigger id="correction-status" aria-label="Status absensi">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_LABEL).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Alasan" htmlFor="correction-reason">
              <Textarea
                id="correction-reason"
                value={correctReason}
                onChange={(event) => setCorrectReason(event.target.value)}
                maxLength={500}
                required
              />
            </FormField>
            {correctError && (
              <Alert variant="destructive">
                <AlertDescription>{correctError}</AlertDescription>
              </Alert>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={correctBusy || correctReason.trim().length === 0}>
                {correctBusy ? 'Menyimpan…' : 'Simpan koreksi'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={correctBusy}
                onClick={() => setCorrectTarget(null)}
              >
                Batal
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(lockTarget)}
        onOpenChange={(open) => {
          if (!open && !lockBusy) setLockTarget(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            if (lockReturnRef.current) {
              event.preventDefault();
              lockReturnRef.current.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {lockTarget?.action === 'lock'
                ? `Kunci bulan ${lockTarget?.month}?`
                : `Buka kunci bulan ${lockTarget?.month}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {lockTarget?.action === 'lock'
                ? 'Setelah dikunci, koreksi absensi dan job absent otomatis tidak dapat mengubah bulan ini.'
                : 'Setelah dibuka, koreksi absensi dan job absent dapat berjalan kembali untuk bulan ini.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {lockError && (
            <Alert variant="destructive">
              <AlertDescription>{lockError}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={lockBusy}>Batal</AlertDialogCancel>
            <AlertDialogAction
              disabled={lockBusy}
              onClick={(event) => {
                event.preventDefault();
                void confirmLock();
              }}
            >
              {lockBusy
                ? 'Memproses…'
                : lockTarget?.action === 'lock'
                  ? 'Kunci bulan'
                  : 'Buka kunci'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
