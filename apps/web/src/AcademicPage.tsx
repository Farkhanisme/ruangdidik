import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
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
  createAcademicYear,
  createClass,
  createSubject,
  createTerm,
  listAcademicYears,
  listClasses,
  listSubjects,
  listTerms,
  setAcademicYearActive,
  type AcademicYear,
  type ClassOption,
  type Subject,
  type Term,
} from './api.js';
import { EmptyState } from './components/common/empty-state.js';
import { FormField } from './components/common/form-field.js';
import { PageHeader } from './components/common/page-header.js';
import { StatusBadge } from './components/common/status-badge.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { toast } from 'sonner';
import {
  BookOpen,
  CalendarDays,
  CircleCheck,
  CircleMinus,
  Layers,
  Plus,
  School,
} from 'lucide-react';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const yearName = (years: AcademicYear[], id: string) =>
  years.find((year) => year.id === id)?.name ?? '—';

export function AcademicPage({ canManage }: { canManage: boolean }) {
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [yearNameInput, setYearNameInput] = useState('');
  const [yearStart, setYearStart] = useState('');
  const [yearEnd, setYearEnd] = useState('');

  const [termYear, setTermYear] = useState('');
  const [termName, setTermName] = useState('');
  const [termStart, setTermStart] = useState('');
  const [termEnd, setTermEnd] = useState('');

  const [classYear, setClassYear] = useState('');
  const [classGrade, setClassGrade] = useState('7');
  const [classNameInput, setClassNameInput] = useState('');

  const [subjectCode, setSubjectCode] = useState('');
  const [subjectName, setSubjectName] = useState('');

  const [yearOpen, setYearOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [classOpen, setClassOpen] = useState(false);
  const [subjectOpen, setSubjectOpen] = useState(false);
  const yearReturnRef = useRef<HTMLButtonElement | null>(null);
  const termReturnRef = useRef<HTMLButtonElement | null>(null);
  const classReturnRef = useRef<HTMLButtonElement | null>(null);
  const subjectReturnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [yearRows, termRows, classRows, subjectRows] = await Promise.all([
        listAcademicYears(),
        listTerms(),
        listClasses(),
        listSubjects(),
      ]);
      setYears(yearRows);
      setTerms(termRows);
      setClasses(classRows);
      setSubjects(subjectRows);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
      toast.success('Perubahan tersimpan');
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const anyDialogOpen = yearOpen || termOpen || classOpen || subjectOpen;

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Akademik"
        description="Tahun ajaran, semester, kelas, dan mata pelajaran."
      />
      {error && !anyDialogOpen && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">Tahun ajaran</CardTitle>
          {canManage && (
            <Button
              ref={yearReturnRef}
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => {
                setError('');
                setYearOpen(true);
              }}
            >
              <Plus aria-hidden="true" /> Tambah tahun ajaran
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nama</TableHead>
                <TableHead>Mulai</TableHead>
                <TableHead>Selesai</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableLoadingRows columns={5} label="Memuat tahun ajaran…" />}
              {!loading &&
                years.map((year) => (
                <TableRow key={year.id}>
                  <TableCell>{year.name}</TableCell>
                  <TableCell>{year.starts_on}</TableCell>
                  <TableCell>{year.ends_on}</TableCell>
                  <TableCell>
                    {year.is_active ? (
                      <StatusBadge tone="success" icon={CircleCheck}>
                        Aktif
                      </StatusBadge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {canManage && !year.is_active && (
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void run(() => setAcademicYearActive(year.id, true))}
                        >
                          Aktifkan
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!loading && years.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <EmptyState
                      icon={CalendarDays}
                      title="Belum ada tahun ajaran"
                      description="Tambahkan tahun ajaran lalu aktifkan agar kelas bisa dibuat."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={yearOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setYearOpen(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (yearReturnRef.current) {
              event.preventDefault();
              yearReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Tambah tahun ajaran</DialogTitle>
            <DialogDescription>
              Buat rentang tahun ajaran baru. Aktifkan dari tabel setelah dibuat.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await createAcademicYear({
                  name: yearNameInput.trim(),
                  startsOn: yearStart,
                  endsOn: yearEnd,
                });
                setYearNameInput('');
                setYearStart('');
                setYearEnd('');
              }).then((ok) => {
                if (ok) setYearOpen(false);
              });
            }}
          >
            <FormField label="Nama" htmlFor="year-name">
              <Input
                id="year-name"
                placeholder="2026/2027"
                value={yearNameInput}
                onChange={(e) => setYearNameInput(e.target.value)}
                required
              />
            </FormField>
            <FormField label="Mulai" htmlFor="year-start">
              <Input
                id="year-start"
                type="date"
                value={yearStart}
                onChange={(e) => setYearStart(e.target.value)}
                required
              />
            </FormField>
            <FormField label="Selesai" htmlFor="year-end">
              <Input
                id="year-end"
                type="date"
                value={yearEnd}
                onChange={(e) => setYearEnd(e.target.value)}
                required
              />
            </FormField>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? 'Menyimpan…' : 'Tambah'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setYearOpen(false)}
              >
                Batal
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">Semester</CardTitle>
          {canManage && (
            <Button
              ref={termReturnRef}
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => {
                if (!termYear) {
                  setTermYear(years.find((year) => year.is_active)?.id ?? '');
                }
                setError('');
                setTermOpen(true);
              }}
            >
              <Plus aria-hidden="true" /> Tambah semester
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tahun ajaran</TableHead>
                <TableHead>Nama</TableHead>
                <TableHead>Mulai</TableHead>
                <TableHead>Selesai</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableLoadingRows columns={4} label="Memuat semester…" />}
              {!loading &&
                terms.map((term) => (
                <TableRow key={term.id}>
                  <TableCell>{yearName(years, term.academic_year_id)}</TableCell>
                  <TableCell>{term.name}</TableCell>
                  <TableCell>{term.starts_on}</TableCell>
                  <TableCell>{term.ends_on}</TableCell>
                </TableRow>
              ))}
              {!loading && terms.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4}>
                    <EmptyState
                      icon={Layers}
                      title="Belum ada semester"
                      description="Semester harus berada di dalam rentang tahun ajaran."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={termOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setTermOpen(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (termReturnRef.current) {
              event.preventDefault();
              termReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Tambah semester</DialogTitle>
            <DialogDescription>
              Semester harus berada di dalam rentang tahun ajaran.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await createTerm({
                  academicYearId: termYear,
                  name: termName.trim(),
                  startsOn: termStart,
                  endsOn: termEnd,
                });
                setTermName('');
                setTermStart('');
                setTermEnd('');
              }).then((ok) => {
                if (ok) setTermOpen(false);
              });
            }}
          >
            <FormField label="Tahun ajaran" htmlFor="term-year">
              <Select
                value={termYear || 'none'}
                onValueChange={(value) => setTermYear(value === 'none' ? '' : value)}
              >
                <SelectTrigger id="term-year" aria-label="Tahun ajaran">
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
            </FormField>
            <FormField label="Nama" htmlFor="term-name">
              <Input
                id="term-name"
                placeholder="Ganjil / Genap"
                value={termName}
                onChange={(e) => setTermName(e.target.value)}
                required
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Mulai" htmlFor="term-start">
                <Input
                  id="term-start"
                  type="date"
                  value={termStart}
                  onChange={(e) => setTermStart(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Selesai" htmlFor="term-end">
                <Input
                  id="term-end"
                  type="date"
                  value={termEnd}
                  onChange={(e) => setTermEnd(e.target.value)}
                  required
                />
              </FormField>
            </div>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || !termYear}>
                {busy ? 'Menyimpan…' : 'Tambah'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setTermOpen(false)}
              >
                Batal
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">Kelas</CardTitle>
          {canManage && (
            <Button
              ref={classReturnRef}
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => {
                if (!classYear) {
                  setClassYear(years.find((year) => year.is_active)?.id ?? '');
                }
                setError('');
                setClassOpen(true);
              }}
            >
              <Plus aria-hidden="true" /> Tambah kelas
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tahun ajaran</TableHead>
                <TableHead>Kelas</TableHead>
                <TableHead>Jenjang</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableLoadingRows columns={3} label="Memuat kelas…" />}
              {!loading &&
                classes.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{row.academic_year_name}</TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell>{row.grade_level}</TableCell>
                </TableRow>
              ))}
              {!loading && classes.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3}>
                    <EmptyState
                      icon={School}
                      title="Belum ada kelas"
                      description="Tambahkan kelas pada tahun ajaran aktif agar siswa bisa didaftarkan."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={classOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setClassOpen(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (classReturnRef.current) {
              event.preventDefault();
              classReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Tambah kelas</DialogTitle>
            <DialogDescription>
              Kelas membutuhkan tahun ajaran, jenjang, dan nama kelas.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await createClass({
                  academicYearId: classYear,
                  gradeLevel: Number(classGrade),
                  name: classNameInput.trim(),
                });
                setClassNameInput('');
              }).then((ok) => {
                if (ok) setClassOpen(false);
              });
            }}
          >
            <FormField label="Tahun ajaran" htmlFor="class-year">
              <Select
                value={classYear || 'none'}
                onValueChange={(value) => setClassYear(value === 'none' ? '' : value)}
              >
                <SelectTrigger id="class-year" aria-label="Tahun ajaran">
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
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Jenjang" htmlFor="class-grade">
                <Input
                  id="class-grade"
                  type="number"
                  min={1}
                  max={12}
                  value={classGrade}
                  onChange={(e) => setClassGrade(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Nama kelas" htmlFor="class-name">
                <Input
                  id="class-name"
                  placeholder="VII A"
                  value={classNameInput}
                  onChange={(e) => setClassNameInput(e.target.value)}
                  required
                />
              </FormField>
            </div>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || !classYear}>
                {busy ? 'Menyimpan…' : 'Tambah'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setClassOpen(false)}
              >
                Batal
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">Mata pelajaran</CardTitle>
          {canManage && (
            <Button
              ref={subjectReturnRef}
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => {
                setError('');
                setSubjectOpen(true);
              }}
            >
              <Plus aria-hidden="true" /> Tambah mapel
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kode</TableHead>
                <TableHead>Nama</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableLoadingRows columns={3} label="Memuat mata pelajaran…" />}
              {!loading &&
                subjects.map((subject) => (
                <TableRow key={subject.id}>
                  <TableCell>
                    <code>{subject.code}</code>
                  </TableCell>
                  <TableCell>{subject.name}</TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={subject.is_active ? 'success' : 'outline'}
                      icon={subject.is_active ? CircleCheck : CircleMinus}
                    >
                      {subject.is_active ? 'Aktif' : 'Nonaktif'}
                    </StatusBadge>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && subjects.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3}>
                    <EmptyState
                      icon={BookOpen}
                      title="Belum ada mapel"
                      description="Tambahkan kode dan nama mata pelajaran."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={subjectOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setSubjectOpen(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (subjectReturnRef.current) {
              event.preventDefault();
              subjectReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Tambah mata pelajaran</DialogTitle>
            <DialogDescription>
              Kode mapel harus unik dan nama dipakai di ujian serta laporan.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await createSubject({ code: subjectCode.trim(), name: subjectName.trim() });
                setSubjectCode('');
                setSubjectName('');
              }).then((ok) => {
                if (ok) setSubjectOpen(false);
              });
            }}
          >
            <FormField label="Kode" htmlFor="subject-code">
              <Input
                id="subject-code"
                placeholder="MTK"
                value={subjectCode}
                onChange={(e) => setSubjectCode(e.target.value)}
                required
              />
            </FormField>
            <FormField label="Nama" htmlFor="subject-name">
              <Input
                id="subject-name"
                placeholder="Matematika"
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                required
              />
            </FormField>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? 'Menyimpan…' : 'Tambah'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setSubjectOpen(false)}
              >
                Batal
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
