import { useCallback, useEffect, useState } from 'react';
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

import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table.js';
import { selectClass } from './lib/ui.js';
import { BookOpen, ClipboardList, FileText, GraduationCap, Users, Wallet } from 'lucide-react';
import { AppShell, type NavItem } from './AppShell.js';
import { EmptyState } from './components/common/empty-state.js';
import { FormField } from './components/common/form-field.js';
import { PageHeader } from './components/common/page-header.js';
import { RowActions } from './components/common/row-actions.js';
import { StatusBadge } from './components/common/status-badge.js';
import { Toaster } from './components/ui/sonner.js';
import { toast } from 'sonner';
import { PlatformApp } from './PlatformApp.js';
import { ExamsPage } from './ExamsPage.js';
import { QuestionsPage } from './QuestionsPage.js';
import { AcademicPage } from './AcademicPage.js';
import { StudentsPage } from './StudentsPage.js';
import { FinancePage } from './FinancePage.js';
import { downloadCsv } from './lib/csv.js';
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

const ACCOUNT_STATUS: Record<string, string> = {
  active: 'Aktif',
  inactive: 'Nonaktif',
  locked: 'Terkunci',
};

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

function CredentialCard({ credential, onClose }: { credential: CreatedUser; onClose: () => void }) {
  const copy = () =>
    navigator.clipboard?.writeText(`${credential.username} / ${credential.temporaryPassword}`);

  return (
    <Card className="mt-3 border-warn/60 bg-warn/10">
      <CardHeader>
        <CardTitle className="text-base">Kredensial sementara — hanya tampil sekali</CardTitle>
        <CardDescription>
          Serahkan ke pengguna; mereka wajib mengganti password saat login pertama.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <code>{credential.username}</code> · <code>{credential.temporaryPassword}</code>
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={copy}>
            Salin
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              downloadCsv(
                `kredensial-${credential.username}.csv`,
                ['nama', 'username', 'password'],
                [[credential.fullName, credential.username, credential.temporaryPassword]],
              )
            }
          >
            Unduh CSV
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </CardContent>
    </Card>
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
            <img src="/logo-ruang-didik-v4.svg" alt="" className="mb-3 size-12 rounded-xl" />
            <CardTitle className="text-2xl">Ruang Didik</CardTitle>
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
    <form onSubmit={submit}>
      <Card>
        <CardHeader>
          {intro}
          <CardTitle className="text-lg">Ganti password</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="current-password">Password saat ini</Label>
            <Input
              id="current-password"
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-password">Password baru (minimal 12 karakter)</Label>
            <Input
              id="new-password"
              type="password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              minLength={12}
              required
            />
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              Simpan
            </Button>
            <Button type="button" variant="outline" onClick={onCancel}>
              {cancelLabel}
            </Button>
          </div>
        </CardContent>
      </Card>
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
    <Card className="mt-3">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="text-lg">Sub-role: {user.full_name}</CardTitle>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>
          Tutup
        </Button>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {current === null ? (
          <p className="text-sm text-muted-foreground">Memuat…</p>
        ) : applicable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Tidak ada sub-role untuk peran {roleLabel(user.role)}.
          </p>
        ) : (
          <ul className="grid gap-2">
            {applicable.map((role) => {
              const assigned = current.subRoles.includes(role.code);
              return (
                <li key={role.code} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-sm">
                    {role.name}
                    <Badge variant="secondary">{role.code}</Badge>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={assigned ? 'outline' : 'default'}
                    onClick={() => void toggle(role.code, assigned)}
                  >
                    {assigned ? 'Lepas' : 'Tambah'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {current && (
          <p className="text-xs text-muted-foreground">
            Izin dari peran: {current.rolePermissions.join(', ') || '—'}
            <br />
            Izin dari sub-role: {current.subRolePermissions.join(', ') || '—'}
          </p>
        )}
      </CardContent>
    </Card>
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
      toast.success(`Akun ${created.username} dibuat; kredensial tampil sekali`);
      onCreated(created);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Buat pengguna</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <FormField label="Nama lengkap" htmlFor="new-full-name">
            <Input
              id="new-full-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          </FormField>
          <FormField label="Peran" htmlFor="new-role">
            <select
              id="new-role"
              className={selectClass}
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              {ROLES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Email (opsional)" htmlFor="new-email">
            <Input
              id="new-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Buat pengguna'}
          </Button>
        </CardContent>
      </Card>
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
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);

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

  const confirmReset = async () => {
    const row = resetTarget;
    if (!row) return;
    setResetTarget(null);
    try {
      const result = await resetPassword(row.id);
      toast.success(`Password ${result.username} direset`);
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
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_336px]">
      <section className="grid min-w-0 gap-4">
        <PageHeader
          title="Pengguna"
          description="Kelola akun sekolah, kredensial sekali tampil, dan sub-role pengguna."
        >
          <Button type="button" size="sm" variant="outline" onClick={() => setChanging(true)}>
            Ganti password saya
          </Button>
        </PageHeader>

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
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Card className="min-w-0">
          <CardHeader>
            <div className="flex flex-wrap gap-2">
              <Input
                className="max-w-xs"
                placeholder="Cari nama atau username"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className={selectClass}
                value={role}
                onChange={(e) => setRole(e.target.value)}
                aria-label="Filter peran"
              >
                <option value="">Semua peran</option>
                {ROLES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
              <Button type="button" variant="outline" onClick={() => void load()}>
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
                  <TableHead>Pengguna</TableHead>
                  <TableHead>Peran</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="grid gap-0.5">
                        <span>{row.full_name}</span>
                        <code className="text-xs text-muted-foreground">{row.username}</code>
                      </div>
                    </TableCell>
                    <TableCell>{roleLabel(row.role)}</TableCell>
                    <TableCell>
                      <div className="grid gap-0.5">
                        <StatusBadge tone={row.status === 'active' ? 'success' : 'outline'}>
                          {ACCOUNT_STATUS[row.status] ?? row.status}
                        </StatusBadge>
                        {row.must_change_password && (
                          <span className="text-xs text-muted-foreground">
                            wajib ganti password
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <RowActions
                        label={`Aksi untuk ${row.username}`}
                        items={[
                          { label: 'Sub-role', onSelect: () => setSelected(row) },
                          { label: 'Reset password', onSelect: () => setResetTarget(row) },
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4}>
                      <EmptyState
                        icon={Users}
                        title="Belum ada pengguna"
                        description="Buat akun pertama lewat panel di samping."
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {selected && <SubRolePanel user={selected} onClose={() => setSelected(null)} />}

        <AlertDialog
          open={Boolean(resetTarget)}
          onOpenChange={(open) => {
            if (!open) setResetTarget(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset password {resetTarget?.username}?</AlertDialogTitle>
              <AlertDialogDescription>
                Semua sesi pengguna ini dicabut dan password sementara baru hanya tampil sekali.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <AlertDialogAction onClick={() => void confirmReset()}>Reset</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
      <aside className="min-w-0 xl:sticky xl:top-20">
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
    <main className="grid min-h-screen place-items-center bg-background p-6">
      <div className="w-full max-w-md">
        <ChangePassword
          cancelLabel="Keluar"
          onDone={onDone}
          onCancel={onLogout}
          intro={
            <div className="mb-2 grid gap-1">
              <CardTitle className="text-2xl">Ruang Didik</CardTitle>
              <p className="text-sm text-muted-foreground">
                {user.fullName} · {user.username}
              </p>
              <p className="text-sm text-warn">
                Password Anda masih sementara. Ganti dulu sebelum melanjutkan.
              </p>
            </div>
          }
        />
      </div>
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
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-lg">Akun saya</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="text-sm">
          {user.fullName} · <code>{user.username}</code>
        </p>
        <div className="flex flex-wrap gap-1">
          {user.roles.map((role) => (
            <Badge key={role} variant="secondary">
              {roleLabel(role)}
            </Badge>
          ))}
        </div>
        {user.permissions.length > 0 && (
          <p className="text-xs text-muted-foreground">Izin: {user.permissions.join(', ')}</p>
        )}
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => setChanging(true)}>
            Ganti password
          </Button>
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
        <p className="text-xs text-muted-foreground">Belum ada menu untuk peran Anda.</p>
      </CardContent>
    </Card>
  );
}

function TenantApp() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<
    'users' | 'academic' | 'questions' | 'exams' | 'students' | 'finance'
  >('users');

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
      <main className="grid min-h-screen place-items-center bg-background">
        <p className="text-muted-foreground">Memuat…</p>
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
  const canQuestions = user.permissions.includes('exam.read');
  const canExams = user.permissions.includes('exam.read');
  const canStudents = user.permissions.includes('student.read');
  const canFinance =
    user.permissions.includes('finance.read') || user.permissions.includes('finance.report.read');
  const tabs: NavItem[] = [
    ...(canUsers ? [{ id: 'users', label: 'Pengguna', icon: Users }] : []),
    ...(canAcademic ? [{ id: 'academic', label: 'Akademik', icon: BookOpen }] : []),
    ...(canQuestions ? [{ id: 'questions', label: 'Bank Soal', icon: FileText }] : []),
    ...(canExams ? [{ id: 'exams', label: 'Ujian', icon: ClipboardList }] : []),
    ...(canStudents ? [{ id: 'students', label: 'Siswa', icon: GraduationCap }] : []),
    ...(canFinance ? [{ id: 'finance', label: 'Keuangan', icon: Wallet }] : []),
  ];
  const current = tabs.some((tab) => tab.id === page) ? page : tabs[0]?.id;

  return (
    <AppShell
      user={`${user.fullName} · ${user.username}`}
      items={tabs}
      current={current}
      onSelect={(id) =>
        setPage(id as 'users' | 'academic' | 'questions' | 'exams' | 'students' | 'finance')
      }
      onLogout={() => {
        void logout().then(() => setUser(null));
      }}
    >
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {current === 'finance' ? (
        <FinancePage
          canManage={user.permissions.includes('finance.manage')}
          canRecord={user.permissions.includes('finance.payment.record')}
          canApprove={user.permissions.includes('finance.expense.approve')}
          canReport={user.permissions.includes('finance.report.read')}
        />
      ) : current === 'students' ? (
        <StudentsPage canManage={user.permissions.includes('student.manage')} />
      ) : current === 'academic' ? (
        <AcademicPage canManage={user.permissions.includes('academic.manage')} />
      ) : current === 'questions' ? (
        <QuestionsPage canManage={user.permissions.includes('exam.manage')} />
      ) : current === 'exams' ? (
        <ExamsPage
          canManage={user.permissions.includes('exam.manage')}
          canPublish={user.permissions.includes('exam.publish')}
        />
      ) : current === 'users' ? (
        <UsersPage onSessionChange={() => void refreshMe()} />
      ) : (
        <ProfileCard user={user} onSessionChange={() => void refreshMe()} />
      )}
    </AppShell>
  );
}

export function App() {
  // Satu bundle, dua pintu: /platform dilindungi Cloudflare Access terpisah.
  const platform =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/platform');
  return (
    <>
      {platform ? <PlatformApp /> : <TenantApp />}
      <Toaster />
    </>
  );
}
