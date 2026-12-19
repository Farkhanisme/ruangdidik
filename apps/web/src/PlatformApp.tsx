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
import { Plus, School as SchoolIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { downloadCsv } from './lib/csv.js';
import { EmptyState } from './components/common/empty-state.js';
import { FormField } from './components/common/form-field.js';
import { PageHeader } from './components/common/page-header.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { toast } from 'sonner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table.js';
import {
  PlatformError,
  addSchoolAdmin,
  changePlatformPassword,
  createSchool,
  forgetPlatform,
  getPlatformMetrics,
  hasPlatformSession,
  listSchools,
  platformLogin,
  platformLogout,
  platformMe,
  setSchoolStatus,
  type Credential,
  type PlatformMetrics,
  type PlatformUser,
  type School,
} from './platformApi.js';
import { ThemeToggle } from './ThemeToggle.js';
import { PlatformRolesPage } from './PlatformRolesPage.js';

const errorText = (error: unknown) =>
  error instanceof PlatformError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS_LABEL: Record<string, string> = {
  active: 'Aktif',
  suspended: 'Ditangguhkan',
  archived: 'Diarsipkan',
};

function Login({ onDone }: { onDone: (user: PlatformUser) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await platformLogin(username.trim(), password));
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
            <CardTitle className="text-2xl">Ruang Didik · Platform</CardTitle>
            <CardDescription>
              Halaman ini dibuka lewat Cloudflare Access (path <code>/platform</code>).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="platform-username">Username</Label>
              <Input
                id="platform-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="platform-password">Password</Label>
              <Input
                id="platform-password"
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

function CredentialBanner({
  title,
  credential,
  onClose,
}: {
  title: string;
  credential: Credential;
  onClose: () => void;
}) {
  return (
    <Card className="border-warn/60 bg-warn/10">
      <CardHeader>
        <CardTitle className="text-base">{title} (hanya tampil sekali)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="break-all text-sm">
          <code>{credential.username}</code> · <code>{credential.temporaryPassword}</code>
        </p>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <Button
            type="button"
            className="w-full sm:w-auto"
            onClick={() =>
              navigator.clipboard?.writeText(
                `${credential.username} / ${credential.temporaryPassword}`,
              )
            }
          >
            Salin
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() =>
              downloadCsv(
                `kredensial-${credential.username}.csv`,
                ['nama', 'username', 'password'],
                [[title, credential.username, credential.temporaryPassword]],
              )
            }
          >
            Unduh CSV
          </Button>
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={onClose}>
            Tutup
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function CreateSchool({
  onCreated,
  onCancel,
}: {
  onCreated: (school: School, credential: Credential | null) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [level, setLevel] = useState('MTs');
  const [adminName, setAdminName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const created = await createSchool({
        code: code.trim(),
        name: name.trim(),
        level,
        ...(adminName.trim() ? { admin: { fullName: adminName.trim() } } : {}),
      });
      setCode('');
      setName('');
      setAdminName('');
      toast.success(`Sekolah ${created.name} dibuat`);
      onCreated(created, created.admin);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <FormField label="Kode sekolah (3–8 huruf/angka)" htmlFor="school-code">
        <Input
          id="school-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          minLength={3}
          maxLength={8}
          required
        />
      </FormField>
      <FormField label="Nama sekolah" htmlFor="school-name">
        <Input
          id="school-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </FormField>
      <FormField label="Jenjang" htmlFor="school-level">
        <Select value={level} onValueChange={setLevel}>
          <SelectTrigger id="school-level" aria-label="Jenjang">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="MTs">MTs</SelectItem>
            <SelectItem value="MA">MA</SelectItem>
            <SelectItem value="SMP">SMP</SelectItem>
            <SelectItem value="SMA">SMA</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
      <FormField label="Nama admin pertama (opsional)" htmlFor="school-admin">
        <Input
          id="school-admin"
          value={adminName}
          onChange={(e) => setAdminName(e.target.value)}
        />
      </FormField>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Menyimpan…' : 'Buat sekolah'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
      </div>
    </form>
  );
}

function SchoolsPage() {
  const [rows, setRows] = useState<School[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [credential, setCredential] = useState<{ title: string; value: Credential } | null>(null);
  const [adminTarget, setAdminTarget] = useState<School | null>(null);
  const [adminName, setAdminName] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [statusTarget, setStatusTarget] = useState<School | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const createReturnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (search.trim()) params.set('q', search.trim());
    if (status !== 'all') params.set('status', status);
    setLoading(true);
    setError('');
    try {
      setRows(await listSchools(params.toString()));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitAdmin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adminTarget) return;
    setAddBusy(true);
    setError('');
    try {
      const created = await addSchoolAdmin(adminTarget.id, adminName.trim());
      toast.success(`Admin ${adminTarget.code} dibuat; kredensial tampil sekali`);
      setCredential({ title: `Admin ${adminTarget.code}`, value: created });
      setAdminTarget(null);
      setAdminName('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAddBusy(false);
    }
  };

  const confirmStatus = async () => {
    const school = statusTarget;
    if (!school) return;
    setStatusTarget(null);
    const next = school.status === 'active' ? 'suspended' : 'active';
    try {
      await setSchoolStatus(school.id, next);
      toast.success(`${school.name} ${next === 'active' ? 'diaktifkan' : 'dinonaktifkan'}`);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="grid gap-4">
      <section className="grid min-w-0 gap-4">
        <PageHeader
          title="Sekolah"
          description="Onboarding sekolah baru, admin pertama, dan status aktif."
        >
          <Button
            ref={createReturnRef}
            type="button"
            size="sm"
            onClick={() => setCreateOpen(true)}
          >
            <Plus aria-hidden="true" /> Buat sekolah
          </Button>
        </PageHeader>
        {credential && (
          <CredentialBanner
            title={credential.title}
            credential={credential.value}
            onClose={() => setCredential(null)}
          />
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <Input
                className="w-full sm:max-w-xs"
                placeholder="Cari kode atau nama"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="w-full sm:w-48" aria-label="Filter status sekolah">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua status</SelectItem>
                  <SelectItem value="active">Aktif</SelectItem>
                  <SelectItem value="suspended">Ditangguhkan</SelectItem>
                  <SelectItem value="archived">Diarsipkan</SelectItem>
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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kode</TableHead>
                  <TableHead>Nama</TableHead>
                  <TableHead>Jenjang</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && <TableLoadingRows columns={5} label="Memuat sekolah…" />}
                {!loading &&
                  rows.map((school) => (
                  <TableRow key={school.id}>
                    <TableCell>
                      <code>{school.code}</code>
                    </TableCell>
                    <TableCell>{school.name}</TableCell>
                    <TableCell>{school.level}</TableCell>
                    <TableCell>
                      <Badge variant={school.status === 'active' ? 'secondary' : 'outline'}>
                        {STATUS_LABEL[school.status] ?? school.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setAdminTarget(school);
                            setAdminName('');
                          }}
                        >
                          Tambah admin
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setStatusTarget(school)}
                        >
                          {school.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {!loading && rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <EmptyState
                        icon={SchoolIcon}
                        title="Belum ada sekolah"
                        description="Buat sekolah lewat tombol Buat sekolah; admin pertama mendapat kredensial sekali."
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) setCreateOpen(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            if (createReturnRef.current) {
              event.preventDefault();
              createReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Buat sekolah</DialogTitle>
            <DialogDescription>
              Onboarding tenant baru. Admin pertama opsional mendapat kredensial sekali tampil.
            </DialogDescription>
          </DialogHeader>
          <CreateSchool
            onCreated={(school, created) => {
              setCreateOpen(false);
              if (created) setCredential({ title: `Admin ${school.code}`, value: created });
              void load();
            }}
            onCancel={() => setCreateOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(adminTarget)}
        onOpenChange={(open) => {
          if (!open) setAdminTarget(null);
        }}
      >
        <DialogContent>
          <form onSubmit={submitAdmin} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Admin baru untuk {adminTarget?.name}</DialogTitle>
              <DialogDescription>
                Akun dengan peran administrator sekolah akan dibuat; kredensialnya tampil sekali.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="new-admin-name">Nama lengkap</Label>
              <Input
                id="new-admin-name"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                required
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdminTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={addBusy || !adminName.trim()}>
                {addBusy ? 'Menyimpan…' : 'Buat admin'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => {
          if (!open) setStatusTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {statusTarget?.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'} {statusTarget?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {statusTarget?.status === 'active'
                ? 'Semua sesi pengguna sekolah ini langsung dicabut dan login ditolak.'
                : 'Sekolah dapat kembali login setelah diaktifkan.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmStatus()}>Lanjutkan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ChangePassword({ onDone, onLogout }: { onDone: () => void; onLogout: () => void }) {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirm) {
      setError('Ulangi password baru dengan tepat');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await changePlatformPassword(currentPassword, newPassword);
      onDone();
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
            <CardTitle className="text-2xl">Ganti password</CardTitle>
            <CardDescription>Akun platform masih memakai password sementara.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="platform-current">Password saat ini</Label>
              <Input
                id="platform-current"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrent(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="platform-new">Password baru (min. 12 karakter)</Label>
              <Input
                id="platform-new"
                type="password"
                minLength={12}
                value={newPassword}
                onChange={(e) => setNew(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="platform-confirm">Ulangi password baru</Label>
              <Input
                id="platform-confirm"
                type="password"
                minLength={12}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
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
              <Button type="button" variant="outline" onClick={onLogout}>
                Keluar
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </main>
  );
}

function SystemHealth() {
  const [data, setData] = useState<PlatformMetrics | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      setData(await getPlatformMetrics());
      setError('');
    } catch (err) {
      setError(
        err instanceof PlatformError ? `${err.message} (${err.code})` : 'Gagal memuat metrik',
      );
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const uptime = data
    ? `${Math.floor(data.process.uptimeSeconds / 3600)}j ${Math.floor((data.process.uptimeSeconds % 3600) / 60)}m`
    : '—';
  const outboxAge = data?.database.outboxOldestSeconds
    ? `${Math.round(data.database.outboxOldestSeconds / 60)} mnt`
    : '<1 mnt';
  const window = data?.process.window;

  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <CardTitle className="text-base">Kesehatan sistem</CardTitle>
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          disabled={busy}
          onClick={() => void load()}
        >
          {busy ? 'Memuat…' : 'Muat ulang'}
        </Button>
      </CardHeader>
      <CardContent>
        {error && (
          <Alert variant="destructive" className="mb-3">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {data && (
          <div className="grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Uptime', uptime],
              ['Request 5 mnt', String(window?.requests ?? 0)],
              ['Error 5xx', `${window?.errorRatePct ?? 0}%`],
              ['p95', `${window?.p95Ms ?? 0} ms`],
              ['Outbox', `${data.database.outboxPending ?? 0} · ${outboxAge}`],
              ['Sesi aktif', String(data.database.activeSessions ?? 0)],
              ['Sekolah', String(data.database.schools ?? 0)],
              ['Siswa', String(data.database.students ?? 0)],
              ['Pengguna', String(data.database.users ?? 0)],
              ['Ujian', String(data.database.exams ?? 0)],
              ['RSS', `${data.process.memoryRssMb} MB`],
              ['Total request', String(data.process.requests.total)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-border p-2">
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className="font-semibold">{value}</div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function PlatformApp() {
  const [user, setUser] = useState<PlatformUser | null>(null);
  const [ready, setReady] = useState(false);
  const [section, setSection] = useState<'schools' | 'roles'>('schools');

  useEffect(() => {
    // Sesi platform hanya dicek lewat refresh token; halaman ini selalu di balik Access.
    if (!hasPlatformSession()) {
      setReady(true);
      return;
    }
    void platformMe()
      .then(setUser)
      .catch(() => forgetPlatform())
      .finally(() => setReady(true));
  }, []);

  if (!ready)
    return (
      <main className="grid min-h-screen place-items-center bg-background">
        <p className="text-muted-foreground">Memuat…</p>
      </main>
    );
  if (!user) return <Login onDone={setUser} />;
  if (user.mustChangePassword) {
    return (
      <ChangePassword
        onDone={() => setUser({ ...user, mustChangePassword: false })}
        onLogout={() => {
          void platformLogout().then(() => setUser(null));
        }}
      />
    );
  }

  return (
    <div className="mx-auto max-w-[1240px] px-5 pt-5 pb-12">
      <header className="mb-4 flex items-center gap-3 border-b border-border pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="/logo-ruang-didik-v4.svg" alt="" className="size-7 shrink-0 rounded-lg" />
          <strong className="truncate text-[15px] font-bold tracking-tight">
            Ruang Didik · Platform
          </strong>
        </div>
        <span className="flex-1" />
        <span className="hidden max-w-64 truncate text-[13px] text-muted-foreground sm:inline">
          {user.fullName}
        </span>
        <ThemeToggle />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            void platformLogout().then(() => setUser(null));
          }}
        >
          Keluar
        </Button>
      </header>
      <nav aria-label="Navigasi platform" className="mb-4 flex flex-wrap gap-1 border-b border-border pb-2">
        <Button
          type="button"
          size="sm"
          variant={section === 'schools' ? 'default' : 'ghost'}
          aria-current={section === 'schools' ? 'page' : undefined}
          onClick={() => setSection('schools')}
        >
          Sekolah
        </Button>
        <Button
          type="button"
          size="sm"
          variant={section === 'roles' ? 'default' : 'ghost'}
          aria-current={section === 'roles' ? 'page' : undefined}
          onClick={() => setSection('roles')}
        >
          Peran &amp; Izin
        </Button>
      </nav>
      {section === 'roles' ? (
        <PlatformRolesPage />
      ) : (
        <>
          <SystemHealth />
          <SchoolsPage />
        </>
      )}
    </div>
  );
}
