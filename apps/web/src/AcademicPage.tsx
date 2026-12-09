import { useCallback, useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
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
import { selectClass } from './lib/ui.js';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const yearName = (years: AcademicYear[], id: string) =>
  years.find((year) => year.id === id)?.name ?? '—';

export function AcademicPage({ canManage }: { canManage: boolean }) {
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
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
      setError('');
    } catch (err) {
      setError(errorText(err));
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
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <h1 className="text-xl font-semibold">Akademik</h1>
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
              {years.map((year) => (
                <TableRow key={year.id}>
                  <TableCell>{year.name}</TableCell>
                  <TableCell>{year.starts_on}</TableCell>
                  <TableCell>{year.ends_on}</TableCell>
                  <TableCell>
                    {year.is_active ? (
                      <Badge variant="secondary">Aktif</Badge>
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
              {years.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">
                    Belum ada tahun ajaran.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {canManage && (
            <form
              className="flex flex-wrap items-end gap-2"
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
              <Input
                className="max-w-40"
                aria-label="Nama tahun ajaran"
                placeholder="2026/2027"
                value={yearNameInput}
                onChange={(e) => setYearNameInput(e.target.value)}
                required
              />
              <Input
                className="max-w-40"
                aria-label="Tanggal mulai"
                type="date"
                value={yearStart}
                onChange={(e) => setYearStart(e.target.value)}
                required
              />
              <Input
                className="max-w-40"
                aria-label="Tanggal selesai"
                type="date"
                value={yearEnd}
                onChange={(e) => setYearEnd(e.target.value)}
                required
              />
              <Button type="submit" disabled={busy}>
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
              {terms.map((term) => (
                <TableRow key={term.id}>
                  <TableCell>{yearName(years, term.academic_year_id)}</TableCell>
                  <TableCell>{term.name}</TableCell>
                  <TableCell>{term.starts_on}</TableCell>
                  <TableCell>{term.ends_on}</TableCell>
                </TableRow>
              ))}
              {terms.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-muted-foreground">
                    Belum ada semester.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {canManage && (
            <form
              className="flex flex-wrap items-end gap-2"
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
              <select
                className={selectClass}
                aria-label="Tahun ajaran semester"
                value={termYear}
                onChange={(e) => setTermYear(e.target.value)}
                required
              >
                <option value="">Tahun ajaran…</option>
                {years.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name}
                  </option>
                ))}
              </select>
              <Input
                className="max-w-40"
                aria-label="Nama semester"
                placeholder="Ganjil / Genap"
                value={termName}
                onChange={(e) => setTermName(e.target.value)}
                required
              />
              <Input
                className="max-w-40"
                aria-label="Semester mulai"
                type="date"
                value={termStart}
                onChange={(e) => setTermStart(e.target.value)}
                required
              />
              <Input
                className="max-w-40"
                aria-label="Semester selesai"
                type="date"
                value={termEnd}
                onChange={(e) => setTermEnd(e.target.value)}
                required
              />
              <Button type="submit" disabled={busy || !termYear}>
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
              {classes.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{row.academic_year_name}</TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell>{row.grade_level}</TableCell>
                </TableRow>
              ))}
              {classes.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="text-muted-foreground">
                    Belum ada kelas.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {canManage && (
            <form
              className="flex flex-wrap items-end gap-2"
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
              <select
                className={selectClass}
                aria-label="Tahun ajaran kelas"
                value={classYear}
                onChange={(e) => setClassYear(e.target.value)}
                required
              >
                <option value="">Tahun ajaran…</option>
                {years.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name}
                  </option>
                ))}
              </select>
              <Input
                className="max-w-20"
                aria-label="Jenjang kelas"
                type="number"
                min={1}
                max={12}
                value={classGrade}
                onChange={(e) => setClassGrade(e.target.value)}
                required
              />
              <Input
                className="max-w-40"
                aria-label="Nama kelas"
                placeholder="VII A"
                value={classNameInput}
                onChange={(e) => setClassNameInput(e.target.value)}
                required
              />
              <Button type="submit" disabled={busy || !classYear}>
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
              {subjects.map((subject) => (
                <TableRow key={subject.id}>
                  <TableCell>
                    <code>{subject.code}</code>
                  </TableCell>
                  <TableCell>{subject.name}</TableCell>
                  <TableCell>
                    <Badge variant={subject.is_active ? 'secondary' : 'outline'}>
                      {subject.is_active ? 'Aktif' : 'Nonaktif'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {subjects.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="text-muted-foreground">
                    Belum ada mapel.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {canManage && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await createSubject({ code: subjectCode.trim(), name: subjectName.trim() });
                  setSubjectCode('');
                  setSubjectName('');
                });
              }}
            >
              <Input
                className="max-w-24"
                aria-label="Kode mapel"
                placeholder="MTK"
                value={subjectCode}
                onChange={(e) => setSubjectCode(e.target.value)}
                required
              />
              <Input
                className="max-w-60"
                aria-label="Nama mapel"
                placeholder="Matematika"
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                required
              />
              <Button type="submit" disabled={busy}>
                Tambah
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
