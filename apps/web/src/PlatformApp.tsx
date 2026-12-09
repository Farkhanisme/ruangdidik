import { useCallback, useEffect, useState } from 'react';
import {
  PlatformError,
  addSchoolAdmin,
  changePlatformPassword,
  createSchool,
  forgetPlatform,
  hasPlatformSession,
  listSchools,
  platformLogin,
  platformLogout,
  platformMe,
  setSchoolStatus,
  type Credential,
  type PlatformUser,
  type School,
} from './platformApi.js';

const errorText = (error: unknown) =>
  error instanceof PlatformError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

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
    <main className="login">
      <form onSubmit={submit}>
        <h1>Ruang Didik · Platform</h1>
        <p className="muted">
          Halaman ini harus dibuka lewat Cloudflare Access (path <code>/platform</code>).
        </p>
        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            autoFocus
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Memproses…' : 'Masuk'}
        </button>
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
    <div className="credential">
      <div>
        <strong>{title} — hanya tampil sekali</strong>
        <p>
          <code>{credential.username}</code> · <code>{credential.temporaryPassword}</code>
        </p>
      </div>
      <div className="row">
        <button
          type="button"
          onClick={() =>
            navigator.clipboard?.writeText(
              `${credential.username} / ${credential.temporaryPassword}`,
            )
          }
        >
          Salin
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          Tutup
        </button>
      </div>
    </div>
  );
}

function CreateSchool({
  onCreated,
}: {
  onCreated: (school: School, credential: Credential | null) => void;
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
      onCreated(created, created.admin);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>Buat sekolah</h2>
      <label>
        Kode sekolah (3–8 huruf/angka, dipakai saat login)
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          minLength={3}
          maxLength={8}
          required
        />
      </label>
      <label>
        Nama sekolah
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label>
        Jenjang
        <select value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="MTs">MTs</option>
          <option value="MA">MA</option>
          <option value="SMP">SMP</option>
          <option value="SMA">SMA</option>
        </select>
      </label>
      <label>
        Nama admin sekolah pertama (opsional)
        <input value={adminName} onChange={(e) => setAdminName(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Menyimpan…' : 'Buat sekolah'}
      </button>
    </form>
  );
}

function SchoolsPage() {
  const [rows, setRows] = useState<School[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [credential, setCredential] = useState<{ title: string; value: Credential } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (search.trim()) params.set('q', search.trim());
    if (status) params.set('status', status);
    try {
      setRows(await listSchools(params.toString()));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [search, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const addAdmin = async (school: School) => {
    const fullName = prompt(`Nama admin baru untuk ${school.name}:`);
    if (!fullName?.trim()) return;
    try {
      const created = await addSchoolAdmin(school.id, fullName.trim());
      setCredential({ title: `Admin ${school.code}`, value: created });
    } catch (err) {
      setError(errorText(err));
    }
  };

  const toggleStatus = async (school: School) => {
    const next = school.status === 'active' ? 'suspended' : 'active';
    if (!confirm(`${next === 'suspended' ? 'Nonaktifkan' : 'Aktifkan'} ${school.name}?`)) return;
    try {
      await setSchoolStatus(school.id, next);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="layout">
      <section className="wide">
        <h1>Sekolah</h1>
        {credential && (
          <CredentialBanner
            title={credential.title}
            credential={credential.value}
            onClose={() => setCredential(null)}
          />
        )}
        {error && <p className="error">{error}</p>}
        <div className="card">
          <div className="row">
            <input
              placeholder="Cari kode atau nama"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Semua status</option>
              <option value="active">Aktif</option>
              <option value="suspended">Ditangguhkan</option>
              <option value="archived">Diarsipkan</option>
            </select>
            <button type="button" onClick={() => void load()}>
              Muat ulang
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Kode</th>
                <th>Nama</th>
                <th>Jenjang</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((school) => (
                <tr key={school.id}>
                  <td>
                    <code>{school.code}</code>
                  </td>
                  <td>{school.name}</td>
                  <td>{school.level}</td>
                  <td>{school.status}</td>
                  <td className="row">
                    <button type="button" className="ghost" onClick={() => void addAdmin(school)}>
                      Tambah admin
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => void toggleStatus(school)}
                    >
                      {school.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    Belum ada sekolah.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <aside>
        <CreateSchool
          onCreated={(school, created) => {
            if (created) setCredential({ title: `Admin ${school.code}`, value: created });
            void load();
          }}
        />
      </aside>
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
    <main className="login">
      <form onSubmit={submit}>
        <h1>Ganti password</h1>
        <p className="muted">Akun platform masih memakai password sementara.</p>
        <label>
          Password saat ini
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrent(e.target.value)}
            required
            autoFocus
          />
        </label>
        <label>
          Password baru (min. 12 karakter)
          <input
            type="password"
            minLength={12}
            value={newPassword}
            onChange={(e) => setNew(e.target.value)}
            required
          />
        </label>
        <label>
          Ulangi password baru
          <input
            type="password"
            minLength={12}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Menyimpan…' : 'Simpan'}
        </button>
        <button type="button" className="ghost" onClick={onLogout}>
          Keluar
        </button>
      </form>
    </main>
  );
}

export function PlatformApp() {
  const [user, setUser] = useState<PlatformUser | null>(null);
  const [ready, setReady] = useState(false);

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
      <main className="login">
        <p className="muted">Memuat…</p>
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
    <div className="app">
      <header>
        <strong>Ruang Didik · Platform</strong>
        <span className="muted">{user.fullName}</span>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            void platformLogout().then(() => setUser(null));
          }}
        >
          Keluar
        </button>
      </header>
      <SchoolsPage />
    </div>
  );
}
