import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select.js';
import { FormField } from '@/components/common/form-field.js';
import {
  ApiError,
  createAssignment,
  deleteAssignment,
  listClasses,
  listFundComponents,
  listPermissions,
  listSubjects,
  type ClassOption,
  type FundComponent,
  type PermissionRow,
  type Subject,
  type UserAssignment,
  type UserPermissions,
} from '../../api.js';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const formatDate = (value: string) =>
  new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

function periodText(row: UserAssignment) {
  if (row.valid_to) {
    return `${formatDate(row.valid_from)} sampai ${formatDate(row.valid_to)}`;
  }
  return `Mulai ${formatDate(row.valid_from)}`;
}

function assignmentStatus(row: UserAssignment, now: number) {
  const from = new Date(row.valid_from).getTime();
  const to = row.valid_to ? new Date(row.valid_to).getTime() : null;
  if (from > now) return 'Belum berlaku';
  if (to !== null && to <= now) return 'Kedaluwarsa';
  return 'Aktif';
}

export function UserAssignments({
  userId,
  current,
  onChanged,
}: {
  userId: string;
  current: UserPermissions;
  onChanged: () => Promise<void>;
}) {
  const [permissions, setPermissions] = useState<PermissionRow[]>([]);
  const [funds, setFunds] = useState<FundComponent[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [permission, setPermission] = useState('');
  const [effect, setEffect] = useState<'grant' | 'deny'>('grant');
  const [resourceType, setResourceType] = useState<
    'school' | 'fund_component' | 'class' | 'subject'
  >('school');
  const [resourceId, setResourceId] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [nextPermissions, nextFunds, nextClasses, nextSubjects] = await Promise.all([
        listPermissions(),
        listFundComponents(),
        listClasses(),
        listSubjects(),
      ]);
      setPermissions(nextPermissions);
      setFunds(nextFunds);
      setClasses(nextClasses);
      setSubjects(nextSubjects);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (!permission && permissions[0]) setPermission(permissions[0].code);
  }, [permission, permissions]);

  const sortedPermissions = useMemo(
    () =>
      [...permissions].sort(
        (a, b) => a.module.localeCompare(b.module) || a.code.localeCompare(b.code),
      ),
    [permissions],
  );

  const selectedPermission = permissions.find((item) => item.code === permission);
  const resourceOptions =
    resourceType === 'fund_component'
      ? funds.map((item) => ({
          id: item.id,
          label: `${item.name} (${item.code})${item.is_active ? '' : ' · nonaktif'}`,
        }))
      : resourceType === 'class'
        ? classes.map((item) => ({
            id: item.id,
            label: `${item.name} · ${item.academic_year_name}`,
          }))
        : resourceType === 'subject'
          ? subjects.map((item) => ({ id: item.id, label: `${item.name} (${item.code})` }))
          : [];

  const resourceLabel = (row: UserAssignment) => {
    if (row.resource_type === 'school') return 'Semua resource sekolah';
    if (row.resource_type === 'fund_component') {
      const fund = funds.find((item) => item.id === row.resource_id);
      return `Dana: ${fund?.name ?? 'tidak ditemukan'}`;
    }
    if (row.resource_type === 'class') {
      const kelas = classes.find((item) => item.id === row.resource_id);
      return `Kelas: ${kelas?.name ?? 'tidak ditemukan'}`;
    }
    const subject = subjects.find((item) => item.id === row.resource_id);
    return `Mapel: ${subject?.name ?? 'tidak ditemukan'}`;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!permission) {
      setError('Pilih izin terlebih dahulu');
      return;
    }
    if (resourceType !== 'school' && !resourceId) {
      setError('Pilih resource tujuan assignment');
      return;
    }
    let fromIso: string | undefined;
    let toIso: string | undefined;
    if (validFrom) {
      const from = new Date(validFrom);
      if (Number.isNaN(from.getTime())) {
        setError('Waktu mulai tidak valid');
        return;
      }
      fromIso = from.toISOString();
    }
    if (validTo) {
      const to = new Date(validTo);
      if (Number.isNaN(to.getTime())) {
        setError('Waktu selesai tidak valid');
        return;
      }
      toIso = to.toISOString();
    }
    if (fromIso && toIso && new Date(toIso).getTime() <= new Date(fromIso).getTime()) {
      setError('Waktu selesai harus setelah waktu mulai');
      return;
    }
    if (!fromIso && toIso && new Date(toIso).getTime() <= Date.now()) {
      setError('Waktu selesai harus di masa depan bila waktu mulai dikosongkan');
      return;
    }

    setBusy(true);
    try {
      await createAssignment({
        userId,
        permission,
        effect,
        resourceType,
        ...(resourceType !== 'school' ? { resourceId } : {}),
        ...(fromIso ? { validFrom: fromIso } : {}),
        ...(toIso ? { validTo: toIso } : {}),
      });
      setResourceId('');
      setValidFrom('');
      setValidTo('');
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setError('');
    setDeleteBusy(id);
    try {
      await deleteAssignment(id);
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeleteBusy(null);
    }
  };

  const now = Date.now();

  return (
    <div className="grid gap-4 rounded-lg border border-border p-3">
      <div>
        <h3 className="text-sm font-medium">Assignment izin langsung</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Berikan izin untuk sekolah atau resource tertentu. Deny menang atas grant.
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Memuat katalog assignment…
        </p>
      ) : loadError ? (
        <div className="grid gap-2">
          <Alert variant="destructive">
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
          <div>
            <Button type="button" size="sm" variant="outline" onClick={() => void loadCatalog()}>
              Muat ulang katalog
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-3">
          <FormField
            label="Izin"
            htmlFor="assignment-permission"
            hint={selectedPermission?.description ?? ''}
          >
            <Select value={permission} onValueChange={setPermission}>
              <SelectTrigger id="assignment-permission" aria-label="Izin">
                <SelectValue placeholder="Pilih izin" />
              </SelectTrigger>
              <SelectContent>
                {sortedPermissions.map((item) => (
                  <SelectItem key={item.code} value={item.code}>
                    {item.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Efek" htmlFor="assignment-effect">
              <Select
                value={effect}
                onValueChange={(value) => setEffect(value as 'grant' | 'deny')}
              >
                <SelectTrigger id="assignment-effect" aria-label="Efek">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="grant">Izinkan (grant)</SelectItem>
                  <SelectItem value="deny">Tolak (deny)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Resource" htmlFor="assignment-resource-type">
              <Select
                value={resourceType}
                onValueChange={(value) => {
                  setResourceType(value as 'school' | 'fund_component' | 'class' | 'subject');
                  setResourceId('');
                }}
              >
                <SelectTrigger id="assignment-resource-type" aria-label="Resource">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="school">Sekolah (semua resource)</SelectItem>
                  <SelectItem value="fund_component">Dana</SelectItem>
                  <SelectItem value="class">Kelas</SelectItem>
                  <SelectItem value="subject">Mapel</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          {resourceType !== 'school' && (
            <FormField
              label={
                resourceType === 'fund_component'
                  ? 'Komponen dana'
                  : resourceType === 'class'
                    ? 'Kelas'
                    : 'Mata pelajaran'
              }
              htmlFor="assignment-resource"
              hint={resourceOptions.length === 0 ? 'Belum ada data resource untuk jenis ini.' : ''}
            >
              <Select value={resourceId} onValueChange={setResourceId}>
                <SelectTrigger id="assignment-resource" aria-label="Resource tujuan">
                  <SelectValue placeholder="Pilih resource" />
                </SelectTrigger>
                <SelectContent>
                  {resourceOptions.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Mulai berlaku (opsional)" htmlFor="assignment-valid-from">
              <Input
                id="assignment-valid-from"
                type="datetime-local"
                value={validFrom}
                onChange={(event) => setValidFrom(event.target.value)}
              />
            </FormField>
            <FormField label="Selesai berlaku (opsional)" htmlFor="assignment-valid-to">
              <Input
                id="assignment-valid-to"
                type="datetime-local"
                value={validTo}
                onChange={(event) => setValidTo(event.target.value)}
              />
            </FormField>
          </div>
          <div>
            <Button type="submit" size="sm" disabled={busy || !permission}>
              {busy ? 'Menyimpan…' : 'Tambah assignment'}
            </Button>
          </div>
        </form>
      )}

      <div className="grid gap-2 border-t border-border pt-3">
        <h4 className="text-sm font-medium">Daftar assignment</h4>
        {current.assignments.length === 0 ? (
          <p className="text-xs text-muted-foreground">Belum ada assignment izin langsung.</p>
        ) : (
          <ul className="grid gap-2">
            {current.assignments.map((row) => (
              <li
                key={row.id}
                className="flex flex-col gap-2 rounded-md border border-border p-2 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="grid min-w-0 gap-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="text-xs font-medium">{row.permission_code}</code>
                    <Badge variant={row.effect === 'deny' ? 'destructive' : 'secondary'}>
                      {row.effect === 'deny' ? 'Tolak' : 'Izinkan'}
                    </Badge>
                    <Badge variant="outline">{assignmentStatus(row, now)}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {resourceLabel(row)} · {periodText(row)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full sm:w-auto"
                  disabled={deleteBusy === row.id}
                  onClick={() => void remove(row.id)}
                >
                  {deleteBusy === row.id ? 'Menghapus…' : 'Hapus'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
