const REFRESH_KEY = 'simos.platform.refresh';
let accessToken: string | null = null;

export class PlatformError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface PlatformUser {
  id: string;
  username: string;
  fullName: string;
  mustChangePassword: boolean;
}

export interface School {
  id: string;
  code: string;
  name: string;
  level: string;
  status: string;
  timezone: string;
  created_at: string;
}

export interface Credential {
  username: string;
  temporaryPassword: string;
}

export const hasPlatformSession = () => Boolean(REFRESH_KEY && localStorage.getItem(REFRESH_KEY));

export function forgetPlatform() {
  accessToken = null;
  localStorage.removeItem(REFRESH_KEY);
}

async function send(path: string, init: RequestInit): Promise<Response> {
  return fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
  });
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as {
    data?: T;
    error?: { code?: string; message?: string };
  };
  if (!res.ok) {
    throw new PlatformError(
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'Permintaan gagal',
      res.status,
    );
  }
  return body.data as T;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await send(path, init);
  if (res.status === 401) {
    const refresh = localStorage.getItem(REFRESH_KEY);
    if (refresh) {
      const refreshed = await fetch('/api/v1/auth/platform/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: refresh }),
      });
      if (refreshed.ok) {
        const data = (await refreshed.json()).data as { accessToken: string; refreshToken: string };
        accessToken = data.accessToken;
        localStorage.setItem(REFRESH_KEY, data.refreshToken);
        res = await send(path, init);
      } else {
        forgetPlatform();
      }
    }
  }
  return parse<T>(res);
}

export async function platformLogin(username: string, password: string) {
  const res = await fetch('/api/v1/auth/platform/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await parse<{ accessToken: string; refreshToken: string; user: PlatformUser }>(res);
  accessToken = data.accessToken;
  localStorage.setItem(REFRESH_KEY, data.refreshToken);
  return data.user;
}

export const platformLogout = async () => {
  try {
    await call('/v1/auth/platform/logout', { method: 'POST' });
  } catch {
    // Sesi mungkin sudah berakhir.
  }
  forgetPlatform();
};

export const platformMe = () => call<PlatformUser>('/v1/auth/platform/me');

export const changePlatformPassword = (currentPassword: string, newPassword: string) =>
  call<{ ok: true; mustChangePassword: false }>('/v1/auth/platform/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });

export const listSchools = (query: string) => call<School[]>(`/v1/platform/schools?${query}`);

export interface PlatformMetrics {
  process: {
    at: string;
    uptimeSeconds: number;
    memoryRssMb: number;
    requests: { total: number; byClass: Record<string, number> };
    window: {
      seconds: number;
      requests: number;
      errors5xx: number;
      errorRatePct: number;
      p95Ms: number;
      avgMs: number;
    };
  };
  database: Record<string, number>;
}

export const getPlatformMetrics = () => call<PlatformMetrics>('/v1/platform/metrics');

export const createSchool = (input: {
  code: string;
  name: string;
  level: string;
  admin?: { fullName: string };
}) =>
  call<School & { admin: Credential | null }>('/v1/platform/schools', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const addSchoolAdmin = (schoolId: string, fullName: string) =>
  call<Credential & { fullName: string }>(`/v1/platform/schools/${schoolId}/admin`, {
    method: 'POST',
    body: JSON.stringify({ fullName }),
  });

export const setSchoolStatus = (schoolId: string, status: 'active' | 'suspended' | 'archived') =>
  call<School>(`/v1/platform/schools/${schoolId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });

export interface PlatformSubRole {
  id: string;
  code: string;
  name: string;
  applies_to: string;
  scope: 'global';
  permissions: string[];
}

export interface PlatformPermissionRow {
  code: string;
  module: string;
  description: string | null;
}

export interface PlatformRolePermissions {
  role: string;
  permissions: string[];
}

export const listPlatformPermissions = () =>
  call<PlatformPermissionRow[]>('/v1/platform/permissions');

export const listPlatformRoles = () => call<PlatformRolePermissions[]>('/v1/platform/roles');

export const listPlatformSubRoles = () => call<PlatformSubRole[]>('/v1/platform/sub-roles');

export const createPlatformSubRole = (input: {
  code: string;
  name: string;
  applies_to: string;
  permissions: string[];
}) =>
  call<PlatformSubRole>('/v1/platform/sub-roles', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updatePlatformSubRole = (
  id: string,
  input: { name?: string; permissions?: string[] },
) =>
  call<PlatformSubRole>(`/v1/platform/sub-roles/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const deletePlatformSubRole = (id: string) =>
  call<PlatformSubRole>(`/v1/platform/sub-roles/${id}`, { method: 'DELETE' });
