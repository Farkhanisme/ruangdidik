import { useMemo, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert.js';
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
import { ROLES } from '@/lib/roles.js';

export interface PermissionOption {
  code: string;
  module: string;
  description?: string | null;
}

export interface SubRoleFormValues {
  code: string;
  name: string;
  applies_to: string;
  permissions: string[];
}

export interface SubRoleFormEditing {
  code: string;
  name: string;
  applies_to: string;
  permissions: string[];
}

export function SubRoleForm({
  editing,
  permissions,
  formatError,
  onSubmit,
  onSaved,
  onCancel,
  onBusyChange,
}: {
  editing: SubRoleFormEditing | null;
  permissions: PermissionOption[];
  formatError: (error: unknown) => string;
  onSubmit: (values: SubRoleFormValues) => Promise<void>;
  onSaved: () => void;
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [code, setCode] = useState(editing?.code ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [appliesTo, setAppliesTo] = useState(editing?.applies_to ?? 'teacher_staff');
  const [selected, setSelected] = useState<string[]>(editing?.permissions ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const permissionGroups = useMemo(() => {
    const sorted = [...permissions].sort(
      (a, b) => a.module.localeCompare(b.module) || a.code.localeCompare(b.code),
    );
    const groups = new Map<string, PermissionOption[]>();
    for (const permission of sorted) {
      const items = groups.get(permission.module) ?? [];
      items.push(permission);
      groups.set(permission.module, items);
    }
    return [...groups];
  }, [permissions]);

  const togglePermission = (permission: string, checked: boolean) => {
    setSelected((current) =>
      checked
        ? [...new Set([...current, permission])]
        : current.filter((item) => item !== permission),
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onBusyChange(true);
    setError('');
    try {
      await onSubmit({
        code: code.trim(),
        name: name.trim(),
        applies_to: appliesTo,
        permissions: selected,
      });
      onSaved();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <FormField
        label="Kode sub-role"
        htmlFor="sub-role-code"
        hint="Huruf kecil, angka, atau underscore; 2 sampai 50 karakter. Kode tidak dapat diubah."
      >
        <Input
          id="sub-role-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          pattern="[a-z][a-z0-9_]{1,49}"
          maxLength={50}
          disabled={Boolean(editing)}
          required
        />
      </FormField>
      <FormField label="Nama sub-role" htmlFor="sub-role-name">
        <Input
          id="sub-role-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={100}
          required
        />
      </FormField>
      <FormField
        label="Berlaku untuk peran"
        htmlFor="sub-role-role"
        hint="Peran tujuan tidak dapat diubah setelah sub-role dibuat."
      >
        <Select value={appliesTo} onValueChange={setAppliesTo} disabled={Boolean(editing)}>
          <SelectTrigger id="sub-role-role" aria-label="Berlaku untuk peran">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((role) => (
              <SelectItem key={role.value} value={role.value}>
                {role.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <fieldset className="grid gap-3">
        <div>
          <legend className="text-sm font-medium">Izin sub-role</legend>
          <p className="mt-1 text-xs text-muted-foreground">
            Boleh kosong. Izin yang dipilih berlaku untuk semua pengguna yang memegang sub-role ini.
          </p>
        </div>
        {permissionGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">Katalog izin belum tersedia.</p>
        ) : (
          permissionGroups.map(([module, items]) => (
            <div
              key={module}
              className="grid gap-1 border-t border-border pt-3 first:border-t-0 first:pt-0"
            >
              <p className="text-sm font-semibold">{module}</p>
              {items.map((permission) => (
                <label
                  key={permission.code}
                  className="flex min-h-10 cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    checked={selected.includes(permission.code)}
                    onChange={(event) => togglePermission(permission.code, event.target.checked)}
                  />
                  <span className="grid gap-0.5">
                    <code className="text-xs font-medium">{permission.code}</code>
                    {permission.description && (
                      <span className="text-xs text-muted-foreground">
                        {permission.description}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          ))
        )}
      </fieldset>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Menyimpan…' : editing ? 'Simpan perubahan' : 'Tambah sub-role'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
      </div>
    </form>
  );
}
