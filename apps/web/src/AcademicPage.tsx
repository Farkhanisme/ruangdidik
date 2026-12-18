import { useCallback, useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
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
import { BookOpen, CalendarDays, CircleCheck, CircleMinus, Layers, School } from 'lucide-react';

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

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
      toast.success('Perubahan tersimpan');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Akademik"
        description="Tahun ajaran, semester, kelas, dan mata pelajaran."
      />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Tahun ajaran</CardTitle>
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
          {canManage && (
            <form
              className="grid gap-3 sm:flex sm:flex-wrap sm:items-end"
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
                });
              }}
            >
              <FormField label="Nama" htmlFor="year-name">
                <Input
                  id="year-name"
                  className="w-full sm:max-w-40"
                  placeholder="2026/2027"
                  value={yearNameInput}
                  onChange={(e) => setYearNameInput(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Mulai" htmlFor="year-start">
                <Input
                  id="year-start"
                  className="w-full sm:max-w-40"
                  type="date"
                  value={yearStart}
                  onChange={(e) => setYearStart(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Selesai" htmlFor="year-end">
                <Input
                  id="year-end"
                  className="w-full sm:max-w-40"
                  type="date"
                  value={yearEnd}
                  onChange={(e) => setYearEnd(e.target.value)}
                  required
                />
              </FormField>
              <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
                Tambah
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Semester</CardTitle>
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
          {canManage && (
            <form
              className="grid gap-3 sm:flex sm:flex-wrap sm:items-end"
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
                });
              }}
            >
              <FormField label="Tahun ajaran" htmlFor="term-year">
                <Select
                  value={termYear || 'none'}
                  onValueChange={(value) => setTermYear(value === 'none' ? '' : value)}
                >
                  <SelectTrigger id="term-year" className="w-full sm:w-56" aria-label="Tahun ajaran">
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
                  className="w-full sm:max-w-40"
                  placeholder="Ganjil / Genap"
                  value={termName}
                  onChange={(e) => setTermName(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Mulai" htmlFor="term-start">
                <Input
                  id="term-start"
                  className="w-full sm:max-w-40"
                  type="date"
                  value={termStart}
                  onChange={(e) => setTermStart(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Selesai" htmlFor="term-end">
                <Input
                  id="term-end"
                  className="w-full sm:max-w-40"
                  type="date"
                  value={termEnd}
                  onChange={(e) => setTermEnd(e.target.value)}
                  required
                />
              </FormField>
              {!termYear && (
                <span className="pb-2 text-xs text-muted-foreground">Pilih tahun ajaran dulu</span>
              )}
              <Button type="submit" className="w-full sm:w-auto" disabled={busy || !termYear}>
                Tambah
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Kelas</CardTitle>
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
          {canManage && (
            <form
              className="grid gap-3 sm:flex sm:flex-wrap sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await createClass({
                    academicYearId: classYear,
                    gradeLevel: Number(classGrade),
                    name: classNameInput.trim(),
                  });
                  setClassNameInput('');
                });
              }}
            >
              <FormField label="Tahun ajaran" htmlFor="class-year">
                <Select
                  value={classYear || 'none'}
                  onValueChange={(value) => setClassYear(value === 'none' ? '' : value)}
                >
                  <SelectTrigger id="class-year" className="w-full sm:w-56" aria-label="Tahun ajaran">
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
              <FormField label="Jenjang" htmlFor="class-grade">
                <Input
                  id="class-grade"
                  className="w-full sm:max-w-20"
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
                  className="w-full sm:max-w-40"
                  placeholder="VII A"
                  value={classNameInput}
                  onChange={(e) => setClassNameInput(e.target.value)}
                  required
                />
              </FormField>
              {!classYear && (
                <span className="pb-2 text-xs text-muted-foreground">Pilih tahun ajaran dulu</span>
              )}
              <Button type="submit" className="w-full sm:w-auto" disabled={busy || !classYear}>
                Tambah
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Mata pelajaran</CardTitle>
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
          {canManage && (
            <form
              className="grid gap-3 sm:flex sm:flex-wrap sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await createSubject({ code: subjectCode.trim(), name: subjectName.trim() });
                  setSubjectCode('');
                  setSubjectName('');
                });
              }}
            >
              <FormField label="Kode" htmlFor="subject-code">
                <Input
                  id="subject-code"
                  className="w-full sm:max-w-24"
                  placeholder="MTK"
                  value={subjectCode}
                  onChange={(e) => setSubjectCode(e.target.value)}
                  required
                />
              </FormField>
              <FormField label="Nama" htmlFor="subject-name">
                <Input
                  id="subject-name"
                  className="w-full sm:max-w-60"
                  placeholder="Matematika"
                  value={subjectName}
                  onChange={(e) => setSubjectName(e.target.value)}
                  required
                />
              </FormField>
              <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
                Tambah
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
