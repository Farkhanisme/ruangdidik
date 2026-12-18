import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  CircleCheck,
  CircleDashed,
  Clock,
  FileText,
  FileUp,
  Plus,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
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
  createQuestion,
  getQuestion,
  importQuestions,
  listQuestions,
  listSubjects,
  updateQuestion,
  type ImportQuestionsResult,
  type QuestionDetail,
  type QuestionRow,
  type Subject,
} from './api.js';
import { EmptyState } from './components/common/empty-state.js';
import { PageHeader } from './components/common/page-header.js';
import { StatusBadge, type StatusTone } from './components/common/status-badge.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { toast } from 'sonner';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  review: 'Tinjau',
  approved: 'Disetujui',
  archived: 'Arsip',
};

const STATUS_TONE: Record<string, StatusTone> = {
  draft: 'outline',
  review: 'warning',
  approved: 'success',
  archived: 'neutral',
};

const STATUS_ICON: Record<string, LucideIcon> = {
  draft: CircleDashed,
  review: Clock,
  approved: CircleCheck,
  archived: Archive,
};

const DIFFICULTY_LABEL: Record<string, string> = {
  easy: 'Mudah',
  medium: 'Sedang',
  hard: 'Sulit',
};

/** Editor memakai teks polos; HTML lama dipetakan ke teks agar mudah disunting. */
const stripHtml = (html: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.body.textContent ?? '';
};

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const toStem = (text: string) => `<p>${escapeHtml(text.trim())}</p>`;

interface DraftOption {
  text: string;
  correct: boolean;
}

function QuestionEditor({
  initial,
  subjects,
  onClose,
  onSaved,
}: {
  initial: QuestionDetail | null;
  subjects: Subject[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [subjectId, setSubjectId] = useState(initial?.subject_id ?? subjects[0]?.id ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [stem, setStem] = useState(initial ? stripHtml(initial.stem_text) : '');
  const [direction, setDirection] = useState<'ltr' | 'rtl'>(initial?.direction ?? 'ltr');
  const [difficulty, setDifficulty] = useState(initial?.difficulty ?? '');
  const [status, setStatus] = useState<QuestionRow['status']>(initial?.status ?? 'draft');
  const [options, setOptions] = useState<DraftOption[]>(
    initial?.options.length
      ? initial.options.map((option) => ({
          text: stripHtml(option.content_text ?? ''),
          correct: option.is_correct,
        }))
      : [
          { text: '', correct: true },
          { text: '', correct: false },
          { text: '', correct: false },
          { text: '', correct: false },
        ],
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const setCorrect = (index: number) => {
    setOptions((current) =>
      current.map((option, position) => ({ ...option, correct: position === index })),
    );
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');

    if (!subjectId) return setError('Pilih mata pelajaran');
    if (!stem.trim()) return setError('Teks soal wajib diisi');
    if (options.length < 2) return setError('Minimal 2 opsi');
    if (options.some((option) => !option.text.trim()))
      return setError('Semua opsi harus berisi teks');
    if (options.filter((option) => option.correct).length !== 1) {
      return setError('Tandai tepat satu jawaban benar');
    }

    setBusy(true);
    try {
      const input = {
        subjectId,
        ...(code.trim() ? { code: code.trim() } : {}),
        stemText: toStem(stem),
        direction,
        ...(difficulty ? { difficulty: difficulty as 'easy' | 'medium' | 'hard' } : {}),
        status: status as 'draft' | 'review' | 'approved',
        options: options.map((option, index) => ({
          label: String.fromCharCode(65 + index),
          contentText: `<p>${escapeHtml(option.text.trim())}</p>`,
          isCorrect: option.correct,
        })),
      };
      if (initial) await updateQuestion(initial.id, { ...input, version: initial.version });
      else await createQuestion(input);
      toast.success(initial ? 'Soal diperbarui' : 'Soal dibuat');
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
      <form onSubmit={save} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>{initial ? 'Ubah soal' : 'Soal baru'}</DialogTitle>
          <DialogDescription>
            Tepat satu jawaban benar. Teks boleh berbahasa Arab; pilih arah RTL agar tampil benar.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor="q-subject" className="text-xs font-semibold text-muted-foreground">
              Mata pelajaran
            </label>
            <Select
              value={subjectId || 'none'}
              onValueChange={(value) => setSubjectId(value === 'none' ? '' : value)}
            >
              <SelectTrigger id="q-subject" aria-label="Mata pelajaran">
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
            <label htmlFor="q-code" className="text-xs font-semibold text-muted-foreground">
              Kode soal (opsional)
            </label>
            <Input id="q-code" value={code} onChange={(event) => setCode(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="q-direction" className="text-xs font-semibold text-muted-foreground">
              Arah teks
            </label>
            <Select
              value={direction}
              onValueChange={(value) => setDirection(value as 'ltr' | 'rtl')}
            >
              <SelectTrigger id="q-direction" aria-label="Arah teks">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ltr">Kiri ke kanan</SelectItem>
                <SelectItem value="rtl">Kanan ke kiri (Arab)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="q-status" className="text-xs font-semibold text-muted-foreground">
              Status
            </label>
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as QuestionRow['status'])}
            >
              <SelectTrigger id="q-status" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="review">Tinjau</SelectItem>
                <SelectItem value="approved">Disetujui</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="q-difficulty" className="text-xs font-semibold text-muted-foreground">
              Kesulitan
            </label>
            <Select
              value={difficulty || 'none'}
              onValueChange={(value) => setDifficulty(value === 'none' ? '' : value)}
            >
              <SelectTrigger id="q-difficulty" aria-label="Kesulitan">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Tidak ditentukan</SelectItem>
                <SelectItem value="easy">Mudah</SelectItem>
                <SelectItem value="medium">Sedang</SelectItem>
                <SelectItem value="hard">Sulit</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="q-stem" className="text-xs font-semibold text-muted-foreground">
            Teks soal
          </label>
          <Textarea
            id="q-stem"
            dir={direction}
            rows={4}
            value={stem}
            onChange={(event) => setStem(event.target.value)}
            required
          />
        </div>

        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Opsi jawaban</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={options.length >= 5}
              onClick={() => setOptions((current) => [...current, { text: '', correct: false }])}
            >
              <Plus /> Opsi
            </Button>
          </div>
          <div className="grid gap-2">
            {options.map((option, index) => {
              const label = String.fromCharCode(65 + index);
              return (
                <div key={label} className="flex items-center gap-2">
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    <input
                      type="radio"
                      name="correct-option"
                      checked={option.correct}
                      onChange={() => setCorrect(index)}
                      aria-label={`Tandai opsi ${label} benar`}
                    />
                    {label}
                  </label>
                  <Input
                    dir={direction}
                    value={option.text}
                    onChange={(event) =>
                      setOptions((current) =>
                        current.map((item, position) =>
                          position === index ? { ...item, text: event.target.value } : item,
                        ),
                      )
                    }
                    required
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={options.length <= 2}
                    aria-label={`Hapus opsi ${label}`}
                    onClick={() =>
                      setOptions((current) => {
                        const next = current.filter((_, position) => position !== index);
                        if (!next.some((item) => item.correct)) next[0]!.correct = true;
                        return next;
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
              );
            })}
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
            {busy ? 'Menyimpan…' : 'Simpan soal'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function QuestionsPage({ canManage }: { canManage: boolean }) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [rows, setRows] = useState<QuestionRow[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<QuestionDetail | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [importResult, setImportResult] = useState<ImportQuestionsResult | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void listSubjects()
      .then(setSubjects)
      .catch(() => setSubjects([]));
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (subjectId) params.set('subjectId', subjectId);
    if (status) params.set('status', status);
    if (search.trim()) params.set('q', search.trim());
    setLoading(true);
    setError('');
    try {
      setRows(await listQuestions(params.toString()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [subjectId, status, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    if (!subjects.length) {
      toast.error('Tambahkan mata pelajaran di tab Akademik dulu');
      return;
    }
    setEditing(null);
    setEditorOpen(true);
  };

  const openEdit = async (row: QuestionRow) => {
    try {
      setEditing(await getQuestion(row.id));
      setEditorOpen(true);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const runImport = async (file: File) => {
    if (!subjectId) {
      toast.error('Pilih mata pelajaran dulu di filter');
      return;
    }
    setImporting(true);
    try {
      setImportResult(await importQuestions(subjectId, file));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Bank soal"
        description="Soal pilihan ganda per mata pelajaran; hasil impor dokumen berupa draft untuk ditinjau."
      >
        {canManage && (
          <>
            <input
              ref={fileInput}
              type="file"
              accept=".docx,.doc,.rtf,.pdf"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void runImport(file);
              }}
            />
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full sm:w-auto"
                disabled={importing}
                onClick={() => fileInput.current?.click()}
              >
                <FileUp /> {importing ? 'Mengimpor…' : 'Impor dokumen'}
              </Button>
              <Button type="button" size="sm" className="w-full sm:w-auto" onClick={openCreate}>
                <Plus /> Soal baru
              </Button>
            </div>
          </>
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
                aria-label="Filter mata pelajaran"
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
              onValueChange={(value) =>
                setStatus(value === 'all' ? '' : (value as QuestionRow['status']))
              }
            >
              <SelectTrigger className="w-full sm:w-auto" aria-label="Filter status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua status</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="review">Tinjau</SelectItem>
                <SelectItem value="approved">Disetujui</SelectItem>
                <SelectItem value="archived">Arsip</SelectItem>
              </SelectContent>
            </Select>
            <Input
              className="w-full sm:max-w-xs"
              placeholder="Cari teks soal atau kode"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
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
                <TableHead>Soal</TableHead>
                <TableHead>Mapel</TableHead>
                <TableHead>Opsi</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableLoadingRows columns={5} label="Memuat bank soal…" />}
              {!loading &&
                rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="grid gap-0.5">
                      <span className="line-clamp-2">{stripHtml(row.stem_text)}</span>
                      <span className="text-xs text-muted-foreground">
                        {row.code ? `${row.code} · ` : ''}
                        {row.direction === 'rtl' ? 'RTL' : 'LTR'}
                        {row.difficulty ? ` · ${DIFFICULTY_LABEL[row.difficulty]}` : ''}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>{row.subject_code}</TableCell>
                  <TableCell>{row.option_count}</TableCell>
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
                      {canManage && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void openEdit(row)}
                        >
                          Ubah
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <EmptyState
                      icon={FileText}
                      title="Belum ada soal"
                      description="Buat soal baru atau impor dokumen (.docx/.doc/.rtf/.pdf) pada mapel terpilih."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={editorOpen}
        onOpenChange={(open) => {
          setEditorOpen(open);
          if (!open) setEditing(null);
        }}
      >
        {editorOpen && (
          <QuestionEditor
            initial={editing}
            subjects={subjects}
            onClose={() => {
              setEditorOpen(false);
              setEditing(null);
            }}
            onSaved={() => {
              setEditorOpen(false);
              setEditing(null);
              void load();
            }}
          />
        )}
      </Dialog>

      <Dialog
        open={Boolean(importResult)}
        onOpenChange={(open) => {
          if (!open) setImportResult(null);
        }}
      >
        <DialogContent className="max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Hasil impor</DialogTitle>
            <DialogDescription>
              {importResult?.imported ?? 0} soal dibuat sebagai draft
              {importResult?.needsKey ? `, ${importResult.needsKey} belum punya kunci` : ''}.
            </DialogDescription>
          </DialogHeader>
          {importResult && importResult.warnings.length > 0 && (
            <ul className="grid max-h-60 list-disc gap-1 overflow-y-auto pl-5 text-xs text-muted-foreground">
              {importResult.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button type="button" onClick={() => setImportResult(null)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
