const REFRESH_KEY = 'simos.refresh';
// Access token hanya di memori; refresh token di localStorage agar sesi bertahan
// setelah reload. XSS = token dicuri, jadi jangan simpan apa pun yang lebih sensitif.
let accessToken: string | null = null;

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  mustChangePassword: boolean;
  schoolId: string;
  roles: string[];
  permissions: string[];
}

interface LoginResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: SessionUser;
}

export const refreshToken = () => localStorage.getItem(REFRESH_KEY);
export const hasSession = () => Boolean(accessToken || refreshToken());

function remember(result: { accessToken: string; refreshToken?: string }) {
  accessToken = result.accessToken;
  if (result.refreshToken) localStorage.setItem(REFRESH_KEY, result.refreshToken);
}

export function forget() {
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
    throw new ApiError(
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'Permintaan gagal',
      res.status,
    );
  }
  return body.data as T;
}

async function sendWithAuth(path: string, init: RequestInit): Promise<Response> {
  let res = await send(path, init);
  if (res.status === 401 && refreshToken()) {
    // Satu percobaan refresh; token yang ditolak berarti sesi memang berakhir.
    const refreshed = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: refreshToken() }),
    });
    if (refreshed.ok) {
      remember((await refreshed.json()).data as LoginResult);
      res = await send(path, init);
    } else {
      forget();
    }
  }
  return res;
}

export async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  return parse<T>(await sendWithAuth(path, init));
}

export async function login(school: string, username: string, password: string) {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ school, username, password }),
  });
  const result = await parse<LoginResult>(res);
  remember(result);
  // Login hanya mengembalikan identitas; peran/izin diambil dari /v1/me.
  return call<SessionUser>('/v1/me');
}

/** Dipanggil sekali saat aplikasi dibuka; memulihkan sesi dari refresh token. */
export async function restore(): Promise<SessionUser | null> {
  if (!refreshToken()) return null;
  try {
    return await call<SessionUser>('/v1/me');
  } catch {
    forget();
    return null;
  }
}

export async function logout() {
  try {
    await call('/v1/auth/logout', { method: 'POST' });
  } catch {
    // Sesi mungkin sudah dicabut; tetap bersihkan lokal.
  }
  forget();
}

export const changePassword = (currentPassword: string, newPassword: string) =>
  call<{ ok: true; mustChangePassword: false }>('/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });

export interface UserRow {
  id: string;
  username: string;
  full_name: string;
  role: string;
  status: string;
  must_change_password: boolean;
  last_login_at: string | null;
}

export const listUsers = (query: string) => call<UserRow[]>(`/v1/users?${query}`);

export interface CreatedUser {
  id: string;
  username: string;
  fullName: string;
  temporaryPassword: string;
}

export const createUser = (input: {
  fullName: string;
  role: string;
  email?: string;
  phone?: string;
  subRoles?: string[];
}) => call<CreatedUser>('/v1/users', { method: 'POST', body: JSON.stringify(input) });

export const resetPassword = (userId: string) =>
  call<{ username: string; temporaryPassword: string }>(`/v1/users/${userId}/reset-password`, {
    method: 'POST',
  });

export interface SubRole {
  code: string;
  name: string;
  applies_to: string;
}

export const listSubRoles = () => call<SubRole[]>('/v1/sub-roles');

export interface UserPermissions {
  userId: string;
  role: string;
  subRoles: string[];
  rolePermissions: string[];
  subRolePermissions: string[];
}

export const getUserPermissions = (userId: string) =>
  call<UserPermissions>(`/v1/users/${userId}/permissions`);

export const addSubRole = (userId: string, code: string) =>
  call(`/v1/users/${userId}/sub-roles`, { method: 'POST', body: JSON.stringify({ code }) });

export const removeSubRole = (userId: string, code: string) =>
  call(`/v1/users/${userId}/sub-roles/${encodeURIComponent(code)}`, { method: 'DELETE' });

export interface StudentRow {
  id: string;
  full_name: string;
  nisn: string | null;
  nis: string | null;
  gender: string | null;
  status: string;
  username: string;
  class_id: string | null;
  class_name: string | null;
}

export interface StudentCredential {
  username: string;
  temporaryPassword: string;
}

export interface CreatedStudent {
  id: string;
  fullName: string;
  nisn: string | null;
  classId: string | null;
  qrToken: string;
  credentials: StudentCredential;
  guardians: { id: string; fullName: string; credentials?: StudentCredential }[];
}

export interface ClassOption {
  id: string;
  academic_year_id: string;
  name: string;
  grade_level: number;
  academic_year_name: string;
}

export interface AcademicYear {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
}

export interface Term {
  id: string;
  academic_year_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
}

export const listAcademicYears = () => call<AcademicYear[]>('/v1/academic-years');

export const createAcademicYear = (input: { name: string; startsOn: string; endsOn: string }) =>
  call<AcademicYear>('/v1/academic-years', { method: 'POST', body: JSON.stringify(input) });

export const setAcademicYearActive = (id: string, isActive: boolean) =>
  call<AcademicYear>(`/v1/academic-years/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ isActive }),
  });

export const listTerms = () => call<Term[]>('/v1/terms?limit=100');

export const createTerm = (input: {
  academicYearId: string;
  name: string;
  startsOn: string;
  endsOn: string;
}) => call<Term>('/v1/terms', { method: 'POST', body: JSON.stringify(input) });

export const createClass = (input: { academicYearId: string; gradeLevel: number; name: string }) =>
  call<ClassOption>('/v1/classes', { method: 'POST', body: JSON.stringify(input) });

export const listSubjects = () => call<Subject[]>('/v1/subjects?limit=100');

export const createSubject = (input: { code: string; name: string }) =>
  call<Subject>('/v1/subjects', { method: 'POST', body: JSON.stringify(input) });

export const listStudents = (query: string) => call<StudentRow[]>(`/v1/students?${query}`);

export const listClasses = () => call<ClassOption[]>('/v1/classes?limit=100');

export interface ImportReportRow {
  line: number;
  status: 'ok' | 'error';
  id?: string;
  name?: string;
  username?: string;
  temporaryPassword?: string;
  guardianCredentials?: StudentCredential[];
  code?: string;
  message?: string;
}

export interface ImportReport {
  total: number;
  created: number;
  failed: number;
  rows: ImportReportRow[];
}

export const importStudents = (csv: string) =>
  call<ImportReport>('/v1/students/import', { method: 'POST', body: JSON.stringify({ csv }) });

export const createStudent = (input: {
  fullName: string;
  nisn?: string;
  gender?: 'L' | 'P';
  classId?: string;
  guardians?: { relation: string; fullName: string; phone?: string }[];
}) => call<CreatedStudent>('/v1/students', { method: 'POST', body: JSON.stringify(input) });

/** Kartu QR butuh header Authorization, jadi diunduh sebagai blob. */
export async function studentQrCard(id: string): Promise<Blob> {
  const res = await sendWithAuth(`/v1/students/${id}/qr-card.pdf`, {});
  if (!res.ok) throw new ApiError('ERROR', 'Gagal mengunduh kartu QR', res.status);
  return res.blob();
}
