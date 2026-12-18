import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CalendarClock,
  CircleCheck,
  CircleDashed,
  ClipboardList,
  Clock,
  Plus,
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
import { Card, CardContent, CardHeader } from '@/components/ui/card.js';
import {
  Dialog,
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
import { Textarea } from '@/components/ui/textarea.js';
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
  createExam,
  getExam,
  listAcademicYears,
  listClasses,
  listExams,
  listQuestions,
  listSubjects,
  listTerms,
  publishExam,
  rescheduleDraftExams,
  setExamClasses,
  setExamQuestions,
  type AcademicYear,
  type ClassOption,
  type ExamDetail,
  type ExamRow,
  type PublishResult,
  type QuestionRow,
  type Subject,
  type Term,
} from './api.js';
import { ExamResultsDialog } from './ExamResults.js';
import { EmptyState } from './components/common/empty-state.js';
import { PageHeader } from './components/common/page-header.js';
import { StatusBadge, type StatusTone } from './components/common/status-badge.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { toast } from 'sonner';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  published: 'Terbit',
  closed: 'Ditutup',
  archived: 'Arsip',
};

const STATUS_TONE: Record<string, StatusTone> = {
  draft: 'outline',
  published: 'success',
  closed: 'warning',
  archived: 'neutral',
};

const STATUS_ICON: Record<string, LucideIcon> = {
  draft: CircleDashed,
  published: CircleCheck,
  closed: Clock,
  archived: Archive,
};

const stripHtml = (html: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.body.textContent ?? '';
};

const scheduleText = (iso: string) =>
  new Date(iso).toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

function CreateExam({
  subjects,
  years,
  terms,
  onClose,
  onCreated,
}: {
  subjects: Subject[];
  years: AcademicYear[];
  terms: Term[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? '');
  const [yearId, setYearId] = useState(
    years.find((year) => year.is_active)?.id ?? years[0]?.id ?? '',
  );
  const [termId, setTermId] = useState('');
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [duration, setDuration] = useState('90');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [release, setRelease] = useState<'immediate' | 'after_window' | 'manual'>('after_window');
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const yearTerms = terms.filter((term) => term.academic_year_id === yearId);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!subjectId || !yearId || !termId)
      return setError('Lengkapi mapel, tahun ajaran, dan semester');
    if (!start || !end) return setError('Isi jadwal mulai dan selesai');

    setBusy(true);
    try {
      await createExam({
        subjectId,
        academicYearId: yearId,
        termId,
        title: title.trim(),
        ...(instructions.trim() ? { instructions } : {}),
        durationMinutes: Number(duration),
        scheduledStartAt: new Date(start).toISOString(),
        scheduledEndAt: new Date(end).toISOString(),
        shuffleQuestions,
        shuffleOptions,
        resultRelease: release,
      });
      toast.success('Ujian draft dibuat');
      onCreated();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
      <form onSubmit={submit} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>Ujian baru</DialogTitle>
          <DialogDescription>
            Ujian dibuat sebagai draft; pilih soal dan kelas sebelum diterbitkan.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor="exam-subject" className="text-xs font-semibold text-muted-foreground">
              Mata pelajaran
            </label>
            <Select
              value={subjectId || 'none'}
              onValueChange={(value) => setSubjectId(value === 'none' ? '' : value)}
            >
              <SelectTrigger id="exam-subject" aria-label="Mata pelajaran">
                <SelectValue placeholder="Pilih mata pelajaran" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Pilih mata pelajaran</SelectItem>
                {subjects.map((subject) => (
                  <SelectItem key={subject.id} value={subject.id}>
                    {subject.code} · {subject.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="exam-year" className="text-xs font-semibold text-muted-foreground">
              Tahun ajaran
            </label>
            <Select
              value={yearId || 'none'}
              onValueChange={(value) => {
                setYearId(value === 'none' ? '' : value);
                setTermId('');
              }}
            >
              <SelectTrigger id="exam-year" aria-label="Tahun ajaran">
                <SelectValue placeholder="Pilih tahun ajaran" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Pilih tahun ajaran</SelectItem>
                {years.map((year) => (
                  <SelectItem key={year.id} value={year.id}>
                    {year.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="exam-term" className="text-xs font-semibold text-muted-foreground">
              Semester
            </label>
            <Select
              value={termId || 'none'}
              onValueChange={(value) => setTermId(value === 'none' ? '' : value)}
            >
              <SelectTrigger id="exam-term" aria-label="Semester">
                <SelectValue placeholder="Pilih semester" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Pilih semester</SelectItem>
                {yearTerms.map((term) => (
                  <SelectItem key={term.id} value={term.id}>
                    {term.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="exam-duration" className="text-xs font-semibold text-muted-foreground">
              Durasi (menit)
            </label>
            <Input
              id="exam-duration"
              type="number"
              min={5}
              max={240}
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
              required
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="exam-title" className="text-xs font-semibold text-muted-foreground">
            Judul ujian
          </label>
          <Input
            id="exam-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Mis. PTS Matematika Ganjil"
            required
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor="exam-start" className="text-xs font-semibold text-muted-foreground">
              Jadwal mulai
            </label>
            <Input
              id="exam-start"
              type="datetime-local"
              value={start}
              onChange={(event) => setStart(event.target.value)}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="exam-end" className="text-xs font-semibold text-muted-foreground">
              Jadwal selesai
            </label>
            <Input
              id="exam-end"
              type="datetime-local"
              value={end}
              onChange={(event) => setEnd(event.target.value)}
              required
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <label
            htmlFor="exam-instructions"
            className="text-xs font-semibold text-muted-foreground"
          >
            Petunjuk (opsional)
          </label>
          <Textarea
            id="exam-instructions"
            rows={2}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </div>

        <div className="flex flex-col gap-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={shuffleQuestions}
              onChange={(event) => setShuffleQuestions(event.target.checked)}
            />
            Acak urutan soal
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={shuffleOptions}
              onChange={(event) => setShuffleOptions(event.target.checked)}
            />
            Acak opsi
          </label>
          <div className="flex items-center gap-2">
            <span>Rilis hasil</span>
            <Select
              value={release}
              onValueChange={(value) =>
                setRelease(value as 'immediate' | 'after_window' | 'manual')
              }
            >
              <SelectTrigger className="w-44" aria-label="Rilis hasil">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="after_window">Setelah jendela</SelectItem>
                <SelectItem value="immediate">Segera</SelectItem>
                <SelectItem value="manual">Manual</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Buat ujian'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ManageExam({
  examId,
  canManage,
  canPublish,
  onClose,
  onChanged,
}: {
  examId: string;
  canManage: boolean;
  canPublish: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<ExamDetail | null>(null);
  const [bank, setBank] = useState<QuestionRow[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [selectedQuestions, setSelectedQuestions] = useState<string[]>([]);
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<PublishResult | null>(null);

  const load = useCallback(async () => {
    try {
      const exam = await getExam(examId);
      setDetail(exam);
      setSelectedQuestions(exam.questions.map((question) => question.id));
      setSelectedClasses(exam.classes.map((item) => item.id));
      const [questionRows, classRows] = await Promise.all([
        listQuestions(`subjectId=${exam.subject_id}&limit=100`),
        listClasses(),
      ]);
      setBank(questionRows);
      setClasses(classRows.filter((row) => row.academic_year_id === exam.academic_year_id));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [examId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleQuestion = (id: string) => {
    setSelectedQuestions((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const toggleClass = (id: string) => {
    setSelectedClasses((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const saveQuestions = async () => {
    setBusy(true);
    setError('');
    try {
      await setExamQuestions(examId, selectedQuestions);
      toast.success(`${selectedQuestions.length} soal disimpan ke ujian`);
      await load();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const saveClasses = async () => {
    setBusy(true);
    setError('');
    try {
      await setExamClasses(examId, selectedClasses);
      toast.success(`${selectedClasses.length} kelas disimpan`);
      await load();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setPublishing(false);
    setBusy(true);
    setError('');
    try {
      const result = await publishExam(examId);
      setPublished(result);
      toast.success(
        result.idempotent
          ? 'Ujian sudah terbit sebelumnya'
          : `Ujian terbit; ${result.participants.created} peserta dibuat`,
      );
      await load();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>{detail?.title ?? 'Memuat ujian…'}</DialogTitle>
        <DialogDescription>
          {detail
            ? `${detail.subject_name} · ${detail.academic_year_name} · ${detail.term_name} · ${detail.duration_minutes} menit`
            : 'Memuat detail ujian'}
        </DialogDescription>
      </DialogHeader>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {published && (
        <Alert>
          <AlertDescription>
            Terbit versi {published.version} · {published.participants.total} peserta
            {published.participants.created > 0
              ? ` (${published.participants.created} baru)`
              : ''}{' '}
            · checksum <code>{published.checksum.slice(0, 12)}…</code>
          </AlertDescription>
        </Alert>
      )}

      {detail && (
        <div className="grid gap-4">
          <section className="grid gap-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Soal terpilih ({selectedQuestions.length})</h3>
              {canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || detail.status !== 'draft'}
                  onClick={() => void saveQuestions()}
                >
                  Simpan soal
                </Button>
              )}
            </div>
            <div className="max-h-56 overflow-y-auto rounded-md border border-border p-2">
              {bank.length === 0 && (
                <p className="p-2 text-xs text-muted-foreground">
                  Belum ada soal untuk mapel ini. Tambahkan di tab Bank Soal.
                </p>
              )}
              {bank.map((question) => (
                <label
                  key={question.id}
                  className="flex items-start gap-2 rounded p-1.5 text-sm hover:bg-secondary/60"
                >
                  <input
                    type="checkbox"
                    checked={selectedQuestions.includes(question.id)}
                    disabled={!canManage || detail.status !== 'draft'}
                    onChange={() => toggleQuestion(question.id)}
                  />
                  <span className="line-clamp-2">
                    {stripHtml(question.stem_text)}
                    <span className="ml-1 text-xs text-muted-foreground">
                      ({question.option_count} opsi)
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Urutan soal mengikuti urutan centang; acak diatur pada setelan ujian.
            </p>
          </section>

          <section className="grid gap-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Kelas peserta ({selectedClasses.length})</h3>
              {canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || detail.status !== 'draft'}
                  onClick={() => void saveClasses()}
                >
                  Simpan kelas
                </Button>
              )}
            </div>
            <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-border p-2 sm:grid-cols-2">
              {classes.map((item) => (
                <label
                  key={item.id}
                  className="flex items-center gap-2 rounded p-1 text-sm hover:bg-secondary/60"
                >
                  <input
                    type="checkbox"
                    checked={selectedClasses.includes(item.id)}
                    onChange={() => toggleClass(item.id)}
                  />
                  {item.name} · {item.grade_level}
                </label>
              ))}
              {classes.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Belum ada kelas di tahun ajaran ini.
                </p>
              )}
            </div>
          </section>
        </div>
      )}

      <DialogFooter className="flex-wrap gap-2 sm:justify-between">
        <Button type="button" variant="outline" onClick={onClose}>
          Tutup
        </Button>
        {canPublish && detail?.status === 'draft' && (
          <AlertDialog open={publishing} onOpenChange={setPublishing}>
            <Button
              type="button"
              disabled={busy || selectedQuestions.length === 0 || selectedClasses.length === 0}
              onClick={() => setPublishing(true)}
            >
              Terbitkan
            </Button>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Terbitkan ujian ini?</AlertDialogTitle>
                <AlertDialogDescription>
                  Paket soal dikunci dengan checksum dan siswa di kelas terpilih dibuatkan peserta.
                  Setelah terbit, soal dan kelas tidak bisa diubah lewat builder.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Batal</AlertDialogCancel>
                <AlertDialogAction onClick={() => void publish()}>Terbitkan</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </DialogFooter>
    </DialogContent>
  );
}

export function ExamsPage({ canManage, canPublish }: { canManage: boolean; canPublish: boolean }) {
  const [rows, setRows] = useState<ExamRow[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [status, setStatus] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [manageId, setManageId] = useState<string | null>(null);
  const [resultsTarget, setResultsTarget] = useState<ExamRow | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleStart, setScheduleStart] = useState('');
  const [scheduleDuration, setScheduleDuration] = useState('90');
  const [scheduleBusy, setScheduleBusy] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (subjectId) params.set('subjectId', subjectId);
    if (status) params.set('status', status);
    setLoading(true);
    setError('');
    try {
      setRows(await listExams(params.toString()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [subjectId, status]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void Promise.all([listSubjects(), listAcademicYears(), listTerms()])
      .then(([subjectRows, yearRows, termRows]) => {
        setSubjects(subjectRows);
        setYears(yearRows);
        setTerms(termRows);
      })
      .catch(() => undefined);
  }, []);

  const submitSchedule = async (event: React.FormEvent) => {
    event.preventDefault();
    setScheduleBusy(true);
    try {
      const result = await rescheduleDraftExams({
        scheduledStartAt: new Date(scheduleStart).toISOString(),
        durationMinutes: Number(scheduleDuration),
      });
      toast.success(`${result.updated} ujian draft dijadwalkan ulang`);
      setScheduleOpen(false);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setScheduleBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Ujian"
        description="Susun ujian dari bank soal, pilih kelas, lalu terbitkan."
      >
        {canManage && (
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => setScheduleOpen(true)}
            >
              <CalendarClock /> Jadwal massal
            </Button>
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => setCreateOpen(true)}
            >
              <Plus /> Ujian baru
            </Button>
          </div>
        )}
      </PageHeader>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Select
              value={subjectId || 'all'}
              onValueChange={(value) => setSubjectId(value === 'all' ? '' : value)}
            >
              <SelectTrigger
                className="w-full sm:w-auto sm:max-w-xs"
                aria-label="Filter mapel ujian"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua mapel</SelectItem>
                {subjects.map((subject) => (
                  <SelectItem key={subject.id} value={subject.id}>
                    {subject.code} · {subject.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={status || 'all'}
              onValueChange={(value) => setStatus(value === 'all' ? '' : value)}
            >
              <SelectTrigger className="w-full sm:w-auto" aria-label="Filter status ujian">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua status</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="published">Terbit</SelectItem>
                <SelectItem value="closed">Ditutup</SelectItem>
                <SelectItem value="archived">Arsip</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => void load()}
            >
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
                <TableHead>Ujian</TableHead>
                <TableHead>Jadwal</TableHead>
                <TableHead>Soal</TableHead>
                <TableHead>Kelas</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableLoadingRows columns={6} label="Memuat ujian…" />}
              {!loading &&
                rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="grid gap-0.5">
                      <span>{row.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {row.subject_code} · {row.academic_year_name} · {row.term_name}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">{scheduleText(row.scheduled_start_at)}</TableCell>
                  <TableCell>
                    <div className="grid gap-0.5">
                      <span>{row.question_count} soal</span>
                      {row.unkeyed_count > 0 && (
                        <span className="text-xs text-destructive">
                          {row.unkeyed_count} tanpa kunci
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>{row.class_count}</TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={STATUS_TONE[row.status] ?? 'outline'}
                      icon={STATUS_ICON[row.status] ?? CircleDashed}
                    >
                      {STATUS_LABEL[row.status] ?? row.status}
                    </StatusBadge>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setManageId(row.id)}
                      >
                        {row.status === 'draft' && canManage ? 'Kelola' : 'Lihat'}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6}>
                    <EmptyState
                      icon={ClipboardList}
                      title="Belum ada ujian"
                      description="Buat ujian baru, pilih soal dari bank soal dan kelas pesertanya."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent>
          <form onSubmit={submitSchedule} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Jadwal massal ujian draft</DialogTitle>
              <DialogDescription>
                Semua ujian berstatus draft akan memakai waktu mulai dan durasi yang sama. Ujian
                yang sudah terbit tidak diubah.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor="bulk-start" className="text-xs font-semibold text-muted-foreground">
                  Mulai (waktu lokal)
                </label>
                <Input
                  id="bulk-start"
                  type="datetime-local"
                  value={scheduleStart}
                  onChange={(event) => setScheduleStart(event.target.value)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <label
                  htmlFor="bulk-duration"
                  className="text-xs font-semibold text-muted-foreground"
                >
                  Durasi (menit)
                </label>
                <Input
                  id="bulk-duration"
                  type="number"
                  min={5}
                  max={240}
                  value={scheduleDuration}
                  onChange={(event) => setScheduleDuration(event.target.value)}
                  required
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setScheduleOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={scheduleBusy}>
                {scheduleBusy ? 'Menyimpan…' : 'Terapkan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        {createOpen && (
          <CreateExam
            subjects={subjects}
            years={years}
            terms={terms}
            onClose={() => setCreateOpen(false)}
            onCreated={() => {
              setCreateOpen(false);
              void load();
            }}
          />
        )}
      </Dialog>

      <Dialog
        open={Boolean(resultsTarget)}
        onOpenChange={(open) => {
          if (!open) setResultsTarget(null);
        }}
      >
        {resultsTarget && (
          <ExamResultsDialog
            examId={resultsTarget.id}
            examTitle={resultsTarget.title}
            canManage={canManage}
            canPublish={canPublish}
            onClose={() => setResultsTarget(null)}
          />
        )}
      </Dialog>

      <Dialog
        open={Boolean(manageId)}
        onOpenChange={(open) => {
          if (!open) setManageId(null);
        }}
      >
        {manageId && (
          <ManageExam
            examId={manageId}
            canManage={canManage}
            canPublish={canPublish}
            onClose={() => setManageId(null)}
            onChanged={() => void load()}
          />
        )}
      </Dialog>
    </div>
  );
}
