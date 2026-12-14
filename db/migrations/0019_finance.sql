-- 0019: P3 keuangan double-entry — skema + integritas jurnal (T9.1/T9.2).
create type account_type as enum ('asset', 'liability', 'equity', 'revenue', 'expense');
create type period_status as enum ('open', 'closed');
create type journal_status as enum ('draft', 'posted', 'void');
create type invoice_status as enum ('open', 'partial', 'paid', 'void', 'overdue');
create type payment_method as enum ('cash', 'transfer', 'other');
create type expense_status as enum ('draft', 'submitted', 'approved', 'rejected', 'paid', 'void');
create type loan_status as enum ('proposed', 'active', 'paid', 'void');

create table fund_components (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  code text not null,
  name text not null,
  kind text not null check (kind in ('tuition', 'development', 'exam', 'other_income', 'operational')),
  is_restricted boolean not null default true,
  default_custodian_user_id uuid references users (id),
  is_active boolean not null default true,
  unique (school_id, code)
);

create table accounts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  code text not null,
  name text not null,
  type account_type not null,
  normal_balance text not null check (normal_balance in ('debit', 'credit')),
  is_cash boolean not null default false,
  custodian_user_id uuid references users (id),
  is_system boolean not null default false,
  is_active boolean not null default true,
  unique (school_id, code),
  constraint ck_cash_custodian check (not is_cash or custodian_user_id is not null)
);

create table fiscal_periods (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  period_start date not null,
  period_end date not null,
  status period_status not null default 'open',
  closed_by uuid references users (id),
  closed_at timestamptz,
  unique (school_id, period_start),
  constraint ck_period_range check (period_end > period_start)
);

create table document_sequences (
  school_id uuid not null references schools (id),
  doc_type text not null,
  period_key text not null,
  last_value bigint not null default 0,
  primary key (school_id, doc_type, period_key)
);

create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  entry_no text not null,
  entry_date date not null,
  description text not null,
  source_type text not null,
  source_id uuid,
  status journal_status not null default 'draft',
  reversal_of_entry_id uuid references journal_entries (id),
  created_by uuid not null references users (id),
  posted_by uuid references users (id),
  posted_at timestamptz,
  unique (school_id, entry_no)
);
create index ix_journal_entries_school_date on journal_entries (school_id, entry_date desc);

create table journal_lines (
  id bigserial primary key,
  school_id uuid not null references schools (id),
  entry_id uuid not null references journal_entries (id) on delete restrict,
  line_no int not null,
  account_id uuid not null references accounts (id),
  fund_component_id uuid references fund_components (id),
  debit numeric(18, 2) not null default 0,
  credit numeric(18, 2) not null default 0,
  memo text,
  constraint ck_line_one_side check (
    (debit > 0 and credit = 0) or (credit > 0 and debit = 0)
  ),
  unique (entry_id, line_no)
);
create index ix_journal_lines_entry on journal_lines (entry_id);
create index ix_journal_lines_fund on journal_lines (fund_component_id) where fund_component_id is not null;
create index ix_journal_lines_account on journal_lines (account_id);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  student_id uuid not null references students (id),
  fund_component_id uuid not null references fund_components (id),
  academic_year_id uuid not null references academic_years (id),
  term_id uuid references terms (id),
  period_key text not null,
  amount numeric(18, 2) not null check (amount > 0),
  discount_amount numeric(18, 2) not null default 0 check (discount_amount >= 0),
  due_date date not null,
  status invoice_status not null default 'open',
  created_at timestamptz not null default now(),
  unique (student_id, fund_component_id, period_key)
);
create index ix_invoices_school_status_due on invoices (school_id, status, due_date);

create table invoice_schedules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  fund_component_id uuid not null references fund_components (id),
  academic_year_id uuid not null references academic_years (id),
  term_id uuid references terms (id),
  class_id uuid references classes (id),
  grade_level int,
  amount numeric(18, 2) not null check (amount > 0),
  due_day int not null check (due_day between 1 and 28),
  recurrence text not null default 'monthly' check (recurrence in ('once', 'monthly')),
  is_active boolean not null default true
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  student_id uuid not null references students (id),
  receipt_no text not null,
  paid_at timestamptz not null,
  method payment_method not null,
  cash_account_id uuid not null references accounts (id),
  amount numeric(18, 2) not null check (amount > 0),
  received_by_user_id uuid not null references users (id),
  journal_entry_id uuid not null references journal_entries (id),
  status journal_status not null default 'posted',
  note text,
  unique (school_id, receipt_no)
);
create index ix_payments_school_date on payments (school_id, paid_at desc);

create table payment_allocations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  payment_id uuid not null references payments (id) on delete cascade,
  invoice_id uuid not null references invoices (id),
  amount numeric(18, 2) not null check (amount > 0),
  unique (payment_id, invoice_id)
);

create table student_credits (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  student_id uuid not null references students (id),
  source_payment_id uuid references payments (id),
  amount numeric(18, 2) not null check (amount > 0),
  remaining numeric(18, 2) not null check (remaining >= 0),
  status text not null default 'open' check (status in ('open', 'applied', 'refunded', 'void')),
  created_at timestamptz not null default now()
);
create index ix_student_credits_open on student_credits (school_id, student_id) where status = 'open';

create table custody_transfers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  fund_component_id uuid not null references fund_components (id),
  from_cash_account_id uuid not null references accounts (id),
  to_cash_account_id uuid not null references accounts (id),
  amount numeric(18, 2) not null check (amount > 0),
  transferred_at timestamptz not null,
  received_by_user_id uuid not null references users (id),
  journal_entry_id uuid not null references journal_entries (id),
  status journal_status not null default 'posted'
);

create table expense_requests (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  fund_component_id uuid not null references fund_components (id),
  title text not null,
  description text,
  category text not null,
  amount numeric(18, 2) not null check (amount > 0),
  expense_date date not null,
  cash_account_id uuid references accounts (id),
  receipt_media_id uuid references media_files (id),
  status expense_status not null default 'draft',
  requested_by uuid not null references users (id),
  approved_by uuid references users (id),
  approved_at timestamptz,
  paid_at timestamptz,
  journal_entry_id uuid references journal_entries (id),
  created_at timestamptz not null default now()
);
create index ix_expenses_school_status on expense_requests (school_id, status, expense_date desc);

create table internal_loans (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  from_fund_id uuid not null references fund_components (id),
  to_fund_id uuid not null references fund_components (id),
  principal_amount numeric(18, 2) not null check (principal_amount > 0),
  outstanding_amount numeric(18, 2) not null check (outstanding_amount >= 0),
  start_date date not null,
  due_date date not null,
  purpose text,
  status loan_status not null default 'proposed',
  approved_by uuid references users (id),
  disbursement_entry_id uuid references journal_entries (id),
  agreement_media_id uuid references media_files (id),
  created_at timestamptz not null default now(),
  constraint ck_loan_distinct_funds check (from_fund_id <> to_fund_id)
);

create table loan_installments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  loan_id uuid not null references internal_loans (id) on delete cascade,
  due_date date not null,
  amount numeric(18, 2) not null check (amount > 0),
  paid_amount numeric(18, 2) not null default 0 check (paid_amount >= 0),
  paid_at timestamptz,
  journal_entry_id uuid references journal_entries (id)
);

create table finance_settings (
  school_id uuid primary key references schools (id),
  default_cash_account_id uuid references accounts (id),
  default_bank_account_id uuid references accounts (id),
  principal_approval_threshold numeric(18, 2) not null default 1000000
    check (principal_approval_threshold >= 0),
  updated_at timestamptz not null default now()
);

create table idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  key text not null,
  endpoint text not null,
  request_hash text not null,
  response_code int,
  response_body jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  unique (school_id, key, endpoint)
);
create index ix_idempotency_cleanup on idempotency_keys (expires_at);

-- updated_at
create trigger trg_finance_settings_updated_at before update on finance_settings
  for each row execute function set_updated_at();

-- Nomor dokumen atomik per sekolah/jenis/periode.
create function next_document_no(p_school_id uuid, p_doc_type text, p_period_key text)
returns bigint
language sql
as $$
  insert into document_sequences (school_id, doc_type, period_key, last_value)
  values (p_school_id, p_doc_type, p_period_key, 1)
  on conflict (school_id, doc_type, period_key) do update
    set last_value = document_sequences.last_value + 1
  returning last_value;
$$;

-- Jurnal balance dicek saat commit.
create function check_journal_balance() returns trigger
language plpgsql
as $$
declare
  d numeric;
  c numeric;
begin
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into d, c
    from journal_lines where entry_id = new.entry_id;
  if d <> c then
    raise exception 'JOURNAL_NOT_BALANCED entry=% debit=% credit=%', new.entry_id, d, c;
  end if;
  return new;
end $$;

create constraint trigger trg_journal_balance
  after insert or update or delete on journal_lines
  deferrable initially deferred
  for each row execute function check_journal_balance();

-- Entri posted tidak boleh diubah/dihapus.
create function forbid_posted_entry_mutation() returns trigger
language plpgsql
as $$
begin
  if old.status = 'posted' then
    raise exception 'POSTED_ENTRY_IMMUTABLE';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger trg_journal_entry_lock
  before update or delete on journal_entries
  for each row execute function forbid_posted_entry_mutation();

-- Baris jurnal terkunci begitu entrinya posted.
create function forbid_posted_line_mutation() returns trigger
language plpgsql
as $$
declare
  s journal_status;
begin
  select status into s from journal_entries
   where id = case when tg_op = 'DELETE' then old.entry_id else new.entry_id end;
  if s is null then
    raise exception 'ENTRY_NOT_FOUND';
  end if;
  if s = 'posted' then
    raise exception 'POSTED_LINES_IMMUTABLE';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger trg_journal_lines_lock
  before insert or update or delete on journal_lines
  for each row execute function forbid_posted_line_mutation();

-- Dimensi dana: pendapatan/beban/ekuitas wajib dana; aset/liabilitas tanpa dana.
create function check_fund_dimension() returns trigger
language plpgsql
as $$
declare
  t account_type;
begin
  select type into t from accounts where id = new.account_id;
  if t in ('revenue', 'expense', 'equity') and new.fund_component_id is null then
    raise exception 'FUND_REQUIRED_FOR_%', t;
  end if;
  if t in ('asset', 'liability') and new.fund_component_id is not null then
    raise exception 'FUND_NOT_ALLOWED_FOR_%', t;
  end if;
  return new;
end $$;

create trigger trg_journal_fund_dimension
  before insert or update on journal_lines
  for each row execute function check_fund_dimension();

-- Posting hanya ke periode terbuka.
create function check_finance_period_open() returns trigger
language plpgsql
as $$
declare
  s period_status;
begin
  select status into s from fiscal_periods
   where school_id = new.school_id
     and new.entry_date between period_start and period_end;
  if s is null then
    raise exception 'PERIOD_NOT_FOUND';
  end if;
  if s <> 'open' then
    raise exception 'PERIOD_CLOSED';
  end if;
  return new;
end $$;

create trigger trg_journal_period_open
  before insert or update of entry_date, school_id on journal_entries
  for each row execute function check_finance_period_open();

-- RLS
alter table fund_components enable row level security;
alter table fund_components force row level security;
alter table accounts enable row level security;
alter table accounts force row level security;
alter table fiscal_periods enable row level security;
alter table fiscal_periods force row level security;
alter table document_sequences enable row level security;
alter table document_sequences force row level security;
alter table journal_entries enable row level security;
alter table journal_entries force row level security;
alter table journal_lines enable row level security;
alter table journal_lines force row level security;
alter table invoices enable row level security;
alter table invoices force row level security;
alter table invoice_schedules enable row level security;
alter table invoice_schedules force row level security;
alter table payments enable row level security;
alter table payments force row level security;
alter table payment_allocations enable row level security;
alter table payment_allocations force row level security;
alter table student_credits enable row level security;
alter table student_credits force row level security;
alter table custody_transfers enable row level security;
alter table custody_transfers force row level security;
alter table expense_requests enable row level security;
alter table expense_requests force row level security;
alter table internal_loans enable row level security;
alter table internal_loans force row level security;
alter table loan_installments enable row level security;
alter table loan_installments force row level security;
alter table finance_settings enable row level security;
alter table finance_settings force row level security;
alter table idempotency_keys enable row level security;
alter table idempotency_keys force row level security;

create policy fund_components_tenant on fund_components
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy accounts_tenant on accounts
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy fiscal_periods_tenant on fiscal_periods
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy document_sequences_tenant on document_sequences
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy journal_entries_tenant on journal_entries
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy journal_lines_tenant on journal_lines
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy invoices_tenant on invoices
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy invoice_schedules_tenant on invoice_schedules
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy payments_tenant on payments
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy payment_allocations_tenant on payment_allocations
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy student_credits_tenant on student_credits
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy custody_transfers_tenant on custody_transfers
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy expense_requests_tenant on expense_requests
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy internal_loans_tenant on internal_loans
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy loan_installments_tenant on loan_installments
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy finance_settings_tenant on finance_settings
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy idempotency_keys_tenant on idempotency_keys
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);

insert into permissions (code, module, description) values
  ('finance.read', 'finance', 'Melihat tagihan, pembayaran, dan laporan keuangan'),
  ('finance.payment.record', 'finance', 'Mencatat pembayaran siswa'),
  ('finance.expense.record', 'finance', 'Mengajukan pengeluaran'),
  ('finance.expense.approve', 'finance', 'Menyetujui pengeluaran'),
  ('finance.report.read', 'finance', 'Membaca laporan keuangan'),
  ('finance.manage', 'finance', 'Mengelola akun, komponen dana, dan periode')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'finance.read'),
  ('school_admin', 'finance.payment.record'),
  ('school_admin', 'finance.expense.record'),
  ('school_admin', 'finance.report.read'),
  ('school_admin', 'finance.manage'),
  ('principal', 'finance.read'),
  ('principal', 'finance.expense.approve'),
  ('principal', 'finance.report.read')
on conflict do nothing;
