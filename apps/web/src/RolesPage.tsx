import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, ShieldCheck } from 'lucide-react';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table.js';
import { EmptyState } from './components/common/empty-state.js';
import { PageHeader } from './components/common/page-header.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import { SubRoleForm } from './components/rbac/sub-role-form.js';
import { toast } from 'sonner';
import { ROLES, roleLabel } from './lib/roles.js';
import {
  ApiError,
  createSubRole,
  deleteSubRole,
  listPermissions,
  listRoles,
  listSubRoles,
  updateSubRole,
  type PermissionRow,
  type RolePermissions,
  type SubRole,
} from './api.js';

const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';

export function RolesPage({ onSessionChange }: { onSessionChange: () => void }) {
  const [subRoles, setSubRoles] = useState<SubRole[]>([]);
  const [permissions, setPermissions] = useState<PermissionRow[]>([]);
  const [roles, setRoles] = useState<RolePermissions[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SubRole | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SubRole | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const createReturnRef = useRef<HTMLButtonElement | null>(null);
  const formReturnRef = useRef<HTMLButtonElement | null>(null);
  const deleteReturnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextSubRoles, nextPermissions, nextRoles] = await Promise.all([
        listSubRoles(),
        listPermissions(),
        listRoles(),
      ]);
      setSubRoles(nextSubRoles);
      setPermissions(nextPermissions);
      setRoles(nextRoles);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sortedRoles = useMemo(() => {
    const order = new Map(ROLES.map((role, index) => [role.value, index]));
    return [...roles].sort(
      (a, b) => (order.get(a.role) ?? ROLES.length) - (order.get(b.role) ?? ROLES.length),
    );
  }, [roles]);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (subRole: SubRole) => {
    setEditing(subRole);
    setFormOpen(true);
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await deleteSubRole(target.id);
      toast.success(`Sub-role ${target.name} dihapus`);
      setDeleteTarget(null);
      await load();
      onSessionChange();
    } catch (err) {
      setDeleteError(errorText(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Peran & Izin"
        description="Kelola sub-role khusus sekolah dan lihat izin bawaan setiap peran."
      >
        <Button ref={createReturnRef} type="button" size="sm" onClick={openCreate}>
          <Plus aria-hidden="true" /> Tambah sub-role
        </Button>
      </PageHeader>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-lg">Sub-role</CardTitle>
          <CardDescription>
            Sub-role global berasal dari platform dan hanya dapat dibaca. Sub-role sekolah dapat
            diubah nama dan izinnya di sini.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="mb-2 text-xs text-muted-foreground md:hidden">
            Geser tabel untuk melihat semua kolom.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sub-role</TableHead>
                <TableHead>Cakupan</TableHead>
                <TableHead>Berlaku untuk</TableHead>
                <TableHead>Izin</TableHead>
                <TableHead>
                  <span className="sr-only">Aksi</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableLoadingRows columns={5} label="Memuat sub-role…" />
              ) : (
                subRoles.map((subRole) => (
                  <TableRow key={subRole.id}>
                    <TableCell>
                      <div className="grid gap-0.5">
                        <span className="font-medium">{subRole.name}</span>
                        <code className="text-xs text-muted-foreground">{subRole.code}</code>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={subRole.scope === 'global' ? 'secondary' : 'outline'}>
                        {subRole.scope === 'global' ? 'Global' : 'Sekolah'}
                      </Badge>
                    </TableCell>
                    <TableCell>{roleLabel(subRole.applies_to)}</TableCell>
                    <TableCell className="whitespace-normal">
                      {subRole.permissions.length === 0 ? (
                        <span className="text-xs text-muted-foreground">Tanpa izin tambahan</span>
                      ) : (
                        <span className="block max-w-[420px] whitespace-normal text-xs text-muted-foreground">
                          {subRole.permissions.join(', ')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {subRole.scope === 'global' ? (
                        <span className="block text-right text-xs text-muted-foreground">
                          Dikelola platform
                        </span>
                      ) : (
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={(event) => {
                              formReturnRef.current = event.currentTarget;
                              openEdit(subRole);
                            }}
                          >
                            Ubah
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={(event) => {
                              deleteReturnRef.current = event.currentTarget;
                              setDeleteError('');
                              setDeleteTarget(subRole);
                            }}
                          >
                            Hapus
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
              {!loading && subRoles.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <EmptyState
                      icon={ShieldCheck}
                      title="Belum ada sub-role"
                      description="Tambahkan sub-role khusus sekolah lewat tombol Tambah sub-role."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-lg">Peran dasar</CardTitle>
          <CardDescription>
            Izin bawaan peran utama. Daftar ini hanya referensi dan tidak diubah dari halaman
            sekolah.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="mb-2 text-xs text-muted-foreground md:hidden">
            Geser tabel untuk melihat semua kolom.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Peran</TableHead>
                <TableHead>Kode</TableHead>
                <TableHead>Izin bawaan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableLoadingRows columns={3} rows={3} label="Memuat peran…" />
              ) : (
                sortedRoles.map((role) => (
                  <TableRow key={role.role}>
                    <TableCell className="font-medium">{roleLabel(role.role)}</TableCell>
                    <TableCell>
                      <code className="text-xs text-muted-foreground">{role.role}</code>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="block max-w-[620px] whitespace-normal text-xs text-muted-foreground">
                        {role.permissions.join(', ') || 'Belum ada izin bawaan'}
                      </span>
                    </TableCell>
                  </TableRow>
                ))
              )}
              {!loading && sortedRoles.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3}>
                    <EmptyState
                      title="Belum ada data peran"
                      description="Matriks izin peran belum tersedia."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          if (!open && !saving) setFormOpen(false);
        }}
      >
        <DialogContent
          className="max-h-[92vh] overflow-y-auto sm:max-w-2xl"
          onCloseAutoFocus={(event) => {
            if (formReturnRef.current?.isConnected) {
              event.preventDefault();
              formReturnRef.current.focus();
            } else if (createReturnRef.current?.isConnected) {
              event.preventDefault();
              createReturnRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{editing ? 'Ubah sub-role' : 'Tambah sub-role'}</DialogTitle>
            <DialogDescription>
              {editing
                ? 'Ubah nama dan izin sub-role sekolah. Kode dan peran tujuan tetap.'
                : 'Buat sub-role khusus sekolah. Sub-role global dikelola dari halaman platform.'}
            </DialogDescription>
          </DialogHeader>
          <SubRoleForm
            key={editing?.id ?? 'new'}
            editing={editing}
            permissions={permissions}
            formatError={errorText}
            onSubmit={async (values) => {
              if (editing) {
                await updateSubRole(editing.id, {
                  name: values.name,
                  permissions: values.permissions,
                });
                toast.success(`Sub-role ${values.name} disimpan`);
              } else {
                await createSubRole(values);
                toast.success(`Sub-role ${values.name} ditambahkan`);
              }
            }}
            onSaved={() => {
              setFormOpen(false);
              void load();
              onSessionChange();
            }}
            onCancel={() => setFormOpen(false)}
            onBusyChange={setSaving}
          />
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) {
            setDeleteTarget(null);
            setDeleteError('');
          }
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            if (deleteReturnRef.current?.isConnected) {
              event.preventDefault();
              deleteReturnRef.current.focus();
            } else if (createReturnRef.current?.isConnected) {
              event.preventDefault();
              createReturnRef.current.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus sub-role {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Sub-role khusus sekolah ini akan dihapus. Sub-role yang masih dipakai pengguna tidak
              dapat dihapus.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <Alert variant="destructive">
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>Batal</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteBusy}
              onClick={(event) => {
                event.preventDefault();
                void confirmDelete();
              }}
            >
              {deleteBusy ? 'Menghapus…' : 'Hapus'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
