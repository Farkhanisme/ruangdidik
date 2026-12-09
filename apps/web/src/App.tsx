import { useCallback, useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { PlatformApp } from './PlatformApp.js';
import { AcademicPage } from './AcademicPage.js';
import { StudentsPage } from './StudentsPage.js';
import {
  ApiError,
  addSubRole,
  call,
  changePassword,
  createUser,
  getUserPermissions,
  hasSession,
  listSubRoles,
  listUsers,
  login,
  logout,
  removeSubRole,
  resetPassword,
  restore,
  type CreatedUser,
  type SessionUser,
  type SubRole,
  type UserPermissions,
  type UserRow,
} from './api.js';

const ROLES: { value: string; label: string }[] = [
  { value: 'school_admin', label: 'Administrator Sekolah' },
  { value: 'principal', label: 'Kepala Sekolah' },
  { value: 'teacher_staff', label: 'Guru / Staf' },
  { value: 'student', label: 'Siswa' },
  { value: 'guardian', label: 'Wali Murid' },
];

const roleLabel = (role: string) => ROLES.find((item) => item.value === role)?.label ?? role;

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

function CredentialCard({ credential, onClose }: { credential: CreatedUser; onClose: () => void }) {
  const copy = () =>
    navigator.clipboard?.writeText(`${credential.username} / ${credential.temporaryPassword}`);
  return (
    <div className="credential">
      <div>
        <strong>Kredensial sementara — hanya tampil sekali</strong>
        <p>
          <code>{credential.username}</code> · <code>{credential.temporaryPassword}</code>
        </p>
        <p className="muted">
          Serahkan ke pengguna; mereka wajib mengganti password saat login pertama.
        </p>
      </div>
      <div className="row">
        <button type="button" onClick={copy}>
          Salin
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          Tutup
        </button>
      </div>
    </div>
  );
}

function LoginPage({ onDone }: { onDone: (user: SessionUser) => void }) {
  const [school, setSchool] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await login(school.trim(), username.trim(), password));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-screen place-items-center bg-background p-6">
      <form onSubmit={submit} className="w-full max-w-sm">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">SIMOS</CardTitle>
            <CardDescription>Masuk dengan akun sekolah Anda.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="school">Kode sekolah</Label>
              <Input
                id="school"
                value={school}
                onChange={(e) => setSchool(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="username">Username</Label>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? 'Memproses…' : 'Masuk'}
            </Button>
          </CardContent>
        </Card>
      </form>
    </main>
  );
}

function ChangePassword({
  onDone,
  onCancel,
  cancelLabel = 'Batal',
  intro,
}: {
  onDone: () => void;
  onCancel: () => void;
  cancelLabel?: string;
  intro?: React.ReactNode;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await changePassword(current, next);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      {intro}
      <h2>Ganti password</h2>
      <label>
        Password saat ini
        <input
          type="password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
          autoFocus
        />
      </label>
      <label>
        Password baru (minimal 12 karakter)
        <input
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          minLength={12}
          required
        />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button type="submit" disabled={busy}>
          Simpan
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </form>
  );
}

function SubRolePanel({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [catalog, setCatalog] = useState<SubRole[]>([]);
  const [current, setCurrent] = useState<UserPermissions | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [roles, permissions] = await Promise.all([listSubRoles(), getUserPermissions(user.id)]);
      setCatalog(roles);
      setCurrent(permissions);
    } catch (err) {
      setError(errorText(err));
    }
  }, [user.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (code: string, assigned: boolean) => {
    setError('');
    try {
      await (assigned ? removeSubRole(user.id, code) : addSubRole(user.id, code));
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const applicable = catalog.filter((role) => role.applies_to === user.role);

  return (
    <div className="card">
      <div className="row space">
        <h2>Sub-role: {user.full_name}</h2>
        <button type="button" className="ghost" onClick={onClose}>
          Tutup
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {current === null ? (
        <p className="muted">Memuat…</p>
      ) : applicable.length === 0 ? (
        <p className="muted">Tidak ada sub-role untuk peran {roleLabel(user.role)}.</p>
      ) : (
        <ul className="list">
          {applicable.map((role) => {
            const assigned = current.subRoles.includes(role.code);
            return (
              <li key={role.code} className="row space">
                <span>
                  {role.name} <code className="muted">{role.code}</code>
                </span>
                <button
                  type="button"
                  className={assigned ? 'ghost' : ''}
                  onClick={() => toggle(role.code, assigned)}
                >
                  {assigned ? 'Lepas' : 'Tambah'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {current && (
        <p className="muted small">
          Izin dari peran: {current.rolePermissions.join(', ') || '—'}
          <br />
          Izin dari sub-role: {current.subRolePermissions.join(', ') || '—'}
        </p>
      )}
    </div>
  );
}

function CreateUser({ onCreated }: { onCreated: (user: CreatedUser) => void }) {
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('teacher_staff');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const created = await createUser({
        fullName: fullName.trim(),
        role,
        ...(email.trim() ? { email: email.trim() } : {}),
      });
      setFullName('');
      setEmail('');
      onCreated(created);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>Buat pengguna</h2>
      <label>
        Nama lengkap
        <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
      </label>
      <label>
        Peran
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Email (opsional)
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Menyimpan…' : 'Buat pengguna'}
      </button>
    </form>
  );
}

function UsersPage({ onSessionChange }: { onSessionChange: () => void }) {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState('');
  const [credential, setCredential] = useState<CreatedUser | null>(null);
  const [selected, setSelected] = useState<UserRow | null>(null);
  const [changing, setChanging] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (search.trim()) params.set('q', search.trim());
    if (role) params.set('role', role);
    try {
      setRows(await listUsers(params.toString()));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [search, role]);

  useEffect(() => {
    void load();
  }, [load]);

  const reset = async (row: UserRow) => {
    if (!confirm(`Reset password ${row.username}? Semua sesinya akan dicabut.`)) return;
    try {
      const result = await resetPassword(row.id);
      setCredential({
        id: row.id,
        username: result.username,
        fullName: row.full_name,
        temporaryPassword: result.temporaryPassword,
      });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="layout">
      <section className="wide">
        <div className="row space">
          <h1>Pengguna</h1>
          <button type="button" className="ghost" onClick={() => setChanging(true)}>
            Ganti password saya
          </button>
        </div>

        {changing && (
          <ChangePassword
            onDone={() => {
              setChanging(false);
              onSessionChange();
            }}
            onCancel={() => setChanging(false)}
          />
        )}
        {credential && (
          <CredentialCard credential={credential} onClose={() => setCredential(null)} />
        )}
        {error && <p className="error">{error}</p>}

        <div className="card">
          <div className="row">
            <input
              placeholder="Cari nama atau username"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Semua peran</option>
              {ROLES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void load()}>
              Muat ulang
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Username</th>
                <th>Nama</th>
                <th>Peran</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <code>{row.username}</code>
                  </td>
                  <td>{row.full_name}</td>
                  <td>{roleLabel(row.role)}</td>
                  <td>
                    {row.status}
                    {row.must_change_password ? ' · wajib ganti password' : ''}
                  </td>
                  <td className="row">
                    <button type="button" className="ghost" onClick={() => setSelected(row)}>
                      Sub-role
                    </button>
                    <button type="button" className="ghost" onClick={() => void reset(row)}>
                      Reset password
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    Belum ada pengguna.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {selected && <SubRolePanel user={selected} onClose={() => setSelected(null)} />}
      </section>
      <aside>
        <CreateUser
          onCreated={(created) => {
            setCredential(created);
            void load();
          }}
        />
      </aside>
    </div>
  );
}

function PasswordGate({
  user,
  onDone,
  onLogout,
}: {
  user: SessionUser;
  onDone: () => void;
  onLogout: () => void;
}) {
  return (
    <main className="login">
      <ChangePassword
        cancelLabel="Keluar"
        onDone={onDone}
        onCancel={onLogout}
        intro={
          <>
            <h1>SIMOS</h1>
            <p className="muted">
              {user.fullName} · {user.username}
            </p>
            <p className="warn">Password Anda masih sementara. Ganti dulu sebelum melanjutkan.</p>
          </>
        }
      />
    </main>
  );
}

function ProfileCard({
  user,
  onSessionChange,
}: {
  user: SessionUser;
  onSessionChange: () => void;
}) {
  const [changing, setChanging] = useState(false);

  return (
    <div className="card">
      <h2>Akun saya</h2>
      <p>
        {user.fullName} · <code>{user.username}</code>
      </p>
      <p className="muted small">
        Peran: {user.roles.map(roleLabel).join(', ') || '—'}
        {user.permissions.length > 0 && ` · Izin: ${user.permissions.join(', ')}`}
      </p>
      <div className="row">
        <button type="button" className="ghost" onClick={() => setChanging(true)}>
          Ganti password
        </button>
      </div>
      {changing && (
        <ChangePassword
          onDone={() => {
            setChanging(false);
            onSessionChange();
          }}
          onCancel={() => setChanging(false)}
        />
      )}
      <p className="muted small">Belum ada menu untuk peran Anda.</p>
    </div>
  );
}

function TenantApp() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<'users' | 'academic' | 'students'>('users');

  const refreshMe = useCallback(async () => {
    try {
      const me = await call<SessionUser>('/v1/me');
      setUser(me);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    if (!hasSession()) {
      setReady(true);
      return;
    }
    void restore().then((me) => {
      setUser(me);
      setReady(true);
    });
  }, []);

  if (!ready)
    return (
      <main className="login">
        <p className="muted">Memuat…</p>
      </main>
    );
  if (!user) return <LoginPage onDone={setUser} />;
  if (user.mustChangePassword) {
    return (
      <PasswordGate
        user={user}
        onDone={() => void refreshMe()}
        onLogout={() => {
          void logout().then(() => setUser(null));
        }}
      />
    );
  }

  const canUsers = user.permissions.includes('user.read');
  const canAcademic = user.permissions.includes('academic.read');
  const canStudents = user.permissions.includes('student.read');
  const tabs = [
    ...(canUsers ? [{ id: 'users' as const, label: 'Pengguna' }] : []),
    ...(canAcademic ? [{ id: 'academic' as const, label: 'Akademik' }] : []),
    ...(canStudents ? [{ id: 'students' as const, label: 'Siswa' }] : []),
  ];
  const current = tabs.some((tab) => tab.id === page) ? page : tabs[0]?.id;

  return (
    <div className="app">
      <header>
        <strong>SIMOS</strong>
        <span className="muted">
          {user.fullName} · {user.username}
        </span>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            void logout().then(() => setUser(null));
          }}
        >
          Keluar
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      {tabs.length > 1 && (
        <nav className="tabs">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={current === tab.id ? 'active' : ''}
              onClick={() => setPage(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      )}
      {current === 'students' ? (
        <StudentsPage canManage={user.permissions.includes('student.manage')} />
      ) : current === 'academic' ? (
        <AcademicPage canManage={user.permissions.includes('academic.manage')} />
      ) : current === 'users' ? (
        <UsersPage onSessionChange={() => void refreshMe()} />
      ) : (
        <ProfileCard user={user} onSessionChange={() => void refreshMe()} />
      )}
    </div>
  );
}

export function App() {
  // Satu bundle, dua pintu: /platform dilindungi Cloudflare Access terpisah.
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/platform')) {
    return <PlatformApp />;
  }
  return <TenantApp />;
}
