import { useCallback, useEffect, useState } from 'react';
import {
  AlarmClock,
  ArrowRight,
  BadgeCheck,
  Ban,
  CircleCheck,
  CircleDashed,
  CircleDollarSign,
  CircleDot,
  CircleX,
  Clock,
  Download,
  FileText,
  HandCoins,
  Lock,
  LockOpen,
  Plus,
  Receipt,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Textarea } from '@/components/ui/textarea.js';
import { EmptyState } from './components/common/empty-state.js';
import { PageHeader } from './components/common/page-header.js';
import { StatusBadge } from './components/common/status-badge.js';
import { TableLoadingRows } from './components/common/table-loading-rows.js';
import {
  adjustFinanceCash,
  ApiError,
  approveFinanceExpense,
  approveFinanceLoan,
  closeFinancePeriod,
  createFinanceExpense,
  createFinanceLoan,
  createInvoiceSchedule,
  downloadFinanceReceipt,
  downloadFinanceReportXlsx,
  generateInvoices,
  getCashBook,
  getFinanceAuditTrail,
  getFinanceBalanceSheet,
  getFinanceExpenseContext,
  getFinanceLoanReport,
  getFinanceOpening,
  getFinanceSettings,
  getFinanceSummary,
  getOutstandingReport,
  getPaymentRecap,
  listAcademicYears,
  listClasses,
  listFinanceAccounts,
  listFinanceCashBalances,
  listFinanceExpenses,
  listFinanceInvoices,
  listFinanceLoans,
  listFinancePayments,
  listFinancePeriods,
  listFundComponents,
  listInvoiceSchedules,
  listStudents,
  listTerms,
  payFinanceExpense,
  postFinanceOpening,
  recordFinancePayment,
  reopenFinancePeriod,
  rejectFinanceExpense,
  repayFinanceLoan,
  setupFinance,
  submitFinanceExpense,
  updateFinanceSettings,
  uploadMedia,
  voidFinanceExpense,
  type AcademicYear,
  type CashBalanceRow,
  type CashBook,
  type ClassOption,
  type FinanceAccount,
  type FinanceAuditRow,
  type FinanceBalanceSheet,
  type FinanceExpense,
  type FinanceLoan,
  type FinanceLoanReport,
  type FinanceOpeningStatus,
  type FinancePaymentRow,
  type FinancePeriod,
  type FinanceSettings,
  type FinanceSummary,
  type FundComponent,
  type InvoiceRow,
  type InvoiceSchedule,
  type OutstandingReport,
  type StudentRow,
  type Term,
} from './api.js';
import { toast } from 'sonner';

const rupiah = (value: number | string) =>
  `Rp ${Number(value).toLocaleString('id-ID', { maximumFractionDigits: 0 })}`;
const errorText = (error: unknown) =>
  error instanceof ApiError ? `${error.message} (${error.code})` : 'Terjadi kesalahan';
const INVOICE_STATUS_ICON: Record<string, LucideIcon> = {
  open: CircleDashed,
  partial: CircleDot,
  overdue: AlarmClock,
  paid: CircleCheck,
  void: Ban,
};
const EXPENSE_STATUS_ICON: Record<string, LucideIcon> = {
  draft: CircleDashed,
  submitted: Clock,
  approved: CircleCheck,
  rejected: CircleX,
  paid: BadgeCheck,
  void: Ban,
};
const LOAN_STATUS_ICON: Record<string, LucideIcon> = {
  proposed: Clock,
  active: CircleDot,
  paid: BadgeCheck,
  void: Ban,
};
const LOAN_STATUS_TONE: Record<string, 'warning' | 'outline' | 'success' | 'danger'> = {
  proposed: 'warning',
  active: 'outline',
  paid: 'success',
  void: 'danger',
};
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const currentMonth = () => today().slice(0, 7);
const monthRange = (month: string): [string, string] => {
  const [year, index] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year!, index!, 0)).getUTCDate();
  return [`${month}-01`, `${month}-${String(last).padStart(2, '0')}`];
};

type Tab = 'summary' | 'invoices' | 'payments' | 'expenses' | 'loans' | 'closing' | 'reports';

export function FinancePage({
  canManage,
  canRecord,
  canApprove,
  canReport,
  canClosePeriod,
  canReadFinance,
}: {
  canManage: boolean;
  canRecord: boolean;
  canApprove: boolean;
  canReport: boolean;
  canClosePeriod: boolean;
  canReadFinance: boolean;
}) {
  const [tab, setTab] = useState<Tab>(() =>
    canReadFinance ? 'summary' : canRecord || canApprove ? 'expenses' : 'reports',
  );
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [funds, setFunds] = useState<FundComponent[]>([]);
  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [settings, setSettings] = useState<FinanceSettings | null>(null);
  const [threshold, setThreshold] = useState('');
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(true);
  const [schedules, setSchedules] = useState<InvoiceSchedule[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [payments, setPayments] = useState<FinancePaymentRow[]>([]);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [studentId, setStudentId] = useState('');
  const [studentInvoices, setStudentInvoices] = useState<InvoiceRow[]>([]);
  const [month, setMonth] = useState(currentMonth());
  const [cashBook, setCashBook] = useState<CashBook | null>(null);
  const [outstanding, setOutstanding] = useState<OutstandingReport | null>(null);
  const [recap, setRecap] = useState<{
    total: number;
    count: number;
    rows: { day: string; method: string; count: number; total: string }[];
  } | null>(null);
  const [loanReport, setLoanReport] = useState<FinanceLoanReport | null>(null);
  const [balanceSheet, setBalanceSheet] = useState<FinanceBalanceSheet | null>(null);
  const [auditTrail, setAuditTrail] = useState<FinanceAuditRow[]>([]);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<InvoiceRow | null>(null);
  const [expenses, setExpenses] = useState<FinanceExpense[]>([]);
  const [expensesLoading, setExpensesLoading] = useState(false);
  const [expenseStatus, setExpenseStatus] = useState('');
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseReceipt, setExpenseReceipt] = useState<File | null>(null);
  const [expenseReceiptKey, setExpenseReceiptKey] = useState(0);
  const [expensePay, setExpensePay] = useState<FinanceExpense | null>(null);
  const [expensePayAccount, setExpensePayAccount] = useState('');
  const [expenseVoid, setExpenseVoid] = useState<FinanceExpense | null>(null);
  const [expenseReject, setExpenseReject] = useState<FinanceExpense | null>(null);
  const [reason, setReason] = useState('');
  const [expenseForm, setExpenseForm] = useState({
    fundComponentId: '',
    title: '',
    description: '',
    category: 'operasional' as 'operasional' | 'kegiatan' | 'konsumsi' | 'lain',
    amount: '',
    expenseDate: today(),
  });
  const [loans, setLoans] = useState<FinanceLoan[]>([]);
  const [loansLoading, setLoansLoading] = useState(false);
  const [loanOpen, setLoanOpen] = useState(false);
  const [loanPay, setLoanPay] = useState<FinanceLoan | null>(null);
  const [loanAmount, setLoanAmount] = useState('');
  const [loanForm, setLoanForm] = useState({
    fromFundId: '',
    toFundId: '',
    principalAmount: '',
    startDate: today(),
    dueDate: addDays(30),
    purpose: '',
  });
  const [periods, setPeriods] = useState<FinancePeriod[]>([]);
  const [periodsLoading, setPeriodsLoading] = useState(false);
  const [cashBalances, setCashBalances] = useState<CashBalanceRow[]>([]);
  const [periodClose, setPeriodClose] = useState<FinancePeriod | null>(null);
  const [periodReopen, setPeriodReopen] = useState<FinancePeriod | null>(null);
  const [periodReason, setPeriodReason] = useState('');
  const [cashOpen, setCashOpen] = useState(false);
  const [cashForm, setCashForm] = useState({
    cashAccountId: '',
    fundComponentId: '',
    actualBalance: '',
    reason: '',
  });
  const [opening, setOpening] = useState<FinanceOpeningStatus | null>(null);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [openingDate, setOpeningDate] = useState(today());
  const [openingCash, setOpeningCash] = useState<Record<string, string>>({});
  const [openingFunds, setOpeningFunds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const [scheduleForm, setScheduleForm] = useState({
    fundComponentId: '',
    academicYearId: '',
    termId: '',
    classId: '',
    gradeLevel: '',
    amount: '150000',
    dueDay: '10',
    recurrence: 'monthly' as 'monthly' | 'once',
  });
  const [generateForm, setGenerateForm] = useState({
    scheduleId: '',
    periodKey: currentMonth(),
    dueDate: `${currentMonth()}-10`,
  });
  const [payForm, setPayForm] = useState({
    amount: '',
    method: 'cash' as 'cash' | 'transfer' | 'other',
    cashAccountId: '',
    note: '',
  });

  const loadExpenses = useCallback(async () => {
    setExpensesLoading(true);
    setError('');
    try {
      setExpenses(await listFinanceExpenses(expenseStatus ? expenseStatus : undefined));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setExpensesLoading(false);
    }
  }, [expenseStatus]);

  const loadLoans = useCallback(async () => {
    setLoansLoading(true);
    setError('');
    try {
      setLoans(await listFinanceLoans());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoansLoading(false);
    }
  }, []);

  const loadClosing = useCallback(async () => {
    setPeriodsLoading(true);
    setError('');
    try {
      const [periodRows, cashRows, openingStatus] = await Promise.all([
        listFinancePeriods(),
        listFinanceCashBalances(),
        getFinanceOpening(),
      ]);
      setPeriods(periodRows);
      setCashBalances(cashRows);
      setOpening(openingStatus);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPeriodsLoading(false);
    }
  }, []);

  const loadBase = useCallback(async () => {
    try {
      const [summaryData, fundRows, accountRows, settingsData] = await Promise.all([
        getFinanceSummary(),
        listFundComponents(),
        listFinanceAccounts(),
        getFinanceSettings(),
      ]);
      setSummary(summaryData);
      setFunds(fundRows);
      setAccounts(accountRows);
      setSettings(settingsData);
      setThreshold(String(Number(settingsData.principal_approval_threshold)));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const loadExpenseContext = useCallback(async () => {
    try {
      const context = await getFinanceExpenseContext();
      setFunds(context.funds);
      setAccounts(context.accounts);
      setSettings(context.settings);
      setThreshold(String(Number(context.settings.principal_approval_threshold)));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const refreshBase = useCallback(async () => {
    if (canReadFinance) {
      await loadBase();
    } else {
      await loadExpenseContext();
    }
  }, [canReadFinance, loadBase, loadExpenseContext]);

  const loadInvoices = useCallback(async () => {
    setInvoicesLoading(true);
    setError('');
    try {
      setInvoices(
        await listFinanceInvoices({
          ...(status ? { status } : {}),
          ...(search ? { q: search } : {}),
        }),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setInvoicesLoading(false);
    }
  }, [status, search]);

  const loadHelpers = useCallback(async () => {
    try {
      const [scheduleRows, studentRows, yearRows, termRows, classRows, paymentRows] =
        await Promise.all([
          listInvoiceSchedules(),
          listStudents('limit=100'),
          listAcademicYears(),
          listTerms(),
          listClasses(),
          listFinancePayments({}),
        ]);
      setSchedules(scheduleRows);
      setStudents(studentRows);
      setYears(yearRows);
      setTerms(termRows);
      setClasses(classRows);
      setPayments(paymentRows);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    if (canReadFinance) {
      void loadBase();
      void loadHelpers();
      void loadInvoices();
    } else {
      void loadExpenseContext();
    }
  }, [canReadFinance, loadBase, loadHelpers, loadInvoices, loadExpenseContext]);

  useEffect(() => {
    if (tab === 'expenses') void loadExpenses();
    if (tab === 'loans') void loadLoans();
    if (tab === 'closing') void loadClosing();
    if (tab === 'invoices') void loadInvoices();
    if (tab === 'payments')
      void listFinancePayments({})
        .then(setPayments)
        .catch(() => undefined);
    if (tab === 'reports' && canReport) {
      const [from, to] = monthRange(month);
      void Promise.all([
        getCashBook(from, to),
        getOutstandingReport(),
        getPaymentRecap(from, to),
        getFinanceLoanReport(),
        getFinanceBalanceSheet(to),
        getFinanceAuditTrail({ from, to, limit: 50 }),
      ])
        .then(([cash, arrears, paymentRecap, loanRows, sheet, auditRows]) => {
          setCashBook(cash);
          setOutstanding(arrears);
          setRecap(paymentRecap);
          setLoanReport(loanRows);
          setBalanceSheet(sheet);
          setAuditTrail(auditRows);
        })
        .catch((err: unknown) => setError(errorText(err)));
    }
  }, [tab, month, canReport, loadInvoices, loadExpenses, loadLoans, loadClosing]);

  const runSetup = async () => {
    setBusy(true);
    try {
      await setupFinance();
      toast.success('Keuangan disiapkan');
      await refreshBase();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const saveThreshold = async () => {
    setBusy(true);
    try {
      await updateFinanceSettings({ principalApprovalThreshold: Number(threshold) });
      toast.success('Ambang persetujuan diperbarui');
      await refreshBase();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      let receiptMediaId: string | undefined;
      if (expenseReceipt) {
        const media = await uploadMedia(expenseReceipt);
        receiptMediaId = media.id;
      }
      await createFinanceExpense({
        fundComponentId: expenseForm.fundComponentId,
        title: expenseForm.title,
        ...(expenseForm.description ? { description: expenseForm.description } : {}),
        category: expenseForm.category,
        amount: Number(expenseForm.amount),
        expenseDate: expenseForm.expenseDate,
        ...(receiptMediaId ? { receiptMediaId } : {}),
      });
      toast.success('Draft pengeluaran dibuat');
      setExpenseOpen(false);
      setExpenseReceipt(null);
      setExpenseReceiptKey((value) => value + 1);
      setExpenseForm({ ...expenseForm, title: '', description: '', amount: '' });
      await loadExpenses();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const expenseAction = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      await loadExpenses();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitPayExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!expensePay) return;
    setBusy(true);
    try {
      await payFinanceExpense(expensePay.id, expensePayAccount);
      toast.success('Pengeluaran dibayar');
      setExpensePay(null);
      await Promise.all([loadExpenses(), refreshBase()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitVoidExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!expenseVoid) return;
    setBusy(true);
    try {
      await voidFinanceExpense(expenseVoid.id, reason);
      toast.success('Pengeluaran dibatalkan (jurnal balik)');
      setExpenseVoid(null);
      setReason('');
      await Promise.all([loadExpenses(), refreshBase()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitRejectExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!expenseReject) return;
    setBusy(true);
    try {
      await rejectFinanceExpense(expenseReject.id, reason);
      toast.success('Pengeluaran ditolak');
      setExpenseReject(null);
      setReason('');
      await loadExpenses();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resetLoanForm = () => {
    setLoanForm({
      fromFundId: '',
      toFundId: '',
      principalAmount: '',
      startDate: today(),
      dueDate: addDays(30),
      purpose: '',
    });
  };

  const openLoanDialog = () => {
    resetLoanForm();
    setError('');
    setLoanOpen(true);
  };

  const submitLoan = async (event: React.FormEvent) => {
    event.preventDefault();
    const principal = Number(loanForm.principalAmount);
    if (loanForm.fromFundId === loanForm.toFundId) {
      setError('Dana pemberi dan penerima harus berbeda.');
      return;
    }
    if (!Number.isInteger(principal) || principal <= 0) {
      setError('Pokok pinjaman harus berupa rupiah bulat positif.');
      return;
    }
    if (loanForm.dueDate <= loanForm.startDate) {
      setError('Jatuh tempo harus setelah tanggal mulai.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await createFinanceLoan({
        fromFundId: loanForm.fromFundId,
        toFundId: loanForm.toFundId,
        principalAmount: principal,
        startDate: loanForm.startDate,
        dueDate: loanForm.dueDate,
        ...(loanForm.purpose.trim() ? { purpose: loanForm.purpose.trim() } : {}),
      });
      toast.success('Pinjaman diajukan');
      setLoanOpen(false);
      resetLoanForm();
      await loadLoans();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const approveLoan = async (loan: FinanceLoan) => {
    setBusy(true);
    setError('');
    try {
      await approveFinanceLoan(loan.id);
      toast.success('Pinjaman disetujui dan dicairkan');
      await Promise.all([loadLoans(), refreshBase()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const openLoanPay = (loan: FinanceLoan) => {
    setLoanPay(loan);
    setLoanAmount(String(Number(loan.outstanding_amount)));
    setError('');
  };

  const submitLoanPay = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!loanPay) return;
    const amount = Number(loanAmount);
    const outstanding = Number(loanPay.outstanding_amount);
    if (!Number.isInteger(amount) || amount <= 0 || amount > outstanding) {
      setError(`Nominal angsuran harus rupiah bulat 1 sampai ${rupiah(outstanding)}.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await repayFinanceLoan(loanPay.id, amount);
      toast.success(result.status === 'paid' ? 'Pinjaman lunas' : 'Angsuran pinjaman dicatat');
      setLoanPay(null);
      await Promise.all([loadLoans(), refreshBase()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const openPeriodClose = (period: FinancePeriod) => {
    setPeriodClose(period);
    setPeriodReason('');
    setError('');
  };

  const openPeriodReopen = (period: FinancePeriod) => {
    setPeriodReopen(period);
    setPeriodReason('');
    setError('');
  };

  const submitPeriodClose = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!periodClose) return;
    setBusy(true);
    setError('');
    try {
      await closeFinancePeriod(periodClose.id, periodReason.trim());
      toast.success('Periode ditutup');
      setPeriodClose(null);
      setPeriodReason('');
      await loadClosing();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitPeriodReopen = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!periodReopen) return;
    setBusy(true);
    setError('');
    try {
      await reopenFinancePeriod(periodReopen.id, periodReason.trim());
      toast.success('Periode dibuka kembali');
      setPeriodReopen(null);
      setPeriodReason('');
      await loadClosing();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const openCashDialog = () => {
    setCashForm({
      cashAccountId: cashBalances[0]?.id ?? '',
      fundComponentId: '',
      actualBalance: '',
      reason: '',
    });
    setError('');
    setCashOpen(true);
  };

  const submitCashAdjust = async (event: React.FormEvent) => {
    event.preventDefault();
    const actualBalance = Number(cashForm.actualBalance);
    if (!Number.isInteger(actualBalance) || actualBalance < 0) {
      setError('Saldo fisik harus berupa rupiah bulat tidak negatif.');
      return;
    }
    if (!cashForm.cashAccountId || !cashForm.fundComponentId || !cashForm.reason.trim()) {
      setError('Akun kas, komponen dana, dan alasan wajib diisi.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await adjustFinanceCash({
        cashAccountId: cashForm.cashAccountId,
        fundComponentId: cashForm.fundComponentId,
        actualBalance,
        reason: cashForm.reason.trim(),
      });
      toast.success(
        `Penyesuaian kas dicatat (${result.difference > 0 ? 'lebih' : 'kurang'} ${rupiah(
          Math.abs(result.difference),
        )})`,
      );
      setCashOpen(false);
      await Promise.all([loadClosing(), refreshBase()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const openOpeningDialog = () => {
    setOpeningDate(today());
    setOpeningCash(
      Object.fromEntries(cashBalances.map((row) => [row.id, '0'])),
    );
    setOpeningFunds(
      Object.fromEntries(
        funds.filter((fund) => fund.is_active).map((fund) => [fund.id, '0']),
      ),
    );
    setError('');
    setOpeningOpen(true);
  };

  const submitOpening = async (event: React.FormEvent) => {
    event.preventDefault();
    const cashValues = cashBalances.map((row) => ({
      accountId: row.id,
      balance: Number(openingCash[row.id] || '0'),
    }));
    const fundValues = funds
      .filter((fund) => fund.is_active)
      .map((fund) => ({
        fundComponentId: fund.id,
        balance: Number(openingFunds[fund.id] || '0'),
      }));
    if (
      cashValues.some((row) => !Number.isInteger(row.balance) || row.balance < 0) ||
      fundValues.some((row) => !Number.isInteger(row.balance) || row.balance < 0)
    ) {
      setError('Saldo awal harus berupa rupiah bulat tidak negatif.');
      return;
    }
    const debit = cashValues.reduce((sum, row) => sum + row.balance, 0);
    const credit = fundValues.reduce((sum, row) => sum + row.balance, 0);
    if (debit <= 0 || debit !== credit) {
      setError('Total debit dan kredit saldo awal harus sama dan lebih dari nol.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await postFinanceOpening({
        cutoverDate: openingDate,
        cashBalances: cashValues,
        fundBalances: fundValues,
      });
      toast.success(
        `Saldo awal cutover diposting (${rupiah(result.debitTotal)})`,
      );
      setOpeningOpen(false);
      await Promise.all([loadClosing(), refreshBase()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitSchedule = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await createInvoiceSchedule({
        fundComponentId: scheduleForm.fundComponentId,
        academicYearId: scheduleForm.academicYearId,
        ...(scheduleForm.termId ? { termId: scheduleForm.termId } : {}),
        ...(scheduleForm.classId ? { classId: scheduleForm.classId } : {}),
        ...(scheduleForm.gradeLevel ? { gradeLevel: Number(scheduleForm.gradeLevel) } : {}),
        amount: Number(scheduleForm.amount),
        dueDay: Number(scheduleForm.dueDay),
        recurrence: scheduleForm.recurrence,
      });
      toast.success('Skema tagihan dibuat');
      setScheduleOpen(false);
      setSchedules(await listInvoiceSchedules());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const submitGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await generateInvoices(generateForm);
      toast.success(`${result.created} tagihan dibuat untuk ${result.periodKey}`);
      setGenerateOpen(false);
      await loadInvoices();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const openPay = (invoice: InvoiceRow) => {
    setPayTarget(invoice);
    setPayForm({
      amount: String(Number(invoice.outstanding)),
      method: 'cash',
      cashAccountId:
        settings?.default_cash_account_id ?? accounts.find((row) => row.is_cash)?.id ?? '',
      note: '',
    });
  };

  const submitPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    try {
      const result = await recordFinancePayment({
        studentId: payTarget.student_id,
        paidAt: new Date().toISOString(),
        method: payForm.method,
        cashAccountId: payForm.cashAccountId,
        amount: Number(payForm.amount),
        allocations: [{ invoiceId: payTarget.id, amount: Number(payForm.amount) }],
        ...(payForm.note ? { note: payForm.note } : {}),
      });
      toast.success(`Pembayaran ${result.receiptNo} tercatat`);
      setPayTarget(null);
      await Promise.all([
        loadInvoices(),
        listFinancePayments({}).then(setPayments),
        studentId ? listFinanceInvoices({ studentId }).then(setStudentInvoices) : Promise.resolve(),
      ]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const selectStudent = async (id: string) => {
    setStudentId(id);
    if (!id) {
      setStudentInvoices([]);
      return;
    }
    try {
      setStudentInvoices(await listFinanceInvoices({ studentId: id }));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const openReceipt = async (paymentId: string) => {
    try {
      const blob = await downloadFinanceReceipt(paymentId);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const exportReport = async () => {
    const [from, to] = monthRange(month);
    try {
      await downloadFinanceReportXlsx(from, to);
      toast.success('Laporan keuangan diunduh');
    } catch (err) {
      setError(errorText(err));
    }
  };

  const reportTo = monthRange(month)[1];
  const openingDebit = cashBalances.reduce(
    (sum, row) => sum + (Number(openingCash[row.id] || '0') || 0),
    0,
  );
  const openingCredit = funds
    .filter((fund) => fund.is_active)
    .reduce((sum, fund) => sum + (Number(openingFunds[fund.id] || '0') || 0), 0);
  const openingBalanced = openingDebit > 0 && openingDebit === openingCredit;

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Keuangan"
        description="Tagihan, pembayaran, dan laporan dana sekolah (double-entry)."
      >
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => void refreshBase()}
          >
            <RefreshCw /> Muat ulang
          </Button>
          {canManage && funds.length === 0 && (
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              disabled={busy}
              onClick={() => void runSetup()}
            >
              Siapkan keuangan
            </Button>
          )}
        </div>
      </PageHeader>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-2 sm:inline-flex sm:flex-wrap sm:gap-1 sm:rounded-lg sm:border sm:border-border sm:bg-muted/60 sm:p-1">
        {(
          [
            ...(canReadFinance
              ? ([
                  ['summary', 'Ringkasan'],
                  ['invoices', 'Tagihan'],
                  ['payments', 'Pembayaran'],
                ] as [Tab, string][])
              : []),
            ...(canRecord || canApprove
              ? ([['expenses', 'Pengeluaran']] as [Tab, string][])
              : []),
            ...(canReadFinance
              ? ([
                  ['loans', 'Pinjaman'],
                  ['closing', 'Tutup Buku'],
                ] as [Tab, string][])
              : []),
            ...(canReport ? ([['reports', 'Laporan']] as [Tab, string][]) : []),
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={tab === id ? 'default' : 'ghost'}
            aria-pressed={tab === id}
            className={`w-full last:col-span-2 sm:w-auto sm:last:col-span-1 ${
              tab === id
                ? ''
                : 'border border-border bg-card sm:border-transparent sm:bg-transparent'
            }`}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>

      {tab === 'summary' && summary && (
        <div className="grid gap-4">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ['Kas & bank', rupiah(summary.cash)],
              [
                'Tunggakan',
                `${rupiah(summary.outstanding.total)} · ${summary.outstanding.count} tagihan`,
              ],
              [
                'Pembayaran bulan ini',
                `${rupiah(summary.paymentsMonth.total)} · ${summary.paymentsMonth.count} transaksi`,
              ],
              [
                'Ambang persetujuan',
                settings ? rupiah(settings.principal_approval_threshold) : '—',
              ],
            ].map(([label, value]) => (
              <Card key={label}>
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    {label}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-lg font-semibold">{value}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Saldo per komponen dana</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kode</TableHead>
                    <TableHead>Komponen</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.funds.map((fund) => (
                    <TableRow key={fund.code}>
                      <TableCell>{fund.code}</TableCell>
                      <TableCell>{fund.name}</TableCell>
                      <TableCell className="text-right">{rupiah(fund.balance)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {canManage && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Ambang persetujuan principal</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-2 sm:flex sm:flex-wrap sm:items-end">
                <Input
                  className="w-full sm:max-w-[200px]"
                  type="number"
                  min={0}
                  step={100000}
                  value={threshold}
                  onChange={(event) => setThreshold(event.target.value)}
                />
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  disabled={busy}
                  onClick={() => void saveThreshold()}
                >
                  Simpan
                </Button>
                <span className="text-xs text-muted-foreground">
                  Pengeluaran di atas angka ini butuh persetujuan principal.
                </span>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {tab === 'invoices' && (
        <Card>
          <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4" /> Tagihan siswa
            </CardTitle>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
              <Input
                className="w-full sm:max-w-[200px]"
                placeholder="Cari siswa/NISN"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Select
                value={status || 'all'}
                onValueChange={(value) => setStatus(value === 'all' ? '' : value)}
              >
                <SelectTrigger className="w-full sm:w-auto" aria-label="Status tagihan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua status</SelectItem>
                  <SelectItem value="open">Open</SelectItem>
                  <SelectItem value="partial">Partial</SelectItem>
                  <SelectItem value="overdue">Overdue</SelectItem>
                  <SelectItem value="paid">Paid</SelectItem>
                </SelectContent>
              </Select>
              {canManage && (
                <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full sm:w-auto"
                    onClick={() => setScheduleOpen(true)}
                  >
                    Skema
                  </Button>
                  <Button
                    type="button"
                    className="w-full sm:w-auto"
                    onClick={() => setGenerateOpen(true)}
                  >
                    <Plus /> Generate
                  </Button>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Siswa</TableHead>
                  <TableHead>Dana</TableHead>
                  <TableHead>Periode</TableHead>
                  <TableHead>Jatuh tempo</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Nominal</TableHead>
                  <TableHead className="text-right">Sisa</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoicesLoading && (
                  <TableLoadingRows columns={7} label="Memuat tagihan siswa…" />
                )}
                {!invoicesLoading &&
                  invoices.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="grid gap-0.5">
                        <span>{row.full_name}</span>
                        <span className="text-xs text-muted-foreground">
                          {row.class_name ?? '—'} · {row.nisn ?? 'tanpa NISN'}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>{row.fund_code}</TableCell>
                    <TableCell>{row.period_key}</TableCell>
                    <TableCell className="text-xs">{row.due_date}</TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={
                          row.status === 'paid'
                            ? 'success'
                            : row.status === 'overdue'
                              ? 'danger'
                              : 'warning'
                        }
                        icon={INVOICE_STATUS_ICON[row.status] ?? CircleDashed}
                      >
                        {row.status}
                      </StatusBadge>
                    </TableCell>
                    <TableCell className="text-right">{rupiah(row.amount)}</TableCell>
                    <TableCell className="text-right">{rupiah(row.outstanding)}</TableCell>
                  </TableRow>
                ))}
                {!invoicesLoading && invoices.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7}>
                      <EmptyState
                        icon={FileText}
                        title="Belum ada tagihan"
                        description="Buat skema atau generate tagihan untuk menampilkan daftar."
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === 'payments' && (
        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="size-4" /> Catat pembayaran
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid gap-1.5">
                <label
                  htmlFor="pay-student"
                  className="text-xs font-semibold text-muted-foreground"
                >
                  Siswa
                </label>
                <Select
                  value={studentId || 'none'}
                  onValueChange={(value) => void selectStudent(value === 'none' ? '' : value)}
                >
                  <SelectTrigger id="pay-student" aria-label="Siswa">
                    <SelectValue placeholder="Pilih siswa" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih siswa</SelectItem>
                    {students.map((student) => (
                      <SelectItem key={student.id} value={student.id}>
                        {student.full_name} · {student.class_name ?? 'tanpa kelas'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {studentId && (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Dana</TableHead>
                      <TableHead>Periode</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Sisa</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {studentInvoices
                      .filter((row) => Number(row.outstanding) > 0 && row.status !== 'void')
                      .map((row) => (
                        <TableRow key={row.id}>
                          <TableCell>{row.fund_code}</TableCell>
                          <TableCell>{row.period_key}</TableCell>
                          <TableCell>{row.status}</TableCell>
                          <TableCell className="text-right">{rupiah(row.outstanding)}</TableCell>
                          <TableCell className="text-right">
                            {canRecord && (
                              <Button type="button" size="sm" onClick={() => openPay(row)}>
                                Bayar
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    {studentInvoices.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5}>
                          <EmptyState
                            icon={FileText}
                            title="Tidak ada tagihan terbuka"
                            description="Siswa ini tidak punya tagihan yang perlu dibayar."
                          />
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Pembayaran terakhir</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kuitansi</TableHead>
                    <TableHead>Siswa</TableHead>
                    <TableHead>Metode</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Nominal</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell className="text-xs">{payment.receipt_no}</TableCell>
                      <TableCell>{payment.full_name}</TableCell>
                      <TableCell>{payment.method}</TableCell>
                      <TableCell>{payment.status}</TableCell>
                      <TableCell className="text-right">{rupiah(payment.amount)}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void openReceipt(payment.id)}
                        >
                          Kuitansi
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {payments.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6}>
                        <EmptyState
                          icon={Receipt}
                          title="Belum ada pembayaran"
                          description="Pembayaran yang dicatat akan tampil di sini."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'expenses' && (
        <Card>
          <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <CardTitle className="text-base">Pengeluaran</CardTitle>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
              <Select
                value={expenseStatus || 'all'}
                onValueChange={(value) => setExpenseStatus(value === 'all' ? '' : value)}
              >
                <SelectTrigger className="w-full sm:w-auto" aria-label="Status pengeluaran">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua status</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="submitted">Diajukan</SelectItem>
                  <SelectItem value="approved">Disetujui</SelectItem>
                  <SelectItem value="rejected">Ditolak</SelectItem>
                  <SelectItem value="paid">Dibayar</SelectItem>
                  <SelectItem value="void">Batal</SelectItem>
                </SelectContent>
              </Select>
              {canRecord && (
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  onClick={() => {
                    setExpenseReceipt(null);
                    setExpenseReceiptKey((value) => value + 1);
                    setExpenseOpen(true);
                  }}
                >
                  <Plus /> Pengeluaran baru
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Judul</TableHead>
                  <TableHead>Dana</TableHead>
                  <TableHead>Kategori</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Nominal</TableHead>
                  <TableHead>Bukti</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {expensesLoading && (
                  <TableLoadingRows columns={8} label="Memuat pengeluaran…" />
                )}
                {!expensesLoading &&
                  expenses.map((expense) => {
                  const above =
                    Number(expense.amount) > Number(settings?.principal_approval_threshold ?? 0);
                  return (
                    <TableRow key={expense.id}>
                      <TableCell className="text-xs">
                        {String(expense.expense_date).slice(0, 10)}
                      </TableCell>
                      <TableCell>
                        <div className="grid gap-0.5">
                          <span>{expense.title}</span>
                          <span className="text-xs text-muted-foreground">
                            {expense.requested_by_name}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>{expense.fund_code}</TableCell>
                      <TableCell>{expense.category}</TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={
                            expense.status === 'paid'
                              ? 'success'
                              : expense.status === 'rejected' || expense.status === 'void'
                                ? 'danger'
                                : expense.status === 'approved'
                                  ? 'success'
                                  : 'warning'
                          }
                          icon={EXPENSE_STATUS_ICON[expense.status] ?? CircleDashed}
                        >
                          {expense.status}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="text-right">{rupiah(expense.amount)}</TableCell>
                      <TableCell className="text-xs">
                        {expense.receipt_url ? (
                          <a
                            className="font-medium underline"
                            href={expense.receipt_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Lihat bukti
                          </a>
                        ) : (
                          <span className="text-muted-foreground">Tanpa bukti</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap justify-end gap-1">
                          {expense.status === 'draft' && canRecord && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                void expenseAction(
                                  () => submitFinanceExpense(expense.id),
                                  'Pengeluaran diajukan',
                                )
                              }
                            >
                              Ajukan
                            </Button>
                          )}
                          {expense.status === 'submitted' && canApprove && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() =>
                                  void expenseAction(
                                    () => approveFinanceExpense(expense.id),
                                    'Pengeluaran disetujui',
                                  )
                                }
                              >
                                Setujui
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => {
                                  setExpenseReject(expense);
                                  setReason('');
                                }}
                              >
                                Tolak
                              </Button>
                            </>
                          )}
                          {(expense.status === 'approved' ||
                            (expense.status === 'submitted' && !above)) &&
                            canRecord && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => {
                                  setExpensePay(expense);
                                  setExpensePayAccount(
                                    settings?.default_cash_account_id ??
                                      accounts.find((row) => row.is_cash)?.id ??
                                      '',
                                  );
                                }}
                              >
                                Bayar
                              </Button>
                            )}
                          {expense.status === 'paid' && canRecord && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => {
                                setExpenseVoid(expense);
                                setReason('');
                              }}
                            >
                              Batalkan
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!expensesLoading && expenses.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <EmptyState
                        icon={Receipt}
                        title="Belum ada pengeluaran"
                        description="Catat draft pengeluaran lalu ajukan untuk persetujuan."
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === 'loans' && (
        <Card>
          <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <HandCoins className="size-4" /> Pinjaman antar-dana
            </CardTitle>
            {canManage && (
              <Button type="button" className="w-full sm:w-auto" onClick={openLoanDialog}>
                <Plus /> Ajukan pinjaman
              </Button>
            )}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dana</TableHead>
                  <TableHead>Mulai</TableHead>
                  <TableHead>Jatuh tempo</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Tujuan</TableHead>
                  <TableHead className="text-right">Pokok</TableHead>
                  <TableHead className="text-right">Sisa</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loansLoading && <TableLoadingRows columns={8} label="Memuat pinjaman…" />}
                {!loansLoading &&
                  loans.map((loan) => (
                    <TableRow key={loan.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5 font-medium">
                          <span>{loan.from_fund_code}</span>
                          <ArrowRight
                            className="size-3.5 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span>{loan.to_fund_code}</span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {loan.from_fund_name} ke {loan.to_fund_name}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {String(loan.start_date).slice(0, 10)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {String(loan.due_date).slice(0, 10)}
                      </TableCell>
                      <TableCell>
                        <div className="grid gap-1">
                          <StatusBadge
                            tone={LOAN_STATUS_TONE[loan.status] ?? 'neutral'}
                            icon={LOAN_STATUS_ICON[loan.status] ?? CircleDashed}
                          >
                            {loan.status}
                          </StatusBadge>
                          {loan.approved_by_name && (
                            <span className="text-xs text-muted-foreground">
                              oleh {loan.approved_by_name}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {loan.purpose ? (
                          <span className="block max-w-[220px] truncate" title={loan.purpose}>
                            {loan.purpose}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">{rupiah(loan.principal_amount)}</TableCell>
                      <TableCell className="text-right">
                        {rupiah(loan.outstanding_amount)}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {loan.status === 'proposed' && canApprove && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void approveLoan(loan)}
                            >
                              Setujui &amp; cairkan
                            </Button>
                          )}
                          {loan.status === 'active' && canManage && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => openLoanPay(loan)}
                            >
                              Bayar angsuran
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                {!loansLoading && loans.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <EmptyState
                        icon={HandCoins}
                        title="Belum ada pinjaman"
                        description={
                          canManage
                            ? 'Ajukan pinjaman antar-dana lalu minta persetujuan principal.'
                            : 'Pinjaman yang diajukan akan tampil di sini.'
                        }
                      />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === 'closing' && (
        <div className="grid gap-4">
          <Card>
            <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <BadgeCheck className="size-4" /> Saldo awal cutover
              </CardTitle>
              {opening?.posted ? (
                <StatusBadge tone="success" icon={BadgeCheck}>
                  Sudah diposting
                </StatusBadge>
              ) : (
                canManage &&
                cashBalances.length > 0 &&
                funds.length > 0 && (
                  <Button
                    type="button"
                    className="w-full sm:w-auto"
                    onClick={openOpeningDialog}
                  >
                    <Plus /> Posting saldo awal
                  </Button>
                )
              )}
            </CardHeader>
            <CardContent>
              {opening?.posted ? (
                <p className="text-sm text-muted-foreground">
                  Jurnal {opening.entry_no ?? '-'} tanggal{' '}
                  {String(opening.entry_date ?? '-').slice(0, 10)} sudah diposting. Koreksi
                  gunakan penyesuaian kas.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Belum ada saldo awal cutover. Posting satu jurnal opening untuk saldo kas
                  dan komponen dana.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <CircleDollarSign className="size-4" /> Saldo kas dan bank
              </CardTitle>
              {canManage && (
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  onClick={openCashDialog}
                >
                  <Plus /> Penyesuaian kas
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kode</TableHead>
                    <TableHead>Akun</TableHead>
                    <TableHead className="text-right">Saldo sistem</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {periodsLoading && (
                    <TableLoadingRows columns={3} label="Memuat saldo kas…" />
                  )}
                  {!periodsLoading &&
                    cashBalances.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="font-medium">{row.code}</TableCell>
                        <TableCell>{row.name}</TableCell>
                        <TableCell className="text-right">{rupiah(row.balance)}</TableCell>
                      </TableRow>
                    ))}
                  {!periodsLoading && cashBalances.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={3}>
                        <EmptyState
                          icon={CircleDollarSign}
                          title="Belum ada akun kas"
                          description="Siapkan keuangan untuk membuat akun kas standar."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Lock className="size-4" /> Periode fiskal
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Periode</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Keterangan</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {periodsLoading && (
                    <TableLoadingRows columns={4} label="Memuat periode fiskal…" />
                  )}
                  {!periodsLoading &&
                    periods.map((period) => (
                      <TableRow key={period.id}>
                        <TableCell className="text-xs">
                          {String(period.period_start).slice(0, 10)} s.d.{' '}
                          {String(period.period_end).slice(0, 10)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            tone={period.status === 'open' ? 'success' : 'neutral'}
                            icon={period.status === 'open' ? CircleCheck : Lock}
                          >
                            {period.status === 'open' ? 'open' : 'closed'}
                          </StatusBadge>
                        </TableCell>
                        <TableCell>
                          {period.status === 'closed' ? (
                            <div className="grid max-w-[320px] gap-0.5 text-xs">
                              <span>
                                Ditutup {period.closed_by_name ?? 'sistem'}
                                {period.closed_at
                                  ? ` · ${String(period.closed_at).slice(0, 10)}`
                                  : ''}
                              </span>
                              {period.close_reason && (
                                <span className="text-muted-foreground">
                                  {period.close_reason}
                                </span>
                              )}
                            </div>
                          ) : period.reopened_at ? (
                            <div className="grid max-w-[320px] gap-0.5 text-xs">
                              <span>
                                Dibuka kembali {period.reopened_by_name ?? 'sistem'}
                                {period.reopened_at
                                  ? ` · ${String(period.reopened_at).slice(0, 10)}`
                                  : ''}
                              </span>
                              {period.reopen_reason && (
                                <span className="text-muted-foreground">
                                  {period.reopen_reason}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Belum ditutup
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end">
                            {period.status === 'open' && canClosePeriod && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => openPeriodClose(period)}
                              >
                                <Lock /> Tutup buku
                              </Button>
                            )}
                            {period.status === 'closed' && canClosePeriod && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => openPeriodReopen(period)}
                              >
                                <LockOpen /> Buka kembali
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  {!periodsLoading && periods.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4}>
                        <EmptyState
                          icon={Lock}
                          title="Belum ada periode fiskal"
                          description="Siapkan keuangan untuk membuat periode bulan berjalan."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'reports' && canReport && (
        <div className="grid gap-4">
          <Card>
            <CardHeader className="flex flex-col items-stretch gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <CardTitle className="text-base">Buku kas</CardTitle>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <Input
                  className="w-full sm:w-[150px]"
                  type="month"
                  value={month}
                  onChange={(event) => setMonth(event.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => void exportReport()}
                >
                  <Download /> XLSX
                </Button>
              </div>
            </CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid gap-2 text-sm sm:grid-cols-2">
                {(cashBook?.accounts ?? []).map((account) => (
                  <div key={account.code} className="rounded-lg border border-border p-2">
                    <div className="text-xs text-muted-foreground">{account.name}</div>
                    <div className="font-semibold">{rupiah(account.balance)}</div>
                  </div>
                ))}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tanggal</TableHead>
                    <TableHead>Nomor</TableHead>
                    <TableHead>Keterangan</TableHead>
                    <TableHead>Akun</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="text-right">Kredit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(cashBook?.rows ?? []).map((row, index) => (
                    <TableRow key={`${row.entry_no}-${index}`}>
                      <TableCell className="text-xs">{row.entry_date}</TableCell>
                      <TableCell className="text-xs">{row.entry_no}</TableCell>
                      <TableCell className="text-xs">{row.description}</TableCell>
                      <TableCell className="text-xs">{row.account_name}</TableCell>
                      <TableCell className="text-right text-xs">{rupiah(row.debit)}</TableCell>
                      <TableCell className="text-right text-xs">{rupiah(row.credit)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Tunggakan {outstanding ? `· ${rupiah(outstanding.total)}` : ''}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Siswa</TableHead>
                    <TableHead>Dana</TableHead>
                    <TableHead>Periode</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Sisa</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(outstanding?.rows ?? []).slice(0, 50).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.full_name}</TableCell>
                      <TableCell>{row.fund_code}</TableCell>
                      <TableCell>{row.period_key}</TableCell>
                      <TableCell>{row.status}</TableCell>
                      <TableCell className="text-right">{rupiah(row.outstanding)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Rekap pembayaran</CardTitle>
            </CardHeader>
            <CardContent>
              {recap && (
                <p className="mb-2 text-sm">
                  {recap.count} transaksi · {rupiah(recap.total)}
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tanggal</TableHead>
                    <TableHead>Metode</TableHead>
                    <TableHead className="text-right">Jumlah</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(recap?.rows ?? []).map((row) => (
                    <TableRow key={`${row.day}-${row.method}`}>
                      <TableCell>{row.day}</TableCell>
                      <TableCell>{row.method}</TableCell>
                      <TableCell className="text-right">{row.count}</TableCell>
                      <TableCell className="text-right">{rupiah(row.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Pinjaman antar-dana</CardTitle>
            </CardHeader>
            <CardContent>
              {loanReport && (
                <p className="mb-2 text-sm">
                  Pokok {rupiah(loanReport.totalPrincipal)} · sisa{' '}
                  {rupiah(loanReport.totalOutstanding)}
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Dana pemberi</TableHead>
                    <TableHead>Dana penerima</TableHead>
                    <TableHead className="text-right">Pokok</TableHead>
                    <TableHead className="text-right">Sisa</TableHead>
                    <TableHead>Jatuh tempo</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(loanReport?.rows ?? []).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.from_fund_code}</TableCell>
                      <TableCell>{row.to_fund_code}</TableCell>
                      <TableCell className="text-right">{rupiah(row.principal_amount)}</TableCell>
                      <TableCell className="text-right">
                        {rupiah(row.outstanding_amount)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {String(row.due_date).slice(0, 10)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={LOAN_STATUS_TONE[row.status] ?? 'neutral'}
                          icon={LOAN_STATUS_ICON[row.status] ?? CircleDashed}
                        >
                          {row.status}
                        </StatusBadge>
                      </TableCell>
                    </TableRow>
                  ))}
                  {loanReport && loanReport.rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6}>
                        <EmptyState
                          icon={HandCoins}
                          title="Belum ada pinjaman"
                          description="Pinjaman antar-dana akan tampil di sini."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Neraca per {balanceSheet?.asOf ?? reportTo}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              {balanceSheet && !balanceSheet.balanced && (
                <Alert variant="destructive">
                  <AlertDescription>
                    Neraca tidak seimbang. Selisih {rupiah(balanceSheet.difference)}.
                  </AlertDescription>
                </Alert>
              )}
              {balanceSheet && (
                <>
                  <div className="grid gap-3 md:grid-cols-3">
                    {[
                      {
                        label: 'Aset',
                        total: balanceSheet.assets.total,
                        rows: balanceSheet.assets.accounts,
                      },
                      {
                        label: 'Liabilitas',
                        total: balanceSheet.liabilities.total,
                        rows: balanceSheet.liabilities.accounts,
                      },
                      {
                        label: 'Ekuitas',
                        total: balanceSheet.equity.total,
                        rows: balanceSheet.equity.funds,
                      },
                    ].map((section) => (
                      <div key={section.label} className="rounded-lg border border-border p-3">
                        <div className="mb-2 text-sm font-semibold">{section.label}</div>
                        <div className="grid gap-1">
                          {section.rows.map((row) => (
                            <div key={row.id} className="flex justify-between gap-2 text-xs">
                              <span className="text-muted-foreground">
                                {row.code} · {row.name}
                              </span>
                              <span>{rupiah(row.balance)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 flex justify-between border-t border-border pt-2 text-sm font-semibold">
                          <span>Total</span>
                          <span>{rupiah(section.total)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  {balanceSheet.balanced && (
                    <p className="text-xs text-muted-foreground">
                      Aset = liabilitas + ekuitas. Selisih {rupiah(balanceSheet.difference)}.
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Audit trail keuangan</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Waktu</TableHead>
                    <TableHead>Pelaku</TableHead>
                    <TableHead>Aksi</TableHead>
                    <TableHead>Entitas</TableHead>
                    <TableHead>Detail</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditTrail.map((row) => {
                    const detail = row.after
                      ? JSON.stringify(row.after)
                      : row.before
                        ? JSON.stringify(row.before)
                        : '-';
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="text-xs">
                          {new Date(row.created_at).toLocaleString('id-ID')}
                        </TableCell>
                        <TableCell className="text-xs">{row.actor_name ?? 'sistem'}</TableCell>
                        <TableCell className="text-xs font-medium">{row.action}</TableCell>
                        <TableCell className="text-xs">{row.entity_type}</TableCell>
                        <TableCell>
                          <span className="block max-w-[280px] truncate" title={detail}>
                            {detail}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {auditTrail.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5}>
                        <EmptyState
                          icon={Receipt}
                          title="Belum ada aktivitas keuangan"
                          description="Aktivitas keuangan yang tercatat akan tampil di sini."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
          <form onSubmit={submitSchedule} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Skema tagihan</DialogTitle>
              <DialogDescription>
                Tagihan bulanan (infaq) atau sekali per semester. Nominal dalam rupiah bulat.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                Komponen dana
                <Select
                  value={scheduleForm.fundComponentId || 'none'}
                  onValueChange={(value) =>
                    setScheduleForm({
                      ...scheduleForm,
                      fundComponentId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Komponen dana">
                    <SelectValue placeholder="Pilih komponen" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih komponen</SelectItem>
                    {funds.map((fund) => (
                      <SelectItem key={fund.id} value={fund.id}>
                        {fund.code} · {fund.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Tahun ajaran
                <Select
                  value={scheduleForm.academicYearId || 'none'}
                  onValueChange={(value) =>
                    setScheduleForm({
                      ...scheduleForm,
                      academicYearId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Tahun ajaran">
                    <SelectValue placeholder="Pilih tahun" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih tahun</SelectItem>
                    {years.map((year) => (
                      <SelectItem key={year.id} value={year.id}>
                        {year.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Semester (opsional)
                <Select
                  value={scheduleForm.termId || 'none'}
                  onValueChange={(value) =>
                    setScheduleForm({
                      ...scheduleForm,
                      termId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Semester (opsional)">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Tidak dipilih</SelectItem>
                    {terms.map((term) => (
                      <SelectItem key={term.id} value={term.id}>
                        {term.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Kelas (opsional)
                <Select
                  value={scheduleForm.classId || 'none'}
                  onValueChange={(value) =>
                    setScheduleForm({
                      ...scheduleForm,
                      classId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Kelas (opsional)">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Semua tingkat</SelectItem>
                    {classes.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Nominal
                <Input
                  type="number"
                  min={1}
                  value={scheduleForm.amount}
                  onChange={(event) =>
                    setScheduleForm({ ...scheduleForm, amount: event.target.value })
                  }
                  required
                />
              </label>
              <label className="grid gap-1 text-xs">
                Jatuh tempo (tanggal)
                <Input
                  type="number"
                  min={1}
                  max={28}
                  value={scheduleForm.dueDay}
                  onChange={(event) =>
                    setScheduleForm({ ...scheduleForm, dueDay: event.target.value })
                  }
                  required
                />
              </label>
              <label className="grid gap-1 text-xs">
                Pola
                <Select
                  value={scheduleForm.recurrence}
                  onValueChange={(value) =>
                    setScheduleForm({
                      ...scheduleForm,
                      recurrence: value as 'monthly' | 'once',
                    })
                  }
                >
                  <SelectTrigger aria-label="Pola">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">Bulanan</SelectItem>
                    <SelectItem value="once">Sekali per semester</SelectItem>
                  </SelectContent>
                </Select>
              </label>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setScheduleOpen(false)}>
                Tutup
              </Button>
              <Button
                type="submit"
                disabled={busy || !scheduleForm.fundComponentId || !scheduleForm.academicYearId}
              >
                Simpan skema
              </Button>
            </DialogFooter>
          </form>
          <div className="border-t border-border pt-2">
            <p className="mb-1 text-xs text-muted-foreground">Skema tersimpan</p>
            <ul className="grid gap-1 text-xs">
              {schedules.map((schedule) => (
                <li key={schedule.id}>
                  {schedule.fund_code} ·{' '}
                  {schedule.recurrence === 'monthly' ? 'bulanan' : 'semester'} ·{' '}
                  {schedule.grade_level
                    ? `kelas ${schedule.grade_level}`
                    : (schedule.class_name ?? 'semua')}{' '}
                  · {rupiah(schedule.amount)}
                </li>
              ))}
            </ul>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={generateOpen} onOpenChange={setGenerateOpen}>
        <DialogContent>
          <form onSubmit={submitGenerate} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Generate tagihan</DialogTitle>
              <DialogDescription>
                Periode bulanan <code>2027-01</code> atau semester <code>2026/2027-Ganjil</code>.
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Skema
              <Select
                value={generateForm.scheduleId || 'none'}
                onValueChange={(value) =>
                  setGenerateForm({
                    ...generateForm,
                    scheduleId: value === 'none' ? '' : value,
                  })
                }
              >
                <SelectTrigger aria-label="Skema">
                  <SelectValue placeholder="Pilih skema" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Pilih skema</SelectItem>
                  {schedules.map((schedule) => (
                    <SelectItem key={schedule.id} value={schedule.id}>
                      {schedule.fund_code} ·{' '}
                      {schedule.grade_level ?? schedule.class_name ?? 'semua'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1 text-xs">
              Periode
              <Input
                value={generateForm.periodKey}
                onChange={(event) =>
                  setGenerateForm({ ...generateForm, periodKey: event.target.value })
                }
                required
              />
            </label>
            <label className="grid gap-1 text-xs">
              Jatuh tempo
              <Input
                type="date"
                value={generateForm.dueDate}
                onChange={(event) =>
                  setGenerateForm({ ...generateForm, dueDate: event.target.value })
                }
                required
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGenerateOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !generateForm.scheduleId}>
                Generate
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(payTarget)} onOpenChange={(open) => !open && setPayTarget(null)}>
        <DialogContent>
          <form onSubmit={submitPayment} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Pembayaran {payTarget?.full_name}</DialogTitle>
              <DialogDescription>
                Sisa tagihan {payTarget ? rupiah(payTarget.outstanding) : '—'} ·{' '}
                {payTarget?.fund_code} {payTarget?.period_key}
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Nominal
              <Input
                type="number"
                min={1}
                max={payTarget ? Number(payTarget.outstanding) : undefined}
                value={payForm.amount}
                onChange={(event) => setPayForm({ ...payForm, amount: event.target.value })}
                required
              />
            </label>
            <label className="grid gap-1 text-xs">
              Metode
              <Select
                value={payForm.method}
                onValueChange={(value) =>
                  setPayForm({
                    ...payForm,
                    method: value as 'cash' | 'transfer' | 'other',
                  })
                }
              >
                <SelectTrigger aria-label="Metode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Tunai</SelectItem>
                  <SelectItem value="transfer">Transfer</SelectItem>
                  <SelectItem value="other">Lain</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1 text-xs">
              Akun kas/bank
              <Select
                value={payForm.cashAccountId || 'none'}
                onValueChange={(value) =>
                  setPayForm({
                    ...payForm,
                    cashAccountId: value === 'none' ? '' : value,
                  })
                }
              >
                <SelectTrigger aria-label="Akun kas/bank">
                  <SelectValue placeholder="Pilih akun" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Pilih akun</SelectItem>
                  {accounts
                    .filter((account) => account.is_cash)
                    .map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.code} · {account.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </label>
            <Input
              placeholder="Catatan (opsional)"
              value={payForm.note}
              onChange={(event) => setPayForm({ ...payForm, note: event.target.value })}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !payForm.cashAccountId}>
                Simpan pembayaran
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={expenseOpen} onOpenChange={setExpenseOpen}>
        <DialogContent>
          <form onSubmit={submitExpense} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Pengeluaran baru</DialogTitle>
              <DialogDescription>Draft dulu; ajukan lalu setujui/bayar.</DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Komponen dana
              <Select
                value={expenseForm.fundComponentId || 'none'}
                onValueChange={(value) =>
                  setExpenseForm({
                    ...expenseForm,
                    fundComponentId: value === 'none' ? '' : value,
                  })
                }
              >
                <SelectTrigger aria-label="Komponen dana">
                  <SelectValue placeholder="Pilih komponen" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Pilih komponen</SelectItem>
                  {funds.map((fund) => (
                    <SelectItem key={fund.id} value={fund.id}>
                      {fund.code} · {fund.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1 text-xs">
              Judul
              <Input
                value={expenseForm.title}
                onChange={(event) => setExpenseForm({ ...expenseForm, title: event.target.value })}
                required
              />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                Kategori
                <Select
                  value={expenseForm.category}
                  onValueChange={(value) =>
                    setExpenseForm({
                      ...expenseForm,
                      category: value as typeof expenseForm.category,
                    })
                  }
                >
                  <SelectTrigger aria-label="Kategori">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="operasional">Operasional</SelectItem>
                    <SelectItem value="kegiatan">Kegiatan</SelectItem>
                    <SelectItem value="konsumsi">Konsumsi</SelectItem>
                    <SelectItem value="lain">Lain</SelectItem>
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Tanggal
                <Input
                  type="date"
                  value={expenseForm.expenseDate}
                  onChange={(event) =>
                    setExpenseForm({ ...expenseForm, expenseDate: event.target.value })
                  }
                  required
                />
              </label>
              <label className="grid gap-1 text-xs">
                Nominal
                <Input
                  type="number"
                  min={1}
                  value={expenseForm.amount}
                  onChange={(event) =>
                    setExpenseForm({ ...expenseForm, amount: event.target.value })
                  }
                  required
                />
              </label>
            </div>
            <Input
              placeholder="Keterangan (opsional)"
              value={expenseForm.description}
              onChange={(event) =>
                setExpenseForm({ ...expenseForm, description: event.target.value })
              }
            />
            <label className="grid gap-1 text-xs">
              Bukti pengeluaran (opsional, PNG/JPEG/WebP maks 2 MB)
              <Input
                key={expenseReceiptKey}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  if (file && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
                    setError('Bukti harus berformat PNG, JPEG, atau WebP.');
                    event.target.value = '';
                    setExpenseReceipt(null);
                    return;
                  }
                  if (file && file.size > 2 * 1024 * 1024) {
                    setError('Ukuran bukti maksimal 2 MB.');
                    event.target.value = '';
                    setExpenseReceipt(null);
                    return;
                  }
                  setError('');
                  setExpenseReceipt(file);
                }}
              />
              {expenseReceipt && (
                <span className="text-muted-foreground">
                  {expenseReceipt.name} · {(expenseReceipt.size / 1024).toFixed(1)} KB
                </span>
              )}
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setExpenseOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !expenseForm.fundComponentId}>
                Simpan draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(expensePay)} onOpenChange={(open) => !open && setExpensePay(null)}>
        <DialogContent>
          <form onSubmit={submitPayExpense} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Bayar {expensePay?.title}</DialogTitle>
              <DialogDescription>
                {expensePay ? rupiah(expensePay.amount) : ''} dari {expensePay?.fund_code}
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Akun kas/bank
              <Select
                value={expensePayAccount || 'none'}
                onValueChange={(value) => setExpensePayAccount(value === 'none' ? '' : value)}
              >
                <SelectTrigger aria-label="Akun kas/bank">
                  <SelectValue placeholder="Pilih akun" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Pilih akun</SelectItem>
                  {accounts
                    .filter((account) => account.is_cash)
                    .map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.code} · {account.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setExpensePay(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !expensePayAccount}>
                Bayar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(expenseVoid)} onOpenChange={(open) => !open && setExpenseVoid(null)}>
        <DialogContent>
          <form onSubmit={submitVoidExpense} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Batalkan {expenseVoid?.title}?</DialogTitle>
              <DialogDescription>Jurnal balik akan dibuat; alasan wajib.</DialogDescription>
            </DialogHeader>
            <Input
              placeholder="Alasan pembatalan"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setExpenseVoid(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy}>
                Batalkan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(expenseReject)}
        onOpenChange={(open) => !open && setExpenseReject(null)}
      >
        <DialogContent>
          <form onSubmit={submitRejectExpense} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Tolak {expenseReject?.title}?</DialogTitle>
              <DialogDescription>Alasan penolakan dicatat.</DialogDescription>
            </DialogHeader>
            <Input
              placeholder="Alasan penolakan"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setExpenseReject(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy}>
                Tolak
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={loanOpen} onOpenChange={setLoanOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto">
          <form onSubmit={submitLoan} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Ajukan pinjaman</DialogTitle>
              <DialogDescription>
                Pilih dana pemberi dan penerima. Pencairan dilakukan setelah disetujui principal.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                Dana pemberi
                <Select
                  value={loanForm.fromFundId || 'none'}
                  onValueChange={(value) => {
                    const fromFundId = value === 'none' ? '' : value;
                    setLoanForm({
                      ...loanForm,
                      fromFundId,
                      toFundId: loanForm.toFundId === fromFundId ? '' : loanForm.toFundId,
                    });
                  }}
                >
                  <SelectTrigger aria-label="Dana pemberi">
                    <SelectValue placeholder="Pilih dana pemberi" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih dana pemberi</SelectItem>
                    {funds
                      .filter((fund) => fund.is_active)
                      .map((fund) => (
                        <SelectItem key={fund.id} value={fund.id}>
                          {fund.code} · {fund.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Dana penerima
                <Select
                  value={loanForm.toFundId || 'none'}
                  onValueChange={(value) =>
                    setLoanForm({
                      ...loanForm,
                      toFundId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Dana penerima">
                    <SelectValue placeholder="Pilih dana penerima" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih dana penerima</SelectItem>
                    {funds
                      .filter((fund) => fund.is_active && fund.id !== loanForm.fromFundId)
                      .map((fund) => (
                        <SelectItem key={fund.id} value={fund.id}>
                          {fund.code} · {fund.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Pokok pinjaman (Rp)
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={loanForm.principalAmount}
                  onChange={(event) =>
                    setLoanForm({
                      ...loanForm,
                      principalAmount: event.target.value,
                    })
                  }
                  required
                />
              </label>
              <label className="grid gap-1 text-xs">
                Tanggal mulai
                <Input
                  type="date"
                  value={loanForm.startDate}
                  onChange={(event) =>
                    setLoanForm({
                      ...loanForm,
                      startDate: event.target.value,
                    })
                  }
                  required
                />
              </label>
              <label className="grid gap-1 text-xs">
                Jatuh tempo
                <Input
                  type="date"
                  value={loanForm.dueDate}
                  onChange={(event) =>
                    setLoanForm({
                      ...loanForm,
                      dueDate: event.target.value,
                    })
                  }
                  required
                />
              </label>
            </div>
            <label className="grid gap-1 text-xs">
              Tujuan (opsional)
              <Textarea
                maxLength={500}
                value={loanForm.purpose}
                onChange={(event) => setLoanForm({ ...loanForm, purpose: event.target.value })}
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLoanOpen(false)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={
                  busy || !loanForm.fromFundId || !loanForm.toFundId || !loanForm.principalAmount
                }
              >
                Ajukan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(loanPay)} onOpenChange={(open) => !open && setLoanPay(null)}>
        <DialogContent>
          <form onSubmit={submitLoanPay} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Bayar angsuran pinjaman</DialogTitle>
              <DialogDescription>
                Sisa kewajiban {rupiah(loanPay?.outstanding_amount ?? 0)}.
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Nominal (Rp)
              <Input
                type="number"
                min={1}
                max={Number(loanPay?.outstanding_amount ?? 0)}
                step={1}
                value={loanAmount}
                onChange={(event) => setLoanAmount(event.target.value)}
                required
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLoanPay(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !loanAmount}>
                Bayar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(periodClose)}
        onOpenChange={(open) => !open && setPeriodClose(null)}
      >
        <DialogContent>
          <form onSubmit={submitPeriodClose} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Tutup buku periode?</DialogTitle>
              <DialogDescription>
                {periodClose
                  ? `${String(periodClose.period_start).slice(0, 10)} s.d. ${String(
                      periodClose.period_end,
                    ).slice(0, 10)}. Posting baru ke periode ini akan ditolak.`
                  : ''}
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Alasan penutupan
              <Input
                value={periodReason}
                maxLength={500}
                onChange={(event) => setPeriodReason(event.target.value)}
                required
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPeriodClose(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !periodReason.trim()}>
                Tutup buku
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(periodReopen)}
        onOpenChange={(open) => !open && setPeriodReopen(null)}
      >
        <DialogContent>
          <form onSubmit={submitPeriodReopen} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Buka kembali periode?</DialogTitle>
              <DialogDescription>
                Hanya untuk koreksi. Alasan buka kembali tercatat di audit.
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Alasan buka kembali
              <Input
                value={periodReason}
                maxLength={500}
                onChange={(event) => setPeriodReason(event.target.value)}
                required
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPeriodReopen(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !periodReason.trim()}>
                Buka kembali
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={cashOpen} onOpenChange={setCashOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto">
          <form onSubmit={submitCashAdjust} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Penyesuaian kas</DialogTitle>
              <DialogDescription>
                Masukkan saldo fisik hasil hitung. Selisih terhadap saldo sistem dicatat sebagai
                jurnal penyesuaian.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                Akun kas/bank
                <Select
                  value={cashForm.cashAccountId || 'none'}
                  onValueChange={(value) =>
                    setCashForm({
                      ...cashForm,
                      cashAccountId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Akun kas atau bank">
                    <SelectValue placeholder="Pilih akun kas" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih akun kas</SelectItem>
                    {cashBalances.map((row) => (
                      <SelectItem key={row.id} value={row.id}>
                        {row.code} · {row.name} ({rupiah(row.balance)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Komponen dana
                <Select
                  value={cashForm.fundComponentId || 'none'}
                  onValueChange={(value) =>
                    setCashForm({
                      ...cashForm,
                      fundComponentId: value === 'none' ? '' : value,
                    })
                  }
                >
                  <SelectTrigger aria-label="Komponen dana">
                    <SelectValue placeholder="Pilih komponen dana" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Pilih komponen dana</SelectItem>
                    {funds
                      .filter((fund) => fund.is_active)
                      .map((fund) => (
                        <SelectItem key={fund.id} value={fund.id}>
                          {fund.code} · {fund.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs">
                Saldo fisik (Rp)
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={cashForm.actualBalance}
                  onChange={(event) =>
                    setCashForm({ ...cashForm, actualBalance: event.target.value })
                  }
                  required
                />
              </label>
            </div>
            <label className="grid gap-1 text-xs">
              Alasan
              <Textarea
                maxLength={500}
                value={cashForm.reason}
                onChange={(event) =>
                  setCashForm({ ...cashForm, reason: event.target.value })
                }
                required
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCashOpen(false)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={
                  busy ||
                  !cashForm.cashAccountId ||
                  !cashForm.fundComponentId ||
                  cashForm.actualBalance === '' ||
                  !cashForm.reason.trim()
                }
              >
                Simpan penyesuaian
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={openingOpen} onOpenChange={setOpeningOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
          <form onSubmit={submitOpening} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Posting saldo awal cutover</DialogTitle>
              <DialogDescription>
                Masukkan saldo kas dan saldo dana per tanggal cutover. Total debit dan
                kredit wajib sama.
              </DialogDescription>
            </DialogHeader>
            <label className="grid gap-1 text-xs">
              Tanggal cutover
              <Input
                type="date"
                value={openingDate}
                onChange={(event) => setOpeningDate(event.target.value)}
                required
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid content-start gap-2">
                <div className="text-xs font-semibold">Saldo kas dan bank</div>
                {cashBalances.map((row) => (
                  <label key={row.id} className="grid gap-1 text-xs">
                    {row.code} · {row.name}
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      value={openingCash[row.id] ?? '0'}
                      onChange={(event) =>
                        setOpeningCash({
                          ...openingCash,
                          [row.id]: event.target.value,
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              <div className="grid content-start gap-2">
                <div className="text-xs font-semibold">Saldo komponen dana</div>
                {funds
                  .filter((fund) => fund.is_active)
                  .map((fund) => (
                    <label key={fund.id} className="grid gap-1 text-xs">
                      {fund.code} · {fund.name}
                      <Input
                        type="number"
                        min={0}
                        step={1}
                        value={openingFunds[fund.id] ?? '0'}
                        onChange={(event) =>
                          setOpeningFunds({
                            ...openingFunds,
                            [fund.id]: event.target.value,
                          })
                        }
                      />
                    </label>
                  ))}
              </div>
            </div>
            <div className="grid gap-1 rounded-lg border border-border p-3 text-sm">
              <div className="flex justify-between">
                <span>Total debit (kas)</span>
                <span>{rupiah(openingDebit)}</span>
              </div>
              <div className="flex justify-between">
                <span>Total kredit (dana)</span>
                <span>{rupiah(openingCredit)}</span>
              </div>
              <div
                className={`flex justify-between font-semibold ${
                  openingBalanced ? '' : 'text-destructive'
                }`}
              >
                <span>Selisih</span>
                <span>{rupiah(openingDebit - openingCredit)}</span>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpeningOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={busy || !openingBalanced}>
                Posting saldo awal
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
