import { useCallback, useEffect, useRef, useState } from 'react';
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
import { Label } from '@/components/ui/label.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table.js';
import {
  BookOpen,
  CalendarCheck,
  CircleCheck,
  CircleMinus,
  ClipboardList,
  Copy,
  Download,
  FileText,
  GraduationCap,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { AppShell, type NavItem } from './AppShell.js';
import { AuthLayout } from './components/common/auth-layout.js';
import { EmptyState } from './components/common/empty-state.js';
import { FormField } from './components/common/form-field.js';
import { PageHeader } from './components/common/page-header.js';
import { RowActions } from './components/common/row-actions.js';
import { StatCard } from './components/common/stat-card.js';
import { StatusBadge } from './components/common/status-badge.js';
import { Toaster } from './components/ui/sonner.js';
import { toast } from 'sonner';
import { PlatformApp } from './PlatformApp.js';
import { ExamsPage } from './ExamsPage.js';
import { QuestionsPage } from './QuestionsPage.js';
import { AcademicPage } from './AcademicPage.js';
import { StudentsPage } from './StudentsPage.js';
import { FinancePage } from './FinancePage.js';
import { AttendancePage } from './AttendancePage.js';
import { RolesPage } from './RolesPage.js';
import { UserAssignments } from './components/rbac/user-assignments.js';
import { downloadCsv } from './lib/csv.js';
import { ROLES, roleLabel } from './lib/roles.js';
import {
  ApiError,
  addSubRole,
  call,
  changePassword,
  createAssignment,
  createUser,
  deleteAssignment,
  getUserPermissions,
  hasSession,
  listFundComponents,
  listSubRoles,
  listUsers,
  login,
  logout,
  removeSubRole,
  resetPassword,
  restore,
  type CreatedUser,
  type FundComponent,
  type SessionUser,
  type SubRole,
  type UserPermissions,
  type UserRow,
} from './api.js';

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
    <Card className="mt-4 border-warn/40 bg-warn/10">
      <CardHeader className="flex flex-row items-start gap-3 space-y-0">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-warn/15 text-warn">
          <KeyRound className="size-4" aria-hidden="true" />
        </span>
        <div className="grid gap-1">
          <CardTitle className="text-base">Kredensial sementara (hanya tampil sekali)</CardTitle>
          <CardDescription>
            Serahkan ke pengguna; mereka wajib mengganti password saat login pertama.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid gap-1 rounded-lg border border-warn/30 bg-card px-3 py-2 text-sm">
          <span>
            <span className="text-muted-foreground">Username: </span>
            <code className="break-all">{credential.username}</code>
          </span>
          <span>
            <span className="text-muted-foreground">Password: </span>
            <code className="break-all">{credential.temporaryPassword}</code>
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={copy}>
            <Copy aria-hidden="true" />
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
            <Download aria-hidden="true" />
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
    <AuthLayout
      title="Masuk ke Ruang Didik"
      description="Gunakan kode sekolah dan akun yang diberikan administrator."
    >
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="school">Kode sekolah</Label>
          <Input
            id="school"
            value={school}
            onChange={(e) => setSchool(e.target.value)}
            autoComplete="organization"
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
            autoComplete="username"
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
            autoComplete="current-password"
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
      </form>
    </AuthLayout>
  );
}

function ChangePasswordForm({
  onDone,
  onCancel,
  cancelLabel = 'Batal',
}: {
  onDone: () => void;
  onCancel: () => void;
  cancelLabel?: string;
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
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="current-password">Password saat ini</Label>
        <Input
          id="current-password"
          type="password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password"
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
          autoComplete="new-password"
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
          {busy ? 'Menyimpan…' : 'Simpan'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </Button>
      </div>
    </form>
  );
}

function ChangePassword({
  onDone,
  onCancel,
  cancelLabel = 'Batal',
  intro,
  title = 'Ganti password',
}: {
  onDone: () => void;
  onCancel: () => void;
  cancelLabel?: string;
  intro?: React.ReactNode;
  title?: string | null;
}) {
  return (
    <Card>
      <CardHeader>
        {intro}
        {title !== null && <CardTitle className="text-lg">{title}</CardTitle>}
      </CardHeader>
      <CardContent>
        <ChangePasswordForm
          onDone={onDone}
          onCancel={onCancel}
          cancelLabel={cancelLabel}
        />
      </CardContent>
    </Card>
  );
}

function SubRolePanel({
  user,
  onClose,
  returnFocusRef,
}: {
  user: UserRow;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const [catalog, setCatalog] = useState<SubRole[]>([]);
  const [current, setCurrent] = useState<UserPermissions | null>(null);
  const [funds, setFunds] = useState<FundComponent[]>([]);
  const [busyRole, setBusyRole] = useState<string | null>(null);
  const [busyFund, setBusyFund] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [roles, permissions] = await Promise.all([listSubRoles(), getUserPermissions(user.id)]);
      setCatalog(roles);
      setCurrent(permissions);
      setFunds([]);
      if (permissions.subRoles.includes('waka_pengembangan')) {
        try {
          setFunds(await listFundComponents());
        } catch (err) {
          setError(errorText(err));
        }
      }
    } catch (err) {
      setError(errorText(err));
    }
  }, [user.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (subRole: SubRole, assigned: boolean) => {
    setError('');
    setBusyRole(subRole.id);
    try {
      await (assigned
        ? removeSubRole(user.id, subRole.id)
        : addSubRole(user.id, subRole.id));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyRole(null);
    }
  };

  const applicable = catalog.filter((role) => role.applies_to === user.role);
  const now = Date.now();
  const activeAssignments =
    current?.assignments.filter(
      (row) =>
        new Date(row.valid_from).getTime() <= now &&
        (row.valid_to === null || new Date(row.valid_to).getTime() > now),
    ) ?? [];
  const hasFundAccess = (fundId: string) =>
    activeAssignments.some(
      (row) =>
        row.permission_code === 'finance.expense.record' &&
        row.effect === 'grant' &&
        row.resource_type === 'fund_component' &&
        row.resource_id === fundId,
    );

  const toggleFund = async (fundId: string, granted: boolean) => {
    setError('');
    setBusyFund(fundId);
    try {
      if (granted) {
        const matches = activeAssignments.filter(
          (row) =>
            row.permission_code === 'finance.expense.record' &&
            row.effect === 'grant' &&
            row.resource_type === 'fund_component' &&
            row.resource_id === fundId,
        );
        await Promise.all(matches.map((row) => deleteAssignment(row.id)));
      } else {
        await createAssignment({
          userId: user.id,
          permission: 'finance.expense.record',
          effect: 'grant',
          resourceType: 'fund_component',
          resourceId: fundId,
        });
      }
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyFund(null);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-2xl"
        onCloseAutoFocus={(event) => {
          if (returnFocusRef.current) {
            event.preventDefault();
            returnFocusRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words">Sub-role: {user.full_name}</DialogTitle>
          <DialogDescription>
            {user.username} · {roleLabel(user.role)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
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
              const assigned = current.subRolesDetail.some((item) => item.id === role.id);
              return (
                <li key={role.id} className="flex items-center justify-between gap-3">
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {role.name}
                    <code className="text-xs text-muted-foreground">{role.code}</code>
                    <Badge variant={role.scope === 'global' ? 'secondary' : 'outline'}>
                      {role.scope === 'global' ? 'Global' : 'Sekolah'}
                    </Badge>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={assigned ? 'outline' : 'default'}
                    disabled={busyRole === role.id}
                    onClick={() => void toggle(role, assigned)}
                  >
                    {busyRole === role.id ? 'Memproses…' : assigned ? 'Lepas' : 'Tambah'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {current && (
          <p className="text-xs text-muted-foreground">
            Izin dari peran: {current.rolePermissions.join(', ') || 'Belum ada'}
            <br />
            Izin dari sub-role: {current.subRolePermissions.join(', ') || 'Belum ada'}
          </p>
        )}
        {current?.subRoles.includes('waka_pengembangan') && (
          <div className="grid gap-2 rounded-lg border border-border p-3">
            <div>
              <div className="text-sm font-medium">Akses dana pengeluaran</div>
              <p className="text-xs text-muted-foreground">
                Berikan izin finance.expense.record hanya pada dana yang boleh dicatat
                pengeluarannya oleh waka pengembangan.
              </p>
            </div>
            {funds.filter((fund) => fund.is_active).length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada komponen dana aktif.</p>
            ) : (
              <ul className="grid gap-2">
                {funds
                  .filter((fund) => fund.is_active)
                  .map((fund) => {
                    const granted = hasFundAccess(fund.id);
                    const busy = busyFund === fund.id;
                    return (
                      <li key={fund.id} className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2 text-sm">
                          {fund.name}
                          <Badge variant="secondary">{fund.code}</Badge>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant={granted ? 'outline' : 'default'}
                          disabled={busy}
                          onClick={() => void toggleFund(fund.id, granted)}
                        >
                          {busy ? 'Memproses…' : granted ? 'Lepas akses' : 'Beri akses'}
                        </Button>
                      </li>
                    );
                  })}
              </ul>
            )}
          </div>
        )}
        {current && <UserAssignments userId={user.id} current={current} onChanged={load} />}
        </div>
        <div className="flex justify-end border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CreateUser({
  onCreated,
  onCancel,
}: {
  onCreated: (user: CreatedUser) => void;
  onCancel: () => void;
}) {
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
    <form onSubmit={submit} className="grid gap-4">
      <FormField label="Nama lengkap" htmlFor="new-full-name">
        <Input
          id="new-full-name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          required
        />
      </FormField>
      <FormField label="Peran" htmlFor="new-role">
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger id="new-role" aria-label="Peran">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Menyimpan…' : 'Buat pengguna'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
      </div>
    </form>
  );
}

function UsersPage({
  onSessionChange,
  canCreate,
  canResetPassword,
  canManageRoles,
}: {
  onSessionChange: () => void;
  canCreate: boolean;
  canResetPassword: boolean;
  canManageRoles: boolean;
}) {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [credential, setCredential] = useState<CreatedUser | null>(null);
  const [selected, setSelected] = useState<UserRow | null>(null);
  const [changing, setChanging] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const resetReturnRef = useRef<HTMLButtonElement | null>(null);
  const subRoleReturnRef = useRef<HTMLButtonElement | null>(null);
  const passwordReturnRef = useRef<HTMLButtonElement | null>(null);
  const createReturnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (search.trim()) params.set('q', search.trim());
    if (role !== 'all') params.set('role', role);
    setLoading(true);
    setError('');
    try {
      setRows(await listUsers(params.toString()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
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

  const hasFilter = Boolean(search.trim() || role !== 'all');
  const canActOnUsers = canResetPassword || canManageRoles;

  return (
    <div className="grid gap-4">
      <section className="grid min-w-0 gap-4">
        <PageHeader
          title="Pengguna"
          description="Kelola akun sekolah, kredensial sekali tampil, dan sub-role pengguna."
        >
          {canCreate && (
            <Button
              ref={createReturnRef}
              type="button"
              size="sm"
              onClick={() => setCreateOpen(true)}
            >
              <Plus aria-hidden="true" /> Buat pengguna
            </Button>
          )}
          <Button
            ref={passwordReturnRef}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setChanging(true)}
          >
            Ganti password saya
          </Button>
        </PageHeader>

        {credential && (
          <CredentialCard credential={credential} onClose={() => setCredential(null)} />
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            label="Pengguna ditampilkan"
            value={loading ? '…' : rows.length}
            icon={Users}
            hint="Sesuai filter saat ini"
          />
          <StatCard
            label="Aktif"
            value={loading ? '…' : rows.filter((row) => row.status === 'active').length}
            icon={CircleCheck}
            hint="Sesuai filter saat ini"
          />
          <StatCard
            label="Wajib ganti password"
            value={loading ? '…' : rows.filter((row) => row.must_change_password).length}
            icon={KeyRound}
            hint="Sesuai filter saat ini"
          />
        </div>

        <Card className="min-w-0">
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative w-full sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  className="pl-9"
                  placeholder="Cari nama atau username"
                  aria-label="Cari pengguna"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Select value={role} onValueChange={setRole}>
                <SelectTrigger className="w-full sm:w-48" aria-label="Filter peran">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua peran</SelectItem>
                  {ROLES.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                className="sm:ml-auto"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw aria-hidden="true" />
                Muat ulang
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-xs text-muted-foreground md:hidden">
              Geser tabel untuk melihat semua kolom.
            </p>
            {loading && (
              <p role="status" className="sr-only">
                Memuat pengguna…
              </p>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pengguna</TableHead>
                  <TableHead>Peran</TableHead>
                  <TableHead>Status</TableHead>
                  {canActOnUsers && (
                    <TableHead>
                      <span className="sr-only">Aksi</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading
                  ? Array.from({ length: 3 }).map((_, index) => (
                      <TableRow key={`loading-${index}`}>
                        <TableCell>
                          <Skeleton className="h-4 w-40" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="h-4 w-28" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="h-6 w-20 rounded-full" />
                        </TableCell>
                        {canActOnUsers && (
                          <TableCell>
                            <Skeleton className="ml-auto size-8" />
                          </TableCell>
                        )}
                      </TableRow>
                    ))
                  : rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>
                          <div className="grid gap-0.5">
                            <span className="block max-w-[260px] truncate" title={row.full_name}>
                              {row.full_name}
                            </span>
                            <code
                              className="block max-w-[260px] truncate text-xs text-muted-foreground"
                              title={row.username}
                            >
                              {row.username}
                            </code>
                          </div>
                        </TableCell>
                        <TableCell>{roleLabel(row.role)}</TableCell>
                        <TableCell>
                          <div className="grid gap-1">
                            <StatusBadge
                              tone={row.status === 'active' ? 'success' : 'outline'}
                              icon={
                                row.status === 'active'
                                  ? CircleCheck
                                  : row.status === 'locked'
                                    ? Lock
                                    : CircleMinus
                              }
                            >
                              {ACCOUNT_STATUS[row.status] ?? row.status}
                            </StatusBadge>
                            {row.must_change_password && (
                              <span className="text-xs text-muted-foreground">
                                wajib ganti password
                              </span>
                            )}
                          </div>
                        </TableCell>
                        {canActOnUsers && (
                          <TableCell>
                            <RowActions
                              label={`Aksi untuk ${row.username}`}
                              items={[
                                ...(canManageRoles
                                  ? [
                                      {
                                        label: 'Sub-role',
                                        onSelect: (
                                          trigger: HTMLButtonElement | null,
                                        ) => {
                                          subRoleReturnRef.current = trigger;
                                          setSelected(row);
                                        },
                                      },
                                    ]
                                  : []),
                                ...(canResetPassword
                                  ? [
                                      {
                                        label: 'Reset password',
                                        onSelect: (
                                          trigger: HTMLButtonElement | null,
                                        ) => {
                                          resetReturnRef.current = trigger;
                                          setResetTarget(row);
                                        },
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                {!loading && rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={canActOnUsers ? 4 : 3}>
                      <EmptyState
                        icon={Users}
                        title={
                          hasFilter ? 'Tidak ada pengguna yang cocok' : 'Belum ada pengguna'
                        }
                        description={
                          hasFilter
                            ? 'Coba kata kunci lain atau pilih semua peran.'
                            : canCreate
                              ? 'Buat akun pertama lewat tombol Buat pengguna.'
                              : 'Belum ada akun yang dapat ditampilkan.'
                        }
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {selected && canManageRoles && (
          <SubRolePanel
            user={selected}
            returnFocusRef={subRoleReturnRef}
            onClose={() => setSelected(null)}
          />
        )}

        {canResetPassword && (
          <AlertDialog
            open={Boolean(resetTarget)}
            onOpenChange={(open) => {
              if (!open) setResetTarget(null);
            }}
          >
            <AlertDialogContent
              onCloseAutoFocus={(event) => {
                if (resetReturnRef.current) {
                  event.preventDefault();
                  resetReturnRef.current.focus();
                }
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle className="break-words">
                  Reset password {resetTarget?.username}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Semua sesi pengguna ini dicabut dan password sementara baru hanya tampil sekali.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Batal</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => void confirmReset()}>
                  Reset
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </section>

      <Dialog
        open={changing}
        onOpenChange={(open) => {
          if (!open) setChanging(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (passwordReturnRef.current) {
              event.preventDefault();
              passwordReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Ganti password</DialogTitle>
            <DialogDescription>
              Perbarui password akun Anda. Minimal 12 karakter.
            </DialogDescription>
          </DialogHeader>
          <ChangePasswordForm
            onDone={() => {
              setChanging(false);
              onSessionChange();
            }}
            onCancel={() => setChanging(false)}
          />
        </DialogContent>
      </Dialog>

      {canCreate && (
        <Dialog
          open={createOpen}
          onOpenChange={(open) => {
            if (!open) setCreateOpen(false);
          }}
        >
          <DialogContent
            className="max-h-[92vh] overflow-y-auto"
            onCloseAutoFocus={(event) => {
              if (createReturnRef.current) {
                event.preventDefault();
                createReturnRef.current.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>Buat pengguna</DialogTitle>
              <DialogDescription>
                Akun baru memakai password sementara yang hanya tampil sekali.
              </DialogDescription>
            </DialogHeader>
            <CreateUser
              onCreated={(created) => {
                setCreateOpen(false);
                setCredential(created);
                void load();
              }}
              onCancel={() => setCreateOpen(false)}
            />
          </DialogContent>
        </Dialog>
      )}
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
    <AuthLayout
      title="Ganti password sementara"
      description={`${user.fullName} · ${user.username}`}
    >
      <ChangePassword
        title={null}
        cancelLabel="Keluar"
        onDone={onDone}
        onCancel={onLogout}
        intro={
          <p className="text-sm text-warn">
            Password Anda masih sementara. Ganti dulu sebelum melanjutkan.
          </p>
        }
      />
    </AuthLayout>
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
          <ChangePasswordForm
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
    'users' | 'roles' | 'academic' | 'questions' | 'exams' | 'students' | 'attendance' | 'finance'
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
  const canManageRoles = user.permissions.includes('role.manage');
  const canAcademic = user.permissions.includes('academic.read');
  const canQuestions = user.permissions.includes('exam.read');
  const canExams = user.permissions.includes('exam.read');
  const canStudents = user.permissions.includes('student.read');
  const canAttendance = user.permissions.includes('attendance.read');
  const canFinance =
    user.permissions.includes('finance.read') ||
    user.permissions.includes('finance.report.read') ||
    user.permissions.includes('finance.expense.record') ||
    user.permissions.includes('finance.expense.approve');
  const tabs: NavItem[] = [
    ...(canUsers ? [{ id: 'users', label: 'Pengguna', icon: Users }] : []),
    ...(canManageRoles ? [{ id: 'roles', label: 'Peran & Izin', icon: ShieldCheck }] : []),
    ...(canAcademic ? [{ id: 'academic', label: 'Akademik', icon: BookOpen }] : []),
    ...(canQuestions ? [{ id: 'questions', label: 'Bank Soal', icon: FileText }] : []),
    ...(canExams ? [{ id: 'exams', label: 'Ujian', icon: ClipboardList }] : []),
    ...(canStudents ? [{ id: 'students', label: 'Siswa', icon: GraduationCap }] : []),
    ...(canAttendance ? [{ id: 'attendance', label: 'Absensi', icon: CalendarCheck }] : []),
    ...(canFinance ? [{ id: 'finance', label: 'Keuangan', icon: Wallet }] : []),
  ];
  const current = tabs.some((tab) => tab.id === page) ? page : tabs[0]?.id;

  return (
    <AppShell
      user={`${user.fullName} · ${user.username}`}
      items={tabs}
      current={current}
      onSelect={(id) =>
        setPage(
          id as
            | 'users'
            | 'roles'
            | 'academic'
            | 'questions'
            | 'exams'
            | 'students'
            | 'attendance'
            | 'finance',
        )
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
          canClosePeriod={user.permissions.includes('finance.period.close')}
          canReadFinance={user.permissions.includes('finance.read')}
        />
      ) : current === 'students' ? (
        <StudentsPage canManage={user.permissions.includes('student.manage')} />
      ) : current === 'attendance' ? (
        <AttendancePage
          canManageDevices={user.permissions.includes('device.manage')}
          canCorrect={user.permissions.includes('attendance.correct')}
          canManage={user.permissions.includes('attendance.manage')}
        />
      ) : current === 'academic' ? (
        <AcademicPage canManage={user.permissions.includes('academic.manage')} />
      ) : current === 'questions' ? (
        <QuestionsPage canManage={user.permissions.includes('exam.manage')} />
      ) : current === 'exams' ? (
        <ExamsPage
          canManage={user.permissions.includes('exam.manage')}
          canPublish={user.permissions.includes('exam.publish')}
        />
      ) : current === 'roles' ? (
        <RolesPage onSessionChange={() => void refreshMe()} />
      ) : current === 'users' ? (
        <UsersPage
          onSessionChange={() => void refreshMe()}
          canCreate={user.permissions.includes('user.create')}
          canResetPassword={user.permissions.includes('user.reset_password')}
          canManageRoles={canManageRoles}
        />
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
