import { useCallback, useEffect, useState } from 'react';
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
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <h1>Akademik</h1>
      {error && <p className="error">{error}</p>}

      <section className="card">
        <h2>Tahun ajaran</h2>
        <table>
          <thead>
            <tr>
              <th>Nama</th>
              <th>Mulai</th>
              <th>Selesai</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {years.map((year) => (
              <tr key={year.id}>
                <td>{year.name}</td>
                <td>{year.starts_on}</td>
                <td>{year.ends_on}</td>
                <td>{year.is_active ? 'Aktif' : '—'}</td>
                <td>
                  {canManage && !year.is_active && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy}
                      onClick={() => void run(() => setAcademicYearActive(year.id, true))}
                    >
                      Aktifkan
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {years.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  Belum ada tahun ajaran.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {canManage && (
          <form
            className="row"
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
            <input
              placeholder="2026/2027"
              value={yearNameInput}
              onChange={(e) => setYearNameInput(e.target.value)}
              required
            />
            <input
              type="date"
              value={yearStart}
              onChange={(e) => setYearStart(e.target.value)}
              required
            />
            <input
              type="date"
              value={yearEnd}
              onChange={(e) => setYearEnd(e.target.value)}
              required
            />
            <button type="submit" disabled={busy}>
              Tambah
            </button>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Semester</h2>
        <table>
          <thead>
            <tr>
              <th>Tahun ajaran</th>
              <th>Nama</th>
              <th>Mulai</th>
              <th>Selesai</th>
            </tr>
          </thead>
          <tbody>
            {terms.map((term) => (
              <tr key={term.id}>
                <td>{yearName(years, term.academic_year_id)}</td>
                <td>{term.name}</td>
                <td>{term.starts_on}</td>
                <td>{term.ends_on}</td>
              </tr>
            ))}
            {terms.length === 0 && (
              <tr>
                <td colSpan={4} className="muted">
                  Belum ada semester.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {canManage && (
          <form
            className="row"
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
            <select value={termYear} onChange={(e) => setTermYear(e.target.value)} required>
              <option value="">Tahun ajaran…</option>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.name}
                </option>
              ))}
            </select>
            <input
              placeholder="Ganjil / Genap"
              value={termName}
              onChange={(e) => setTermName(e.target.value)}
              required
            />
            <input
              type="date"
              value={termStart}
              onChange={(e) => setTermStart(e.target.value)}
              required
            />
            <input
              type="date"
              value={termEnd}
              onChange={(e) => setTermEnd(e.target.value)}
              required
            />
            <button type="submit" disabled={busy || !termYear}>
              Tambah
            </button>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Kelas</h2>
        <table>
          <thead>
            <tr>
              <th>Tahun ajaran</th>
              <th>Kelas</th>
              <th>Jenjang</th>
            </tr>
          </thead>
          <tbody>
            {classes.map((row) => (
              <tr key={row.id}>
                <td>{row.academic_year_name}</td>
                <td>{row.name}</td>
                <td>{row.grade_level}</td>
              </tr>
            ))}
            {classes.length === 0 && (
              <tr>
                <td colSpan={3} className="muted">
                  Belum ada kelas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {canManage && (
          <form
            className="row"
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
            <select value={classYear} onChange={(e) => setClassYear(e.target.value)} required>
              <option value="">Tahun ajaran…</option>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={12}
              value={classGrade}
              onChange={(e) => setClassGrade(e.target.value)}
              required
            />
            <input
              placeholder="VII A"
              value={classNameInput}
              onChange={(e) => setClassNameInput(e.target.value)}
              required
            />
            <button type="submit" disabled={busy || !classYear}>
              Tambah
            </button>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Mata pelajaran</h2>
        <table>
          <thead>
            <tr>
              <th>Kode</th>
              <th>Nama</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {subjects.map((subject) => (
              <tr key={subject.id}>
                <td>
                  <code>{subject.code}</code>
                </td>
                <td>{subject.name}</td>
                <td>{subject.is_active ? 'Aktif' : 'Nonaktif'}</td>
              </tr>
            ))}
            {subjects.length === 0 && (
              <tr>
                <td colSpan={3} className="muted">
                  Belum ada mapel.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {canManage && (
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await createSubject({ code: subjectCode.trim(), name: subjectName.trim() });
                setSubjectCode('');
                setSubjectName('');
              });
            }}
          >
            <input
              placeholder="MTK"
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
              required
            />
            <input
              placeholder="Matematika"
              value={subjectName}
              onChange={(e) => setSubjectName(e.target.value)}
              required
            />
            <button type="submit" disabled={busy}>
              Tambah
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
