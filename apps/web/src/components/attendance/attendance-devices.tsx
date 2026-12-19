import { useCallback, useEffect, useRef, useState } from 'react';
import { Cpu, Plus, RefreshCw, Search } from 'lucide-react';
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
import { EmptyState } from '@/components/common/empty-state.js';
import { FormField } from '@/components/common/form-field.js';
import { TableLoadingRows } from '@/components/common/table-loading-rows.js';
import { toast } from 'sonner';
import {
  ApiError,
  createDevice,
  listDevices,
  rotateDeviceKey,
  setDeviceStatus,
  updateDevice,
  type AttendanceDevice,
  type AttendanceDeviceMode,
  type AttendanceDeviceWithSecret,
} from '../../api.js';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

const STATUS_LABEL: Record<string, string> = {
  active: 'Aktif',
  inactive: 'Nonaktif',
  retired: 'Pensiun',
};

const MODE_LABEL: Record<string, string> = {
  qr: 'QR',
  face: 'Wajah',
  hybrid: 'Hybrid',
};

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Belum pernah';

function DeviceForm({
  editing,
  onSubmit,
  onSaved,
  onCancel,
}: {
  editing: AttendanceDevice | null;
  onSubmit: (input: {
    serial: string;
    name: string;
    location: string;
    mode: AttendanceDeviceMode;
  }) => Promise<void>;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [serial, setSerial] = useState(editing?.serial ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [location, setLocation] = useState(editing?.location ?? '');
  const [mode, setMode] = useState<AttendanceDeviceMode>(editing?.mode ?? 'qr');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit({
        serial: serial.trim(),
        name: name.trim(),
        location: location.trim(),
        mode,
      });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <FormField
        label="Serial perangkat"
        htmlFor="device-serial"
        hint="3 sampai 100 karakter: huruf, angka, titik, underscore, atau strip."
      >
        <Input
          id="device-serial"
          value={serial}
          onChange={(event) => setSerial(event.target.value)}
          maxLength={100}
          pattern="[A-Za-z0-9._-]{3,100}"
          disabled={Boolean(editing)}
          required
        />
      </FormField>
      <FormField label="Nama perangkat" htmlFor="device-name">
        <Input
          id="device-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={100}
          required
        />
      </FormField>
      <FormField label="Lokasi (opsional)" htmlFor="device-location">
        <Input
          id="device-location"
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          maxLength={160}
        />
      </FormField>
      <FormField label="Mode" htmlFor="device-mode">
        <Select value={mode} onValueChange={(value) => setMode(value as AttendanceDeviceMode)}>
          <SelectTrigger id="device-mode" aria-label="Mode perangkat">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="qr">QR</SelectItem>
            <SelectItem value="face">Wajah</SelectItem>
            <SelectItem value="hybrid">Hybrid</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Menyimpan…' : editing ? 'Simpan perubahan' : 'Daftarkan perangkat'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
      </div>
    </form>
  );
}

export function AttendanceDevices() {
  const [rows, setRows] = useState<AttendanceDevice[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AttendanceDevice | null>(null);
  const [rotateTarget, setRotateTarget] = useState<AttendanceDevice | null>(null);
  const [rotateBusy, setRotateBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{
    title: string;
    serial: string;
    secret: string;
  } | null>(null);
  const createReturnRef = useRef<HTMLButtonElement | null>(null);
  const secretReturnRef = useRef<HTMLButtonElement | null>(null);
  const formReturnRef = useRef<HTMLButtonElement | null>(null);
  const rotateReturnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRows(
        await listDevices({
          ...(status !== 'all' ? { status } : {}),
          ...(search.trim() ? { q: search } : {}),
        }),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleStatus = async (device: AttendanceDevice) => {
    setStatusBusy(device.id);
    setError('');
    try {
      const next = device.status === 'active' ? 'inactive' : 'active';
      await setDeviceStatus(device.id, next);
      toast.success(`${device.name} ${next === 'active' ? 'diaktifkan' : 'dinonaktifkan'}`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setStatusBusy(null);
    }
  };

  const confirmRotate = async () => {
    const target = rotateTarget;
    if (!target) return;
    setRotateBusy(true);
    try {
      const result = await rotateDeviceKey(target.id);
      setRotateTarget(null);
      secretReturnRef.current = rotateReturnRef.current;
      setRevealed({
        title: `Kunci baru ${result.serial}`,
        serial: result.serial,
        secret: result.secret,
      });
      toast.success(`Kunci ${result.serial} dirotasi`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRotateBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="min-w-0">
        <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-lg">Perangkat absensi</CardTitle>
            <CardDescription>
              Monitor perangkat, status koneksi, firmware, dan rotasi secret.
            </CardDescription>
          </div>
          <Button
            ref={createReturnRef}
            type="button"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => setCreateOpen(true)}
          >
            <Plus aria-hidden="true" /> Daftarkan perangkat
          </Button>
        </CardHeader>
        <CardContent>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative w-full sm:max-w-xs">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                className="pl-9"
                placeholder="Cari serial, nama, atau lokasi"
                aria-label="Cari perangkat"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter status perangkat">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua status</SelectItem>
                <SelectItem value="active">Aktif</SelectItem>
                <SelectItem value="inactive">Nonaktif</SelectItem>
                <SelectItem value="retired">Pensiun</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw aria-hidden="true" /> Muat ulang
            </Button>
          </div>
          <p className="mb-2 text-xs text-muted-foreground md:hidden">
            Geser tabel untuk melihat semua kolom.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Perangkat</TableHead>
                <TableHead>Lokasi</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Terakhir terlihat</TableHead>
                <TableHead>
                  <span className="sr-only">Aksi</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableLoadingRows columns={5} label="Memuat perangkat…" />
              ) : (
                rows.map((device) => (
                  <TableRow key={device.id}>
                    <TableCell>
                      <div className="grid gap-0.5">
                        <span className="font-medium">{device.name}</span>
                        <code className="text-xs text-muted-foreground">{device.serial}</code>
                        <span className="text-xs text-muted-foreground">
                          {MODE_LABEL[device.mode] ?? device.mode} · kunci v{device.key_version}
                          {device.firmware_version ? ` · fw ${device.firmware_version}` : ''}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>{device.location || '-'}</TableCell>
                    <TableCell>
                      <Badge variant={device.status === 'active' ? 'secondary' : 'outline'}>
                        {STATUS_LABEL[device.status] ?? device.status}
                      </Badge>
                    </TableCell>
                    <TableCell>{formatDateTime(device.last_seen_at)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={(event) => {
                            formReturnRef.current = event.currentTarget;
                            setEditTarget(device);
                          }}
                        >
                          Ubah
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={(event) => {
                            rotateReturnRef.current = event.currentTarget;
                            setRotateTarget(device);
                          }}
                        >
                          Rotasi kunci
                        </Button>
                        {device.status !== 'retired' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={statusBusy === device.id}
                            onClick={() => void toggleStatus(device)}
                          >
                            {statusBusy === device.id
                              ? 'Memproses…'
                              : device.status === 'active'
                                ? 'Nonaktifkan'
                                : 'Aktifkan'}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <EmptyState
                      icon={Cpu}
                      title="Belum ada perangkat"
                      description="Daftarkan perangkat untuk mendapatkan serial dan device secret."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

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
            <DialogTitle>Daftarkan perangkat</DialogTitle>
            <DialogDescription>
              Secret perangkat akan dibuat otomatis dan hanya tampil sekali setelah pendaftaran.
            </DialogDescription>
          </DialogHeader>
          <DeviceForm
            editing={null}
            onSubmit={async (input) => {
              const created: AttendanceDeviceWithSecret = await createDevice({
                serial: input.serial,
                name: input.name,
                mode: input.mode,
                ...(input.location ? { location: input.location } : {}),
              });
              setCreateOpen(false);
              secretReturnRef.current = createReturnRef.current;
              setRevealed({
                title: `Perangkat ${created.serial}`,
                serial: created.serial,
                secret: created.secret,
              });
              toast.success(`Perangkat ${created.serial} terdaftar`);
              await load();
            }}
            onSaved={() => setCreateOpen(false)}
            onCancel={() => setCreateOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editTarget)}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (formReturnRef.current) {
              event.preventDefault();
              formReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Ubah perangkat</DialogTitle>
            <DialogDescription>Perbarui nama, lokasi, atau mode perangkat.</DialogDescription>
          </DialogHeader>
          {editTarget && (
            <DeviceForm
              key={editTarget.id}
              editing={editTarget}
              onSubmit={async (input) => {
                await updateDevice(editTarget.id, {
                  name: input.name,
                  location: input.location || null,
                  mode: input.mode,
                });
                toast.success(`${input.name} disimpan`);
                await load();
              }}
              onSaved={() => setEditTarget(null)}
              onCancel={() => setEditTarget(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(revealed)}
        onOpenChange={(open) => {
          if (!open) setRevealed(null);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            const target = secretReturnRef.current ?? createReturnRef.current;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{revealed?.title}</DialogTitle>
            <DialogDescription>
              Salin sekarang. Device secret hanya tampil sekali dan tidak dapat dilihat lagi.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 rounded-lg border border-border p-3 text-sm">
            <div>
              <span className="text-xs text-muted-foreground">Serial perangkat</span>
              <p className="break-all">
                <code>{revealed?.serial}</code>
              </p>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">Device secret</span>
              <p className="break-all">
                <code>{revealed?.secret}</code>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() =>
                revealed &&
                navigator.clipboard?.writeText(
                  `serial: ${revealed.serial}\nsecret: ${revealed.secret}`,
                )
              }
            >
              Salin serial & secret
            </Button>
            <Button type="button" variant="outline" onClick={() => setRevealed(null)}>
              Tutup
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(rotateTarget)}
        onOpenChange={(open) => {
          if (!open && !rotateBusy) setRotateTarget(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            if (rotateReturnRef.current) {
              event.preventDefault();
              rotateReturnRef.current.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Rotasi kunci {rotateTarget?.serial}?</AlertDialogTitle>
            <AlertDialogDescription>
              Secret lama langsung tidak berlaku. Perangkat harus diberi secret baru lewat portal
              setup atau konfigurasi ulang.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rotateBusy}>Batal</AlertDialogCancel>
            <AlertDialogAction
              disabled={rotateBusy}
              onClick={(event) => {
                event.preventDefault();
                void confirmRotate();
              }}
            >
              {rotateBusy ? 'Merotasi…' : 'Rotasi kunci'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
