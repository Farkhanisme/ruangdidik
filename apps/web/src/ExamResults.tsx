import { useCallback, useEffect, useState } from 'react';
import {
  AlarmClock,
  Ban,
  CircleCheck,
  ClipboardList,
  Clock,
  Download,
  Flag,
  Mail,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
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
import { Button } from '@/components/ui/button.js';
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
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
  bulkStartExam,
  downloadExamResults,
  extendExamParticipant,
  forceSubmitParticipant,
  getExamMonitor,
  getExamResults,
  releaseExamResults,
  type ExamMonitor,
  type ExamResults,
  type MonitorParticipant,
} from './api.js';
import { EmptyState } from './components/common/empty-state.js';
import { StatusBadge, type StatusTone } from './components/common/status-badge.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { toast } from 'sonner';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS_LABEL: Record<string, string> = {
  invited: 'Diundang',
  started: 'Mengerjakan',
  submitted: 'Selesai',
  expired: 'Kedaluwarsa',
  void: 'Dibatalkan',
};

const STATUS_TONE: Record<string, StatusTone> = {
  invited: 'outline',
  started: 'warning',
  submitted: 'success',
  expired: 'danger',
  void: 'neutral',
};

const STATUS_ICON: Record<string, LucideIcon> = {
  invited: Mail,
  started: Clock,
  submitted: CircleCheck,
  expired: AlarmClock,
  void: Ban,
};

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export function ExamResultsDialog({
  examId,
  examTitle,
  canManage,
  canPublish,
  onClose,
}: {
  examId: string;
  examTitle: string;
  canManage: boolean;
  canPublish: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'results' | 'monitor'>('results');
  const [results, setResults] = useState<ExamResults | null>(null);
  const [monitor, setMonitor] = useState<ExamMonitor | null>(null);
  const [resultsLoading, setResultsLoading] = useState(true);
  const [monitorLoading, setMonitorLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [extendTarget, setExtendTarget] = useState<MonitorParticipant | null>(null);
  const [extraMinutes, setExtraMinutes] = useState('10');
  const [reason, setReason] = useState('');
  const [forceTarget, setForceTarget] = useState<MonitorParticipant | null>(null);
  const [bulkClassId, setBulkClassId] = useState('');
  const [bulkTarget, setBulkTarget] = useState<{ id: string; name: string } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const loadResults = useCallback(async () => {
    setError('');
    try {
      setResults(await getExamResults(examId));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setResultsLoading(false);
    }
  }, [examId]);

  const loadMonitor = useCallback(async () => {
    setError('');
    try {
      setMonitor(await getExamMonitor(examId));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setMonitorLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    if (tab === 'results') {
      setResultsLoading(true);
      void loadResults();
    } else {
      setMonitorLoading(true);
      void loadMonitor();
    }
  }, [tab, loadResults, loadMonitor]);

  useEffect(() => {
    if (tab !== 'monitor') return;
    const timer = setInterval(() => void loadMonitor(), 10_000);
    return () => clearInterval(timer);
  }, [tab, loadMonitor]);

  const release = async () => {
    setBusy(true);
    try {
      const result = await releaseExamResults(examId);
      toast.success(result.idempotent ? 'Hasil sudah dirilis sebelumnya' : 'Hasil dirilis');
      await loadResults();
      await loadMonitor();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const extend = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!extendTarget) return;
    setBusy(true);
    try {
      await extendExamParticipant(examId, extendTarget.participantId, Number(extraMinutes), reason);
      toast.success(`Waktu ${extendTarget.studentName} ditambah ${extraMinutes} menit`);
      setExtendTarget(null);
      setReason('');
      await loadMonitor();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const bulkStart = async () => {
    const target = bulkTarget;
    if (!target) return;
    setBulkTarget(null);
    setBulkBusy(true);
    try {
      const result = await bulkStartExam(examId, target.id);
      toast.success(
        `${target.name}: ${result.started} mulai, ${result.alreadyStarted} sudah berjalan`,
      );
      setBulkClassId('');
      await loadMonitor();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBulkBusy(false);
    }
  };

  const forceSubmit = async () => {
    const target = forceTarget;
    if (!target) return;
    setForceTarget(null);
    setBusy(true);
    try {
      const result = await forceSubmitParticipant(examId, target.participantId);
      toast.success(
        result.alreadySubmitted
          ? 'Peserta sudah mengumpulkan'
          : `Dikumpulkan paksa; skor ${result.score}`,
      );
      await loadMonitor();
      await loadResults();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle>{examTitle}</DialogTitle>
        <DialogDescription>Hasil dan monitor peserta ujian.</DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={tab === 'results' ? 'default' : 'outline'}
          onClick={() => setTab('results')}
        >
          Hasil
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === 'monitor' ? 'default' : 'outline'}
          onClick={() => setTab('monitor')}
        >
          Monitor
        </Button>
        <span className="flex-1" />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => (tab === 'results' ? void loadResults() : void loadMonitor())}
        >
          <RefreshCw /> Muat ulang
        </Button>
        {tab === 'results' && (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void downloadExamResults(examId, 'xlsx')}
            >
              <Download /> XLSX
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void downloadExamResults(examId, 'pdf')}
            >
              <Download /> PDF
            </Button>
            {canPublish && (
              <Button type="button" size="sm" disabled={busy} onClick={() => void release()}>
                Rilis hasil
              </Button>
            )}
          </>
        )}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {tab === 'results' && resultsLoading && (
        <Table>
          <TableBody>
            <TableLoadingRows columns={7} label="Memuat hasil ujian…" />
          </TableBody>
        </Table>
      )}

      {tab === 'results' && !resultsLoading && results && (
        <div className="grid gap-4">
          <div className="grid gap-2 text-sm sm:grid-cols-3">
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Peserta</div>
              <div className="text-lg font-semibold">{results.summary.total}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Selesai</div>
              <div className="text-lg font-semibold">{results.summary.submitted}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Rata-rata</div>
              <div className="text-lg font-semibold">{results.summary.averageScore ?? '—'}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Tertinggi / terendah</div>
              <div className="text-lg font-semibold">
                {results.summary.highestScore ?? '—'} / {results.summary.lowestScore ?? '—'}
              </div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Lulus</div>
              <div className="text-lg font-semibold">{results.summary.passed ?? '—'}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Flag integritas</div>
              <div className="text-lg font-semibold">{results.summary.integrityFlags}</div>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nama</TableHead>
                <TableHead>Kelas</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Skor</TableHead>
                <TableHead>Benar</TableHead>
                <TableHead>Dikirim</TableHead>
                <TableHead>Flag</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.rows.map((row) => (
                <TableRow key={row.participantId}>
                  <TableCell>
                    <div className="grid gap-0.5">
                      <span>{row.studentName}</span>
                      <span className="text-xs text-muted-foreground">{row.nisn ?? '—'}</span>
                    </div>
                  </TableCell>
                  <TableCell>{row.className ?? '—'}</TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={STATUS_TONE[row.status] ?? 'outline'}
                      icon={STATUS_ICON[row.status] ?? Mail}
                    >
                      {STATUS_LABEL[row.status] ?? row.status}
                    </StatusBadge>
                  </TableCell>
                  <TableCell>{row.score ?? '—'}</TableCell>
                  <TableCell>
                    {row.correctCount ?? '—'}/{row.totalCount ?? '—'}
                  </TableCell>
                  <TableCell className="text-xs">{formatDate(row.submittedAt)}</TableCell>
                  <TableCell>{row.integrityFlagCount}</TableCell>
                </TableRow>
              ))}
              {results.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7}>
                    <EmptyState
                      icon={ClipboardList}
                      title="Belum ada peserta"
                      description="Peserta akan muncul setelah siswa diundang atau mulai mengerjakan."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {tab === 'monitor' && monitorLoading && (
        <Table>
          <TableBody>
            <TableLoadingRows columns={8} label="Memuat monitor ujian…" />
          </TableBody>
        </Table>
      )}

      {tab === 'monitor' && !monitorLoading && monitor && (
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2 text-sm">
            <StatusBadge tone="outline" icon={ClipboardList}>
              Total {monitor.summary.total}
            </StatusBadge>
            <StatusBadge tone="warning" icon={Clock}>
              Mengerjakan {monitor.summary.started}
            </StatusBadge>
            <StatusBadge tone="success" icon={CircleCheck}>
              Selesai {monitor.summary.submitted}
            </StatusBadge>
            <StatusBadge tone="danger" icon={Flag}>
              Flag {monitor.summary.flags}
            </StatusBadge>
            <span className="text-xs text-muted-foreground">
              Server: {formatDate(monitor.serverNow)} · diperbarui otomatis tiap 10 dtk
            </span>
            {canManage && monitor.classes.length > 0 && (
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <Select
                  value={bulkClassId || 'none'}
                  onValueChange={(value) => setBulkClassId(value === 'none' ? '' : value)}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-44"
                    aria-label="Kelas untuk mulai serentak"
                  >
                    <SelectValue placeholder="Pilih kelas" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih kelas</SelectItem>
                    {monitor.classes.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  className="w-full sm:w-auto"
                  disabled={!bulkClassId || bulkBusy}
                  onClick={() => {
                    const target = monitor.classes.find((row) => row.id === bulkClassId);
                    if (target) setBulkTarget(target);
                  }}
                >
                  Mulai kelas
                </Button>
              </div>
            )}
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nama</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>Ragu</TableHead>
                <TableHead>Flag</TableHead>
                <TableHead>Terakhir terlihat</TableHead>
                <TableHead>Batas waktu</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {monitor.participants.map((row) => (
                <TableRow key={row.participantId}>
                  <TableCell>
                    <div className="grid gap-0.5">
                      <span>{row.studentName}</span>
                      <span className="text-xs text-muted-foreground">{row.className ?? '—'}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={STATUS_TONE[row.status] ?? 'outline'}
                      icon={STATUS_ICON[row.status] ?? Mail}
                    >
                      {STATUS_LABEL[row.status] ?? row.status}
                    </StatusBadge>
                  </TableCell>
                  <TableCell>{row.answered} soal</TableCell>
                  <TableCell>{row.flagged}</TableCell>
                  <TableCell>{row.integrityFlags}</TableCell>
                  <TableCell className="text-xs">{formatDate(row.lastSeenAt)}</TableCell>
                  <TableCell className="text-xs">{formatDate(row.serverDeadlineAt)}</TableCell>
                  <TableCell>
                    {canManage && row.status === 'started' && (
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setExtendTarget(row);
                            setExtraMinutes('10');
                          }}
                        >
                          Perpanjang
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setForceTarget(row)}
                        >
                          Submit paksa
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {monitor.participants.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8}>
                    <EmptyState
                      icon={ClipboardList}
                      title="Belum ada peserta"
                      description="Peserta yang mulai mengerjakan akan tampil di monitor ini."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Tutup
        </Button>
      </DialogFooter>

      <AlertDialog
        open={Boolean(extendTarget)}
        onOpenChange={(open) => {
          if (!open) setExtendTarget(null);
        }}
      >
        <AlertDialogContent>
          <form onSubmit={extend} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Perpanjang waktu {extendTarget?.studentName}</AlertDialogTitle>
              <AlertDialogDescription>
                Tambahan waktu berlaku di server dan menimpa deadline peserta.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label
                  htmlFor="extend-minutes"
                  className="text-xs font-semibold text-muted-foreground"
                >
                  Tambahan menit
                </label>
                <Input
                  id="extend-minutes"
                  type="number"
                  min={1}
                  max={120}
                  value={extraMinutes}
                  onChange={(event) => setExtraMinutes(event.target.value)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <label
                  htmlFor="extend-reason"
                  className="text-xs font-semibold text-muted-foreground"
                >
                  Alasan
                </label>
                <Input
                  id="extend-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                />
              </div>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Batal</AlertDialogCancel>
              <Button type="submit" disabled={busy}>
                Simpan
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(bulkTarget)}
        onOpenChange={(open) => {
          if (!open) setBulkTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mulai ujian kelas {bulkTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Semua peserta yang belum mulai akan berjalan dengan batas waktu yang sama. Peserta
              yang sudah mulai tidak diperpanjang. Gunakan hanya saat ujian akan dimulai.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void bulkStart()}>Mulai</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(forceTarget)}
        onOpenChange={(open) => {
          if (!open) setForceTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Kumpulkan paksa {forceTarget?.studentName}?</AlertDialogTitle>
            <AlertDialogDescription>
              Jawaban yang tersimpan akan dinilai sekarang. Peserta tidak bisa melanjutkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void forceSubmit()}>Kumpulkan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  );
}
