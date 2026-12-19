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
  id: string;
  code: string;
  name: string;
  applies_to: string;
  scope: 'global' | 'school';
  permissions: string[];
}

export interface PermissionRow {
  code: string;
  module: string;
  description: string | null;
}

export interface RolePermissions {
  role: string;
  permissions: string[];
}

export const listPermissions = () => call<PermissionRow[]>('/v1/permissions');

export const listRoles = () => call<RolePermissions[]>('/v1/roles');

export const listSubRoles = () => call<SubRole[]>('/v1/sub-roles');

export const createSubRole = (input: {
  code: string;
  name: string;
  applies_to: string;
  permissions: string[];
}) =>
  call<SubRole>('/v1/sub-roles', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateSubRole = (id: string, input: { name?: string; permissions?: string[] }) =>
  call<SubRole>(`/v1/sub-roles/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const deleteSubRole = (id: string) =>
  call<SubRole>(`/v1/sub-roles/${id}`, { method: 'DELETE' });

export interface UserAssignment {
  id: string;
  permission_code: string;
  effect: 'grant' | 'deny';
  resource_type: string;
  resource_id: string | null;
  valid_from: string;
  valid_to: string | null;
}

export interface UserPermissions {
  userId: string;
  role: string;
  subRoles: string[];
  subRolesDetail: {
    id: string;
    code: string;
    name: string;
    applies_to: string;
    scope: 'global' | 'school';
  }[];
  rolePermissions: string[];
  subRolePermissions: string[];
  assignments: UserAssignment[];
}

export const getUserPermissions = (userId: string) =>
  call<UserPermissions>(`/v1/users/${userId}/permissions`);

export const addSubRole = (userId: string, subRoleId: string) =>
  call(`/v1/users/${userId}/sub-roles`, {
    method: 'POST',
    body: JSON.stringify({ subRoleId }),
  });

export const removeSubRole = (userId: string, subRoleId: string) =>
  call(`/v1/users/${userId}/sub-roles/${encodeURIComponent(subRoleId)}`, {
    method: 'DELETE',
  });

export const createAssignment = (input: {
  userId: string;
  permission: string;
  effect?: 'grant' | 'deny';
  resourceType: 'school' | 'fund_component' | 'class' | 'subject';
  resourceId?: string;
  validFrom?: string;
  validTo?: string;
}) =>
  call<{ id: string }>('/v1/assignments', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const deleteAssignment = (id: string) =>
  call<{ id: string }>(`/v1/assignments/${id}`, { method: 'DELETE' });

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

export interface ExportedCredential {
  studentId: string;
  fullName: string;
  nisn: string | null;
  username: string;
  temporaryPassword: string;
}

export const exportStudentCredentials = (classId: string) =>
  call<{ classId: string; className: string; count: number; rows: ExportedCredential[] }>(
    '/v1/students/credentials/export',
    { method: 'POST', body: JSON.stringify({ classId }) },
  );

/** Kartu QR butuh header Authorization, jadi diunduh sebagai blob. */
export async function studentQrCard(id: string): Promise<Blob> {
  const res = await sendWithAuth(`/v1/students/${id}/qr-card.pdf`, {});
  if (!res.ok) throw new ApiError('ERROR', 'Gagal mengunduh kartu QR', res.status);
  return res.blob();
}

/** Satu PDF berisi kartu seluruh siswa aktif di kelas (8 per halaman A4). */
export async function studentQrCards(classId: string): Promise<Blob> {
  const res = await sendWithAuth(`/v1/students/qr-cards.pdf?classId=${classId}`, {});
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string };
    };
    throw new ApiError(
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'Gagal mengunduh kartu QR kelas',
      res.status,
    );
  }
  return res.blob();
}

export interface QuestionOption {
  id?: string;
  label: string;
  content_text: string | null;
  content_media_id?: string | null;
  is_correct: boolean;
}

export interface QuestionRow {
  id: string;
  subject_id: string;
  group_id: string | null;
  code: string | null;
  stem_text: string;
  direction: 'ltr' | 'rtl';
  option_count: number;
  score_weight: string;
  difficulty: 'easy' | 'medium' | 'hard' | null;
  status: 'draft' | 'review' | 'approved' | 'archived';
  version: number;
  updated_at: string;
  subject_code: string;
  subject_name: string;
}

export interface QuestionDetail extends QuestionRow {
  options: QuestionOption[];
}

export interface QuestionInput {
  subjectId: string;
  code?: string;
  stemText: string;
  direction: 'ltr' | 'rtl';
  difficulty?: 'easy' | 'medium' | 'hard';
  status?: 'draft' | 'review' | 'approved';
  options: { label: string; contentText: string; isCorrect: boolean }[];
}

export const listQuestions = (query: string) => call<QuestionRow[]>(`/v1/questions?${query}`);

export const getQuestion = (id: string) => call<QuestionDetail>(`/v1/questions/${id}`);

export const createQuestion = (input: QuestionInput) =>
  call<QuestionDetail>('/v1/questions', { method: 'POST', body: JSON.stringify(input) });

export const updateQuestion = (id: string, input: QuestionInput & { version: number }) =>
  call<QuestionDetail>(`/v1/questions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export interface ImportQuestionsResult {
  imported: number;
  needsKey: number;
  ids: string[];
  warnings: string[];
}

/** Impor dokumen: .docx, .doc legacy, .rtf, .pdf. Content-type dari ekstensi. */
export async function importQuestions(
  subjectId: string,
  file: File,
): Promise<ImportQuestionsResult> {
  const lower = file.name.toLowerCase();
  const mime = lower.endsWith('.doc')
    ? 'application/msword'
    : lower.endsWith('.rtf')
      ? 'application/rtf'
      : lower.endsWith('.pdf')
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const res = await sendWithAuth(`/v1/questions/import?subjectId=${subjectId}`, {
    method: 'POST',
    headers: { 'content-type': mime },
    body: file,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string };
    };
    throw new ApiError(
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'Impor gagal',
      res.status,
    );
  }
  const body = (await res.json()) as { data: ImportQuestionsResult };
  return body.data;
}

export interface ExamRow {
  id: string;
  title: string;
  status: 'draft' | 'published' | 'closed' | 'archived';
  duration_minutes: number;
  scheduled_start_at: string;
  scheduled_end_at: string;
  result_release: 'immediate' | 'after_window' | 'manual';
  subject_code: string;
  subject_name: string;
  academic_year_name: string;
  term_name: string;
  question_count: number;
  unkeyed_count: number;
  class_count: number;
}

export interface ExamQuestionRef {
  position: number;
  id: string;
  code: string | null;
  stem_text: string;
  direction: 'ltr' | 'rtl';
  option_count: number;
  status: string;
}

export interface ExamDetail extends ExamRow {
  academic_year_id: string;
  subject_id: string;
  term_id: string;
  instructions: string | null;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  passing_score: string | null;
  published_at: string | null;
  questions: ExamQuestionRef[];
  classes: { id: string; name: string; grade_level: number }[];
}

export interface PublishResult {
  examId: string;
  versionId: string;
  version: number;
  checksum: string;
  signature: string | null;
  questionCount: number;
  publishedAt: string;
  participants: { created: number; total: number };
  idempotent: boolean;
}

export const listExams = (query: string) => call<ExamRow[]>(`/v1/exams?${query}`);

export const rescheduleDraftExams = (input: {
  scheduledStartAt: string;
  durationMinutes: number;
  examIds?: string[];
}) =>
  call<{ updated: number; scheduledStartAt: string; scheduledEndAt: string }>(
    '/v1/exams/reschedule',
    { method: 'POST', body: JSON.stringify(input) },
  );

export const getExam = (id: string) => call<ExamDetail>(`/v1/exams/${id}`);

export const createExam = (input: {
  academicYearId: string;
  termId: string;
  subjectId: string;
  title: string;
  instructions?: string;
  durationMinutes: number;
  scheduledStartAt: string;
  scheduledEndAt: string;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  resultRelease: 'immediate' | 'after_window' | 'manual';
}) => call<ExamDetail>('/v1/exams', { method: 'POST', body: JSON.stringify(input) });

export const setExamQuestions = (id: string, ids: string[]) =>
  call<ExamDetail>(`/v1/exams/${id}/questions`, {
    method: 'PUT',
    body: JSON.stringify({ ids }),
  });

export const setExamClasses = (id: string, ids: string[]) =>
  call<ExamDetail>(`/v1/exams/${id}/classes`, {
    method: 'PUT',
    body: JSON.stringify({ ids }),
  });

export const publishExam = (id: string) =>
  call<PublishResult>(`/v1/exams/${id}/publish`, { method: 'POST' });

export interface ExamResultRow {
  participantId: string;
  studentName: string;
  nisn: string | null;
  className: string | null;
  status: string;
  score: number | null;
  correctCount: number | null;
  totalCount: number | null;
  submittedAt: string | null;
  submitReason: string | null;
  integrityFlagCount: number;
}

export interface ExamResults {
  exam: {
    id: string;
    title: string;
    subjectName: string;
    scheduledStartAt: string;
    passingScore: number | null;
  };
  summary: {
    total: number;
    submitted: number;
    averageScore: number | null;
    highestScore: number | null;
    lowestScore: number | null;
    passed: number | null;
    integrityFlags: number;
  };
  rows: ExamResultRow[];
}

export const getExamResults = (examId: string) => call<ExamResults>(`/v1/exams/${examId}/results`);

export async function downloadExamResults(examId: string, format: 'xlsx' | 'pdf') {
  const res = await sendWithAuth(`/v1/exams/${examId}/results?format=${format}`, {});
  if (!res.ok) throw new ApiError('ERROR', 'Gagal mengunduh rekap', res.status);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `rekap-${examId}.${format}`;
  link.click();
  URL.revokeObjectURL(url);
}

export const releaseExamResults = (examId: string) =>
  call<{ releasedAt: string; idempotent: boolean }>(`/v1/exams/${examId}/release-results`, {
    method: 'POST',
  });

export interface MonitorParticipant {
  participantId: string;
  studentName: string;
  nisn: string | null;
  className: string | null;
  status: string;
  startedAt: string | null;
  submittedAt: string | null;
  serverDeadlineAt: string | null;
  lastSeenAt: string | null;
  score: number | null;
  answered: number;
  flagged: number;
  integrityFlags: number;
}

export interface ExamMonitor {
  exam: {
    id: string;
    title: string;
    status: string;
    scheduledStartAt: string;
    scheduledEndAt: string;
    durationMinutes: number;
  };
  summary: { total: number; invited: number; started: number; submitted: number; flags: number };
  classes: { id: string; name: string }[];
  serverNow: string;
  participants: MonitorParticipant[];
}

export const getExamMonitor = (examId: string) => call<ExamMonitor>(`/v1/exams/${examId}/monitor`);

export const extendExamParticipant = (
  examId: string,
  participantId: string,
  extraMinutes: number,
  reason: string,
) =>
  call<{ participantId: string; serverDeadlineAt: string }>(
    `/v1/exams/${examId}/participants/${participantId}/extend`,
    { method: 'POST', body: JSON.stringify({ extraMinutes, reason }) },
  );

export const bulkStartExam = (examId: string, classId: string) =>
  call<{ started: number; alreadyStarted: number; serverDeadlineAt: string }>(
    `/v1/exams/${examId}/bulk-start`,
    { method: 'POST', body: JSON.stringify({ classId }) },
  );

export const forceSubmitParticipant = (examId: string, participantId: string) =>
  call<{ alreadySubmitted: boolean; score: number; correctCount: number; totalCount: number }>(
    `/v1/exams/${examId}/participants/${participantId}/force-submit`,
    { method: 'POST' },
  );

// ── Keuangan ────────────────────────────────────────────────────────────────

export interface FinanceAccount {
  id: string;
  code: string;
  name: string;
  type: string;
  normal_balance: string;
  is_cash: boolean;
  custodian_user_id: string | null;
  is_system: boolean;
  is_active: boolean;
}

export const listFinanceAccounts = () => call<FinanceAccount[]>('/v1/finance/accounts');

export interface FundComponent {
  id: string;
  code: string;
  name: string;
  kind: string;
  is_restricted: boolean;
  is_active: boolean;
}

export const listFundComponents = () => call<FundComponent[]>('/v1/finance/funds');

export interface FinanceSummary {
  cash: number;
  funds: { code: string; name: string; balance: number }[];
  outstanding: { total: number; count: number };
  paymentsMonth: { total: number; count: number };
}

export const getFinanceSummary = () => call<FinanceSummary>('/v1/finance/reports/summary');

export interface InvoiceSchedule {
  id: string;
  fund_component_id: string;
  fund_code: string;
  fund_name: string;
  academic_year_id: string;
  term_id: string | null;
  class_id: string | null;
  class_name: string | null;
  grade_level: number | null;
  amount: string;
  due_day: number;
  recurrence: 'once' | 'monthly';
  is_active: boolean;
}

export const listInvoiceSchedules = () => call<InvoiceSchedule[]>('/v1/finance/invoice-schedules');

export const createInvoiceSchedule = (input: {
  fundComponentId: string;
  academicYearId: string;
  termId?: string;
  classId?: string;
  gradeLevel?: number;
  amount: number;
  dueDay: number;
  recurrence: 'once' | 'monthly';
}) =>
  call<{ id: string }>('/v1/finance/invoice-schedules', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export interface InvoiceRow {
  id: string;
  student_id: string;
  full_name: string;
  nisn: string | null;
  fund_code: string;
  fund_name: string;
  period_key: string;
  amount: string;
  discount_amount: string;
  due_date: string;
  status: string;
  class_id: string | null;
  class_name: string | null;
  paid_amount: string;
  outstanding: string;
}

export const listFinanceInvoices = (params: {
  status?: string;
  classId?: string;
  q?: string;
  studentId?: string;
  limit?: number;
}) => {
  const query = new URLSearchParams();
  if (params.status) query.set('status', params.status);
  if (params.classId) query.set('classId', params.classId);
  if (params.q) query.set('q', params.q);
  if (params.studentId) query.set('studentId', params.studentId);
  query.set('limit', String(params.limit ?? 100));
  return call<InvoiceRow[]>(`/v1/finance/invoices?${query.toString()}`);
};

export const generateInvoices = (input: {
  scheduleId: string;
  periodKey: string;
  dueDate: string;
}) =>
  call<{ created: number; periodKey: string }>('/v1/finance/invoices/generate', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export interface FinancePaymentRow {
  id: string;
  receipt_no: string;
  paid_at: string;
  method: string;
  amount: string;
  status: string;
  note: string | null;
  full_name: string;
  nisn: string | null;
}

export const listFinancePayments = (params: { from?: string; to?: string; studentId?: string }) => {
  const query = new URLSearchParams();
  if (params.from) query.set('from', params.from);
  if (params.to) query.set('to', params.to);
  if (params.studentId) query.set('studentId', params.studentId);
  return call<FinancePaymentRow[]>(`/v1/finance/payments?${query.toString()}`);
};

export const recordFinancePayment = (input: {
  studentId: string;
  paidAt: string;
  method: 'cash' | 'transfer' | 'other';
  cashAccountId: string;
  amount: number;
  allocations: { invoiceId: string; amount: number }[];
  note?: string;
}) =>
  call<{ id: string; receiptNo: string; amount: number; credit: number }>('/v1/finance/payments', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(input),
  });

export async function downloadFinanceReceipt(paymentId: string): Promise<Blob> {
  const res = await sendWithAuth(`/v1/finance/payments/${paymentId}/receipt.pdf`, {});
  if (!res.ok) throw new ApiError('ERROR', 'Gagal mengunduh kuitansi', res.status);
  return res.blob();
}

export interface CashBook {
  accounts: {
    code: string;
    name: string;
    opening: string;
    debit: string;
    credit: string;
    balance: number;
  }[];
  rows: {
    entry_date: string;
    entry_no: string;
    description: string;
    account_name: string;
    debit: string;
    credit: string;
    balance: number;
  }[];
}

export const getCashBook = (from: string, to: string) =>
  call<CashBook>(`/v1/finance/reports/cash-book?from=${from}&to=${to}`);

export const getFundBalances = (asOf: string) =>
  call<{ code: string; name: string; balance: string }[]>(
    `/v1/finance/reports/fund-balances?asOf=${asOf}`,
  );

export interface OutstandingReport {
  total: number;
  byFund: { code: string; name: string; invoices: number; outstanding: string }[];
  rows: {
    id: string;
    full_name: string;
    class_name: string | null;
    fund_code: string;
    period_key: string;
    due_date: string;
    status: string;
    outstanding: string;
  }[];
}

export const getOutstandingReport = (classId?: string) =>
  call<OutstandingReport>(`/v1/finance/reports/outstanding${classId ? `?classId=${classId}` : ''}`);

export const getPaymentRecap = (from: string, to: string) =>
  call<{
    total: number;
    count: number;
    rows: { day: string; method: string; count: number; total: string }[];
  }>(`/v1/finance/reports/payments?from=${from}&to=${to}`);

export interface FinanceLoanReport {
  totalPrincipal: number;
  totalOutstanding: number;
  rows: {
    id: string;
    principal_amount: string;
    outstanding_amount: string;
    start_date: string;
    due_date: string;
    purpose: string | null;
    status: string;
    from_fund_code: string;
    from_fund_name: string;
    to_fund_code: string;
    to_fund_name: string;
    approved_by_name: string | null;
  }[];
}

export const getFinanceLoanReport = () => call<FinanceLoanReport>('/v1/finance/reports/loans');

export interface FinanceBalanceSheet {
  asOf: string | null;
  assets: {
    total: number;
    accounts: { id: string; code: string; name: string; balance: number }[];
  };
  liabilities: {
    total: number;
    accounts: { id: string; code: string; name: string; balance: number }[];
  };
  equity: {
    total: number;
    funds: { id: string; code: string; name: string; balance: number }[];
  };
  balanced: boolean;
  difference: number;
}

export const getFinanceBalanceSheet = (asOf: string) =>
  call<FinanceBalanceSheet>(`/v1/finance/reports/balance-sheet?asOf=${asOf}`);

export interface FinanceAuditRow {
  id: string;
  created_at: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_name: string | null;
  ip: string | null;
  user_agent: string | null;
  before: unknown;
  after: unknown;
}

export const getFinanceAuditTrail = (params: { from?: string; to?: string; limit?: number }) => {
  const query = new URLSearchParams();
  if (params.from) query.set('from', params.from);
  if (params.to) query.set('to', params.to);
  query.set('limit', String(params.limit ?? 100));
  return call<FinanceAuditRow[]>(`/v1/finance/reports/audit-trail?${query.toString()}`);
};

export async function downloadFinanceReportXlsx(from: string, to: string) {
  const res = await sendWithAuth(`/v1/finance/reports/export?from=${from}&to=${to}`, {});
  if (!res.ok) throw new ApiError('ERROR', 'Gagal mengunduh laporan keuangan', res.status);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `laporan-keuangan-${from}-${to}.xlsx`;
  link.click();
  URL.revokeObjectURL(url);
}

export interface FinanceSettings {
  default_cash_account_id: string | null;
  default_bank_account_id: string | null;
  principal_approval_threshold: string;
}

export const getFinanceSettings = () => call<FinanceSettings>('/v1/finance/settings');

export const updateFinanceSettings = (input: {
  principalApprovalThreshold?: number;
  defaultCashAccountId?: string;
  defaultBankAccountId?: string;
}) =>
  call<{ ok: true }>('/v1/finance/settings', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const setupFinance = () =>
  call<{ accounts: number; funds: number; periodId: string }>('/v1/finance/setup', {
    method: 'POST',
  });

export interface FinanceExpense {
  id: string;
  title: string;
  description: string | null;
  category: string;
  amount: string;
  expense_date: string;
  status: string;
  fund_component_id: string;
  fund_code: string;
  fund_name: string;
  cash_account_name: string | null;
  receipt_media_id: string | null;
  receipt_url: string | null;
  requested_by_name: string;
  approved_at: string | null;
  paid_at: string | null;
}

export const listFinanceExpenses = (status?: string) =>
  call<FinanceExpense[]>(
    `/v1/finance/expenses${status ? `?status=${encodeURIComponent(status)}` : ''}`,
  );

export const createFinanceExpense = (input: {
  fundComponentId: string;
  title: string;
  description?: string;
  category: 'operasional' | 'kegiatan' | 'konsumsi' | 'lain';
  amount: number;
  expenseDate: string;
  receiptMediaId?: string;
}) =>
  call<{ id: string }>('/v1/finance/expenses', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const getFinanceExpenseContext = () =>
  call<{
    funds: FundComponent[];
    accounts: FinanceAccount[];
    settings: FinanceSettings;
  }>('/v1/finance/expense-context');

export const uploadMedia = async (file: File) => {
  const res = await sendWithAuth('/v1/media', {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  });
  return parse<{ id: string; url: string; mime: string; size: number }>(res);
};

export const submitFinanceExpense = (id: string) =>
  call<{ id: string }>(`/v1/finance/expenses/${id}/submit`, { method: 'POST' });

export const approveFinanceExpense = (id: string) =>
  call<{ id: string }>(`/v1/finance/expenses/${id}/approve`, { method: 'POST' });

export const rejectFinanceExpense = (id: string, reason: string) =>
  call<{ id: string }>(`/v1/finance/expenses/${id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });

export const payFinanceExpense = (id: string, cashAccountId: string) =>
  call<{ id: string }>(`/v1/finance/expenses/${id}/pay`, {
    method: 'POST',
    body: JSON.stringify({ cashAccountId }),
  });

export const voidFinanceExpense = (id: string, reason: string) =>
  call<{ id: string }>(`/v1/finance/expenses/${id}/void`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });

export interface FinanceLoan {
  id: string;
  principal_amount: string;
  outstanding_amount: string;
  start_date: string;
  due_date: string;
  purpose: string | null;
  status: string;
  disbursement_entry_id: string | null;
  from_fund_code: string;
  from_fund_name: string;
  to_fund_code: string;
  to_fund_name: string;
  approved_by_name: string | null;
  installments: number;
}

export const listFinanceLoans = () => call<FinanceLoan[]>('/v1/finance/loans');

export const createFinanceLoan = (input: {
  fromFundId: string;
  toFundId: string;
  principalAmount: number;
  startDate: string;
  dueDate: string;
  purpose?: string;
}) =>
  call<{ id: string }>('/v1/finance/loans', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const approveFinanceLoan = (id: string) =>
  call<{ id: string; status: string; journalEntryId: string }>(`/v1/finance/loans/${id}/approve`, {
    method: 'POST',
  });

export const repayFinanceLoan = (id: string, amount: number) =>
  call<{ id: string; outstanding: number; journalEntryId: string; status: string }>(
    `/v1/finance/loans/${id}/repay`,
    {
      method: 'POST',
      body: JSON.stringify({ amount }),
    },
  );

export interface FinancePeriod {
  id: string;
  period_start: string;
  period_end: string;
  status: 'open' | 'closed';
  closed_at: string | null;
  close_reason: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  closed_by_name: string | null;
  reopened_by_name: string | null;
}

export const listFinancePeriods = () => call<FinancePeriod[]>('/v1/finance/periods');

export const closeFinancePeriod = (id: string, reason: string) =>
  call<{ id: string; status: string; closedAt: string; reason: string }>(
    `/v1/finance/periods/${id}/close`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );

export const reopenFinancePeriod = (id: string, reason: string) =>
  call<{ id: string; status: string; reopenedAt: string; reason: string }>(
    `/v1/finance/periods/${id}/reopen`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );

export interface CashBalanceRow {
  id: string;
  code: string;
  name: string;
  balance: string;
}

export const listFinanceCashBalances = () => call<CashBalanceRow[]>('/v1/finance/cash-balances');

export const adjustFinanceCash = (input: {
  cashAccountId: string;
  fundComponentId: string;
  actualBalance: number;
  reason: string;
}) =>
  call<{
    journalEntryId: string;
    entryDate: string;
    periodKey: string;
    bookBalance: number;
    actualBalance: number;
    difference: number;
  }>('/v1/finance/cash-adjustments', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export interface FinanceOpeningStatus {
  posted: boolean;
  id?: string;
  entry_no?: string;
  entry_date?: string;
}

export const getFinanceOpening = () => call<FinanceOpeningStatus>('/v1/finance/opening');

export const postFinanceOpening = (input: {
  cutoverDate: string;
  cashBalances: { accountId: string; balance: number }[];
  fundBalances: { fundComponentId: string; balance: number }[];
}) =>
  call<{
    journalEntryId: string;
    cutoverDate: string;
    debitTotal: number;
    creditTotal: number;
  }>('/v1/finance/opening', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export type AttendanceDeviceMode = 'qr' | 'face' | 'hybrid';
export type AttendanceDeviceStatus = 'active' | 'inactive' | 'retired';

export interface AttendanceDevice {
  id: string;
  serial: string;
  name: string;
  location: string | null;
  mode: AttendanceDeviceMode;
  status: AttendanceDeviceStatus;
  key_version: number;
  firmware_version: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttendanceDeviceWithSecret extends AttendanceDevice {
  secret: string;
}

export const listDevices = (params: { status?: string; q?: string } = {}) => {
  const query = new URLSearchParams();
  if (params.status) query.set('status', params.status);
  if (params.q?.trim()) query.set('q', params.q.trim());
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return call<AttendanceDevice[]>(`/v1/devices${suffix}`);
};

export const createDevice = (input: {
  serial: string;
  name: string;
  location?: string;
  mode: AttendanceDeviceMode;
}) =>
  call<AttendanceDeviceWithSecret>('/v1/devices', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const updateDevice = (
  id: string,
  input: { name?: string; location?: string | null; mode?: AttendanceDeviceMode },
) =>
  call<AttendanceDevice>(`/v1/devices/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const setDeviceStatus = (id: string, status: AttendanceDeviceStatus) =>
  call<AttendanceDevice>(`/v1/devices/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });

export const rotateDeviceKey = (id: string) =>
  call<AttendanceDeviceWithSecret>(`/v1/devices/${id}/rotate-key`, { method: 'POST' });

export interface AttendanceClassSummary {
  classId: string;
  className: string;
  academicYearName: string;
  total: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  sick: number;
  notRecorded: number;
}

export interface AttendanceDailyStudent {
  studentId: string;
  fullName: string;
  nisn: string | null;
  classId: string;
  className: string;
  academicYearName: string;
  status: string | null;
  source: string | null;
  checkInAt: string | null;
  note: string | null;
  locked: boolean;
}

export interface DailyAttendanceReport {
  schoolName: string;
  date: string;
  classId: string | null;
  classes: AttendanceClassSummary[];
  students: AttendanceDailyStudent[];
}

export interface AttendanceMonthlyStudent {
  studentId: string;
  fullName: string;
  nisn: string | null;
  classId: string;
  className: string;
  academicYearName: string;
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  sick: number;
}

export interface MonthlyAttendanceReport {
  schoolName: string;
  month: string;
  classId: string | null;
  students: AttendanceMonthlyStudent[];
}

export const getDailyAttendance = (date: string, classId?: string) => {
  const query = new URLSearchParams({ date });
  if (classId) query.set('classId', classId);
  return call<DailyAttendanceReport>(`/v1/attendance/reports/daily?${query.toString()}`);
};

export const getMonthlyAttendance = (month: string, classId?: string) => {
  const query = new URLSearchParams({ month });
  if (classId) query.set('classId', classId);
  return call<MonthlyAttendanceReport>(`/v1/attendance/reports/monthly?${query.toString()}`);
};

export async function downloadAttendanceReport(
  mode: 'daily' | 'monthly',
  value: string,
  classId?: string,
) {
  const query = new URLSearchParams();
  if (mode === 'daily') query.set('date', value);
  else query.set('month', value);
  if (classId) query.set('classId', classId);
  query.set('format', 'xlsx');
  const res = await sendWithAuth(`/v1/attendance/reports/${mode}?${query.toString()}`, {});
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string };
    };
    throw new ApiError(
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'Gagal mengunduh rekap absensi',
      res.status,
    );
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `rekap-absensi-${mode === 'daily' ? 'harian' : 'bulanan'}-${value}.xlsx`;
  link.click();
  URL.revokeObjectURL(url);
}

export const correctAttendance = (input: {
  studentId: string;
  date: string;
  status: 'present' | 'late' | 'absent' | 'excused' | 'sick';
  reason: string;
}) =>
  call<{
    daily: {
      id: string;
      student_id: string;
      attendance_date: string;
      status: string;
      source: string;
      note: string | null;
      locked: boolean;
    };
    correction: { id: string; old_status: string; new_status: string; reason: string };
  }>('/v1/attendance/corrections', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export interface AttendanceMonthLock {
  month: string;
  locked_by: string | null;
  locked_by_name: string | null;
  locked_at: string;
}

export const listAttendanceMonthLocks = () =>
  call<AttendanceMonthLock[]>('/v1/attendance/month-locks');

export const lockAttendanceMonth = (month: string) =>
  call<AttendanceMonthLock>(`/v1/attendance/month-locks/${month}`, { method: 'POST' });

export const unlockAttendanceMonth = (month: string) =>
  call<AttendanceMonthLock>(`/v1/attendance/month-locks/${month}`, { method: 'DELETE' });
