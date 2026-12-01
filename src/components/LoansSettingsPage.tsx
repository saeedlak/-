import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  PauseCircle,
  PlayCircle,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Undo2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AppState,
  CurrencyUnit,
  Employee,
  EmploymentType,
  InsurableItemKey,
  InsurableItemsConfig,
  Loan,
  LoanStatus,
  OvertimeBaseMode,
  PayrollSettings,
  SpecialContractAllowances,
  TaxBracket,
} from '../types/payroll';
import {
  ALL_EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  OFFICIAL_TAMIN_INSURABLE_ITEMS,
  OVERTIME_BASE_MODE_LABELS,
  TAMIN_INSURABLE_ITEM_DEFINITIONS,
  areInsurableItemsEqual,
  arePayrollSettingsEqual,
  calculateLaborLawOvertimeHourlyRate,
  clonePayrollSettings,
  countSelectedInsurableItems,
  formatGroupedNumericInput,
  formatMoney,
  formatMoneyInput,
  formatPeriodLabel,
  getAvailablePayrollYears,
  getEffectiveOvertimeBaseMode,
  getEmploymentTypeLabel,
  getMonthFromPeriodKey,
  getPeriodDays,
  isEmployeeOvertimeEligible,
  normalizeInsurableItems,
  parseNumericInput,
  resolveEmployeeContractBaseSalary,
  resolveEmployeeOvertimeBase,
  resolveSettingsForYear,
  toEnglishDigits,
  toPersianDigits,
  validateLoanInput,
  type ValidationErrors,
} from '../utils/payroll';
import { exportAppStateToJson, parseAppStateFromJson } from '../utils/storage';
import { DEFAULT_PAYROLL_SETTINGS } from '../data/seedData';
import { CollapsibleCard } from './CollapsibleCard';

export type LoansSettingsTab = 'loans' | 'settings';

interface LoansSettingsPageProps {
  employees: Employee[];
  loans: Loan[];
  settings: PayrollSettings;
  yearlySettings?: Record<number, PayrollSettings>;
  selectedYear?: number;
  availableYears?: number[];
  appState: AppState;
  periodKey: string;
  canManageLoans: boolean;
  canManageSettings: boolean;
  canManageEmployees?: boolean;
  canManageBackup: boolean;
  requestedTab?: LoansSettingsTab | null;
  onAddLoan: (loan: Omit<Loan, 'id' | 'createdAt'>) => void;
  onUpdateLoan?: (loan: Loan) => void;
  onPayLoan?: (loanId: string, amount: number) => void;
  onUpdateLoanStatus: (loanId: string, status: LoanStatus) => void;
  onRecordLoanInstallment: (loanId: string) => void;
  onDeleteLoan: (loanId: string) => void;
  onUpdateSettings: (settings: PayrollSettings) => void;
  onSaveYearSettings?: (
    targetYear: number,
    nextSettings: PayrollSettings,
    options?: { activateYear?: boolean; navigateToFinalPayments?: boolean }
  ) => void;
  onUpdateEmployee?: (emp: Employee) => void;
  onNavigateToFinalPayments?: () => void;
  onImportState: (state: AppState) => void;
}

const LOAN_STATUS_META: Record<
  LoanStatus,
  { label: string; className: string }
> = {
  active: { label: 'در حال بازپرداخت', className: 'text-emerald-700' },
  paused: { label: 'متوقف', className: 'text-amber-700' },
  settled: { label: 'تسویه‌شده', className: 'text-slate-500' },
};

export const LoansSettingsPage: React.FC<LoansSettingsPageProps> = ({
  employees,
  loans,
  settings,
  yearlySettings,
  selectedYear,
  availableYears,
  appState,
  periodKey,
  canManageLoans,
  canManageSettings,
  canManageEmployees,
  canManageBackup,
  requestedTab,
  onAddLoan,
  onUpdateLoan,
  onPayLoan,
  onUpdateLoanStatus,
  onRecordLoanInstallment,
  onDeleteLoan,
  onUpdateSettings,
  onSaveYearSettings,
  onUpdateEmployee,
  onNavigateToFinalPayments,
  onImportState,
}) => {
  const [activeTab, setActiveTab] = useState<LoansSettingsTab>(requestedTab ?? 'loans');
  const [isLoanModalOpen, setIsLoanModalOpen] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [payingLoan, setPayingLoan] = useState<Loan | null>(null);
  const [payLoanAmountInput, setPayLoanAmountInput] = useState('');
  const [payLoanError, setPayLoanError] = useState<string | null>(null);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  const [loanForm, setLoanForm] = useState<{
    employeeId: string;
    title: string;
    totalAmount: number;
    monthlyInstallment: number;
    remainingBalance: number;
    startPeriod: string;
    status: LoanStatus;
  }>({
    employeeId: employees[0]?.id ?? '',
    title: '',
    totalAmount: 20_000_000,
    monthlyInstallment: 2_000_000,
    remainingBalance: 20_000_000,
    startPeriod: periodKey,
    status: 'active',
  });
  const [loanTotalText, setLoanTotalText] = useState('20,000,000');
  const [loanInstallmentText, setLoanInstallmentText] = useState('2,000,000');
  const [loanRemainingText, setLoanRemainingText] = useState('20,000,000');
  const [loanErrors, setLoanErrors] = useState<ValidationErrors>({});
  const currentPeriodYear =
    selectedYear ?? (Number(periodKey.split('-')[0]) || 1405);
  const [targetYear, setTargetYear] = useState<number>(currentPeriodYear);
  const [extraYears, setExtraYears] = useState<number[]>([]);
  const [showAddYearInput, setShowAddYearInput] = useState(false);
  const [customYearInput, setCustomYearInput] = useState('');
  const [customYearError, setCustomYearError] = useState<string | null>(null);
  const [activateYearOnSave, setActivateYearOnSave] = useState(true);

  const yearOptions = useMemo(
    () =>
      getAvailablePayrollYears(yearlySettings, currentPeriodYear, [
        ...(availableYears ?? []),
        ...extraYears,
        targetYear,
      ]),
    [yearlySettings, currentPeriodYear, availableYears, extraYears, targetYear]
  );

  const savedSettingsForTargetYear = useMemo(
    () => resolveSettingsForYear(settings, yearlySettings, targetYear),
    [settings, yearlySettings, targetYear]
  );

  const [draftSettings, setDraftSettings] = useState<PayrollSettings>(() =>
    clonePayrollSettings(savedSettingsForTargetYear)
  );

  useEffect(() => {
    setDraftSettings(clonePayrollSettings(savedSettingsForTargetYear));
  }, [savedSettingsForTargetYear]);

  const hasUnsavedChanges = useMemo(
    () => !arePayrollSettingsEqual(draftSettings, savedSettingsForTargetYear),
    [draftSettings, savedSettingsForTargetYear]
  );

  const isTargetYearCustomSaved = Boolean(yearlySettings?.[targetYear]);

  const [lastSavedBanner, setLastSavedBanner] = useState<{
    year: number;
    activated: boolean;
  } | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupSuccess, setBackupSuccess] = useState(false);
  const backupFileInputRef = React.useRef<HTMLInputElement>(null);
  const [overtimeSearch, setOvertimeSearch] = useState('');
  const [overtimeContractFilter, setOvertimeContractFilter] = useState<
    'all' | EmploymentType
  >('all');
  const [overtimeSavedEmpId, setOvertimeSavedEmpId] = useState<string | null>(
    null
  );
  const [customOtDrafts, setCustomOtDrafts] = useState<Record<string, string>>(
    {}
  );

  const periodDays = useMemo(
    () => getPeriodDays(getMonthFromPeriodKey(periodKey)),
    [periodKey]
  );

  const canEditEmployeeOvertime = Boolean(
    onUpdateEmployee && (canManageEmployees ?? canManageSettings)
  );

  const filteredOvertimeEmployees = useMemo(() => {
    const q = toEnglishDigits(overtimeSearch.trim().toLowerCase());
    return [...employees]
      .sort((a, b) => Number(b.isActive) - Number(a.isActive))
      .filter((emp) => {
        if (
          overtimeContractFilter !== 'all' &&
          emp.employmentType !== overtimeContractFilter
        ) {
          return false;
        }
        if (!q) return true;
        return (
          emp.fullName.toLowerCase().includes(q) ||
          toEnglishDigits(emp.personnelCode).toLowerCase().includes(q) ||
          emp.department.toLowerCase().includes(q)
        );
      });
  }, [employees, overtimeSearch, overtimeContractFilter]);

  const handleToggleEmployeeOvertime = (emp: Employee, eligible: boolean) => {
    if (!onUpdateEmployee || !canEditEmployeeOvertime) return;
    onUpdateEmployee({
      ...emp,
      overtimeEligible: eligible,
    });
    setOvertimeSavedEmpId(emp.id);
    window.setTimeout(() => setOvertimeSavedEmpId(null), 1800);
  };

  const handleChangeEmployeeOvertimeMode = (
    emp: Employee,
    mode: OvertimeBaseMode
  ) => {
    if (!onUpdateEmployee || !canEditEmployeeOvertime) return;
    const defaultCustom =
      mode === 'custom' && (!emp.customOvertimeBase || emp.customOvertimeBase <= 0)
        ? resolveEmployeeOvertimeBase(emp, periodDays)
        : emp.customOvertimeBase ?? 0;
    if (mode === 'custom') {
      setCustomOtDrafts((prev) => ({
        ...prev,
        [emp.id]: String(defaultCustom),
      }));
    }
    onUpdateEmployee({
      ...emp,
      overtimeCalculationBase: mode,
      customOvertimeBase: mode === 'custom' ? defaultCustom : 0,
    });
    setOvertimeSavedEmpId(emp.id);
    window.setTimeout(() => setOvertimeSavedEmpId(null), 1800);
  };

  const handleCommitEmployeeCustomOt = (emp: Employee, rawText: string) => {
    if (!onUpdateEmployee || !canEditEmployeeOvertime) return;
    const parsed = parseNumericInput(rawText);
    onUpdateEmployee({
      ...emp,
      overtimeCalculationBase: 'custom',
      customOvertimeBase: parsed,
    });
    setCustomOtDrafts((prev) => {
      const next = { ...prev };
      delete next[emp.id];
      return next;
    });
    setOvertimeSavedEmpId(emp.id);
    window.setTimeout(() => setOvertimeSavedEmpId(null), 1800);
  };

  const handleDownloadJsonBackup = () => {
    if (!canManageBackup) return;
    const json = exportAppStateToJson(appState);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lak-payroll-backup-${periodKey}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }, 2500);
  };

  const handleBackupFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canManageBackup) return;
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupError(null);
    setBackupSuccess(false);

    const reader = new FileReader();
    reader.onload = () => {
      const result = parseAppStateFromJson(String(reader.result));
      if (!result.state) {
        setBackupError(result.error ?? 'ساختار فایل پشتیبان معتبر نیست.');
        return;
      }
      onImportState(result.state);
      setBackupSuccess(true);
      window.setTimeout(() => setBackupSuccess(false), 2600);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const employeeMap = new Map(employees.map((e) => [e.id, e]));

  const totalRemainingLoans = loans
    .filter((l) => l.status !== 'settled')
    .reduce((sum, l) => sum + l.remainingBalance, 0);

  const activeMonthlyInstallments = loans
    .filter((l) => l.status === 'active' && l.remainingBalance > 0 && l.startPeriod <= periodKey)
    .reduce((sum, l) => sum + Math.min(l.monthlyInstallment, l.remainingBalance), 0);

  const openLoanModal = () => {
    if (!canManageLoans) return;
    setEditingLoan(null);
    setLoanForm({
      employeeId: employees[0]?.id ?? '',
      title: '',
      totalAmount: 20_000_000,
      monthlyInstallment: 2_000_000,
      remainingBalance: 20_000_000,
      startPeriod: periodKey,
      status: 'active',
    });
    setLoanTotalText(formatMoneyInput(20_000_000));
    setLoanInstallmentText(formatMoneyInput(2_000_000));
    setLoanRemainingText(formatMoneyInput(20_000_000));
    setLoanErrors({});
    setIsLoanModalOpen(true);
  };

  const openEditLoanModal = (loan: Loan) => {
    if (!canManageLoans) return;
    setEditingLoan(loan);
    setLoanForm({
      employeeId: loan.employeeId,
      title: loan.title,
      totalAmount: loan.totalAmount,
      monthlyInstallment: loan.monthlyInstallment,
      remainingBalance: loan.remainingBalance,
      startPeriod: loan.startPeriod,
      status: loan.status,
    });
    setLoanTotalText(formatMoneyInput(loan.totalAmount));
    setLoanInstallmentText(formatMoneyInput(loan.monthlyInstallment));
    setLoanRemainingText(formatMoneyInput(loan.remainingBalance));
    setLoanErrors({});
    setIsLoanModalOpen(true);
  };

  const openPayLoanModal = (loan: Loan) => {
    if (!canManageLoans || loan.status === 'settled' || loan.remainingBalance <= 0) return;
    setPayingLoan(loan);
    setPayLoanAmountInput(
      formatMoneyInput(Math.min(loan.monthlyInstallment, loan.remainingBalance))
    );
    setPayLoanError(null);
  };

  const handlePayLoanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageLoans || !payingLoan) return;
    const amount = parseNumericInput(payLoanAmountInput);
    if (amount <= 0) {
      setPayLoanError('مبلغ پرداخت وام باید بزرگتر از صفر باشد.');
      return;
    }
    if (onPayLoan) {
      onPayLoan(payingLoan.id, amount);
    } else if (onUpdateLoan) {
      const nextBalance = Math.max(0, payingLoan.remainingBalance - amount);
      onUpdateLoan({
        ...payingLoan,
        remainingBalance: nextBalance,
        status: nextBalance === 0 ? 'settled' : payingLoan.status,
      });
    } else {
      onRecordLoanInstallment(payingLoan.id);
    }
    setPayingLoan(null);
  };

  const handleLoanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageLoans) return;
    const errs = validateLoanInput({
      employeeId: loanForm.employeeId,
      title: loanForm.title,
      totalAmount: loanForm.totalAmount,
      monthlyInstallment: loanForm.monthlyInstallment,
      remainingBalance: loanForm.remainingBalance,
    });
    if (Object.keys(errs).length > 0) {
      setLoanErrors(errs);
      return;
    }

    const nextStatus: LoanStatus =
      loanForm.remainingBalance === 0
        ? 'settled'
        : editingLoan
          ? loanForm.status === 'settled'
            ? 'active'
            : loanForm.status
          : 'active';

    if (editingLoan && onUpdateLoan) {
      onUpdateLoan({
        ...editingLoan,
        employeeId: loanForm.employeeId,
        title: loanForm.title.trim(),
        totalAmount: loanForm.totalAmount,
        monthlyInstallment: loanForm.monthlyInstallment,
        remainingBalance: loanForm.remainingBalance,
        startPeriod: loanForm.startPeriod,
        status: nextStatus,
      });
    } else {
      onAddLoan({
        employeeId: loanForm.employeeId,
        title: loanForm.title.trim(),
        totalAmount: loanForm.totalAmount,
        monthlyInstallment: loanForm.monthlyInstallment,
        remainingBalance: loanForm.remainingBalance,
        startPeriod: loanForm.startPeriod,
        status: nextStatus,
      });
    }
    setIsLoanModalOpen(false);
    setEditingLoan(null);
  };

  const updateSettingField = <K extends keyof PayrollSettings>(
    field: K,
    value: PayrollSettings[K]
  ) => {
    if (!canManageSettings) return;
    setDraftSettings((prev) => ({
      ...prev,
      [field]: value,
    }));
    setLastSavedBanner(null);
  };

  const specialAllowances: SpecialContractAllowances =
    draftSettings.specialContractAllowances ??
    DEFAULT_PAYROLL_SETTINGS.specialContractAllowances!;

  const updateSpecialAllowanceField = <
    K extends keyof SpecialContractAllowances,
  >(
    field: K,
    value: SpecialContractAllowances[K]
  ) => {
    updateSettingField('specialContractAllowances', {
      ...specialAllowances,
      [field]: value,
    });
  };

  const insurableItems: InsurableItemsConfig = normalizeInsurableItems(
    draftSettings.insurableItems
  );
  const selectedInsurableCount = countSelectedInsurableItems(insurableItems);
  const isOfficialTaminDefault = areInsurableItemsEqual(
    insurableItems,
    OFFICIAL_TAMIN_INSURABLE_ITEMS
  );

  const toggleInsurableItem = (key: InsurableItemKey, checked: boolean) => {
    updateSettingField('insurableItems', {
      ...insurableItems,
      [key]: checked,
    });
  };

  const applyInsurablePreset = (preset: 'official' | 'all' | 'base-only') => {
    if (!canManageSettings) return;
    if (preset === 'official') {
      updateSettingField('insurableItems', { ...OFFICIAL_TAMIN_INSURABLE_ITEMS });
      return;
    }
    const next = { ...OFFICIAL_TAMIN_INSURABLE_ITEMS };
    for (const def of TAMIN_INSURABLE_ITEM_DEFINITIONS) {
      next[def.key] = preset === 'all' ? true : def.key === 'baseSalary';
    }
    updateSettingField('insurableItems', next);
  };

  const updateBracket = (id: string, patch: Partial<TaxBracket>) => {
    if (!canManageSettings) return;
    setDraftSettings((prev) => ({
      ...prev,
      taxBrackets: prev.taxBrackets.map((b) =>
        b.id === id ? { ...b, ...patch } : b
      ),
    }));
    setLastSavedBanner(null);
  };

  const addBracket = () => {
    if (!canManageSettings) return;
    setDraftSettings((prev) => {
      const sorted = [...prev.taxBrackets].sort(
        (a, b) => a.minMonthly - b.minMonthly
      );
      const last = sorted[sorted.length - 1];
      const nextMin =
        last?.maxMonthly ?? (last ? last.minMonthly + 10_000_000 : 0);
      const nextBracket: TaxBracket = {
        id: `tb-${Date.now()}`,
        minMonthly: nextMin,
        maxMonthly: null,
        ratePercent: 25,
      };
      const updated = prev.taxBrackets.map((b) =>
        b.id === last?.id && b.maxMonthly === null
          ? { ...b, maxMonthly: nextMin }
          : b
      );
      return {
        ...prev,
        taxBrackets: [...updated, nextBracket],
      };
    });
    setLastSavedBanner(null);
  };

  const removeBracket = (id: string) => {
    if (!canManageSettings || draftSettings.taxBrackets.length <= 1) return;
    setDraftSettings((prev) => ({
      ...prev,
      taxBrackets: prev.taxBrackets.filter((b) => b.id !== id),
    }));
    setLastSavedBanner(null);
  };

  const commitYearSettings = (opts?: {
    activateYear?: boolean;
    navigateToFinalPayments?: boolean;
  }) => {
    if (!canManageSettings) return;
    const shouldActivate =
      opts?.activateYear ??
      (targetYear === currentPeriodYear || activateYearOnSave);
    const cloned = clonePayrollSettings(draftSettings);
    if (onSaveYearSettings) {
      onSaveYearSettings(targetYear, cloned, {
        activateYear: shouldActivate,
        navigateToFinalPayments: opts?.navigateToFinalPayments,
      });
    } else {
      onUpdateSettings(cloned);
      if (opts?.navigateToFinalPayments && onNavigateToFinalPayments) {
        onNavigateToFinalPayments();
      }
    }
    setLastSavedBanner({ year: targetYear, activated: shouldActivate });
  };

  const handleDiscardChanges = () => {
    setDraftSettings(clonePayrollSettings(savedSettingsForTargetYear));
    setLastSavedBanner(null);
  };

  const handleCopyFromActiveYear = () => {
    if (!canManageSettings) return;
    setDraftSettings(clonePayrollSettings(settings));
    setLastSavedBanner(null);
  };

  const handleAddCustomYear = () => {
    const parsed = Number(toEnglishDigits(customYearInput.trim()));
    if (!Number.isInteger(parsed) || parsed < 1350 || parsed > 1500) {
      setCustomYearError('سال باید عددی بین ۱۳۵۰ تا ۱۵۰۰ باشد.');
      return;
    }
    setCustomYearError(null);
    setExtraYears((prev) => (prev.includes(parsed) ? prev : [...prev, parsed]));
    setTargetYear(parsed);
    setCustomYearInput('');
    setShowAddYearInput(false);
    setLastSavedBanner(null);
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation between Loans and Payroll Settings */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start"
          role="tablist"
          aria-label="بخش‌های مدیریت کسورات و تنظیمات"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'loans'}
            onClick={() => setActiveTab('loans')}
            className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'loans'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            مدیریت وام کارمندان
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'settings'}
            onClick={() => setActiveTab('settings')}
            className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'settings'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            تنظیمات حقوق، بیمه و مالیات
          </button>
        </div>

        {activeTab === 'loans' ? (
          <button
            type="button"
            onClick={openLoanModal}
            disabled={!canManageLoans || employees.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>ثبت وام جدید</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {hasUnsavedChanges && (
              <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded">
                تغییرات ثبت‌نشده سال {toPersianDigits(targetYear)}
              </span>
            )}
            <button
              type="button"
              disabled={!canManageSettings}
              onClick={() => commitYearSettings()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ثبت تغییرات سال {toPersianDigits(targetYear)}</span>
            </button>
            <button
              type="button"
              disabled={!canManageSettings}
              onClick={() => {
                if (!canManageSettings) return;
                const resetDefaults = clonePayrollSettings(DEFAULT_PAYROLL_SETTINGS);
                setDraftSettings(resetDefaults);
                if (onSaveYearSettings) {
                  onSaveYearSettings(targetYear, resetDefaults, {
                    activateYear: targetYear === currentPeriodYear,
                  });
                } else {
                  onUpdateSettings(resetDefaults);
                }
                setLastSavedBanner({
                  year: targetYear,
                  activated: targetYear === currentPeriodYear,
                });
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>بازگردانی به نرخ‌های پیش‌فرض</span>
            </button>
          </div>
        )}
      </div>

      {activeTab === 'loans' ? (
        <div className="space-y-5">
          {/* Loan KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
              <p className="text-xs text-slate-500 font-medium">تعداد وام‌های فعال</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
                {toPersianDigits(loans.filter((l) => l.status === 'active').length)}{' '}
                <span className="text-xs font-normal text-slate-500">
                  از {toPersianDigits(loans.length)} پرونده
                </span>
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
              <p className="text-xs text-slate-500 font-medium">
                جمع اقساط کسرشونده در {formatPeriodLabel(periodKey)}
              </p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
                {formatMoney(activeMonthlyInstallments)}{' '}
                <span className="text-xs font-normal text-slate-500">
                  {settings.currency}
                </span>
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
              <p className="text-xs text-slate-500 font-medium">مانده کل مطالبات وام</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
                {formatMoney(totalRemainingLoans)}{' '}
                <span className="text-xs font-normal text-slate-500">
                  {settings.currency}
                </span>
              </p>
            </div>
          </div>

          {/* Loans Table */}
          <CollapsibleCard
            title="فهرست وام‌ها و اقساط کارمندان"
            subtitle="قابل جمع‌شدن و تغییر اندازه کادر"
            badge={`${toPersianDigits(loans.length)} پرونده`}
            resizable
            bodyClassName="p-0"
          >
            {loans.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="text-sm font-medium text-slate-700">
                  هیچ وامی برای کارمندان ثبت نشده است.
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  با ثبت وام، مبلغ قسط ماهانه به صورت خودکار از فیش حقوقی کارمند کسر می‌شود.
                </p>
                {canManageLoans && (
                  <button
                    type="button"
                    onClick={openLoanModal}
                    className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>ثبت اولین وام</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 px-3 whitespace-nowrap">کارمند</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">عنوان وام</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">مبلغ کل ({settings.currency})</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">قسط ماهانه</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">مانده بدهی</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">شروع بازپرداخت</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">وضعیت</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-left">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {loans.map((loan) => {
                      const emp = employeeMap.get(loan.employeeId);
                      const paidPercent =
                        loan.totalAmount > 0
                          ? Math.round(
                              ((loan.totalAmount - loan.remainingBalance) /
                                loan.totalAmount) *
                                100
                            )
                          : 100;
                      const statusMeta = LOAN_STATUS_META[loan.status];

                      return (
                        <tr key={loan.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-medium text-slate-900">
                              {emp?.fullName ?? 'کارمند حذف‌شده'}
                            </div>
                            {emp && (
                              <div className="text-[11px] text-slate-400 font-mono-num tabular-nums">
                                کد {toPersianDigits(emp.personnelCode)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 text-slate-800 whitespace-nowrap">
                            {loan.title}
                          </td>
                          <td className="py-2.5 px-2.5 font-mono-num tabular-nums text-slate-700 whitespace-nowrap">
                            {formatMoney(loan.totalAmount)}
                          </td>
                          <td className="py-2.5 px-2.5 font-mono-num tabular-nums font-medium text-slate-900 whitespace-nowrap">
                            {formatMoney(loan.monthlyInstallment)}
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <div className="font-mono-num tabular-nums font-semibold text-slate-900">
                              {formatMoney(loan.remainingBalance)}
                            </div>
                            <div className="w-24 h-1.5 bg-slate-100 rounded-full mt-1 overflow-hidden">
                              <div
                                className="h-full bg-teal-600"
                                style={{ width: `${Math.min(100, Math.max(0, paidPercent))}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-2.5 text-[11px] text-slate-600 whitespace-nowrap">
                            {formatPeriodLabel(loan.startPeriod)}
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-medium ${statusMeta.className}`}
                            >
                              {loan.status === 'active' && (
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              {loan.status === 'paused' && (
                                <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              {loan.status === 'settled' && (
                                <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{statusMeta.label}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-left">
                            <div className="inline-flex items-center gap-1">
                              {loan.status !== 'settled' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={!canManageLoans}
                                    onClick={() => openPayLoanModal(loan)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                                  >
                                    <Banknote className="w-3 h-3" aria-hidden="true" />
                                    <span>پرداخت وام</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canManageLoans}
                                    onClick={() => onRecordLoanInstallment(loan.id)}
                                    className="px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                                  >
                                    ۱ قسط
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canManageLoans}
                                    onClick={() =>
                                      onUpdateLoanStatus(
                                        loan.id,
                                        loan.status === 'active' ? 'paused' : 'active'
                                      )
                                    }
                                    aria-label={
                                      loan.status === 'active'
                                        ? `توقف قسط ${loan.title}`
                                        : `ازسرگیری قسط ${loan.title}`
                                    }
                                    className="p-1 text-slate-500 hover:text-amber-700 hover:bg-amber-50 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                                  >
                                    {loan.status === 'active' ? (
                                      <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                    ) : (
                                      <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                    )}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={!canManageLoans}
                                onClick={() => openEditLoanModal(loan)}
                                aria-label={`ویرایش وام ${loan.title}`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-teal-800 bg-slate-100 hover:bg-teal-50 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                <span>ویرایش</span>
                              </button>
                              <button
                                type="button"
                                disabled={!canManageLoans}
                                onClick={() => onDeleteLoan(loan.id)}
                                aria-label={`حذف وام ${loan.title}`}
                                className="p-1 text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CollapsibleCard>
        </div>
      ) : (
        /* Settings Tab */
        <div className="space-y-6">
          {/* Year Selection & Explicit Registration Bar */}
          <div className="bg-white border border-teal-200 rounded-lg p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Calendar className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-slate-900">
                    ثبت اعداد و نرخ‌های حقوق برای سال مالی جدید
                  </h3>
                  <span
                    className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                      isTargetYearCustomSaved
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {isTargetYearCustomSaved
                      ? `سال ${toPersianDigits(targetYear)} ثبت اختصاصی دارد`
                      : `سال ${toPersianDigits(targetYear)} در انتظار ثبت اختصاصی`}
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  سال مورد نظر را انتخاب کرده، ارقام جدید مزایا، ضرایب، بیمه و مالیات را وارد کنید و سپس روی{' '}
                  <strong>«ثبت تغییرات سال {toPersianDigits(targetYear)}»</strong> یا{' '}
                  <strong>«ثبت و اعمال در پرداخت نهایی»</strong> کلیک کنید تا برای همه کارمندان اعمال شود.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label htmlFor="settings-target-year" className="text-xs font-medium text-slate-700">
                  سال تنظیمات:
                </label>
                <select
                  id="settings-target-year"
                  value={targetYear}
                  onChange={(e) => {
                    setTargetYear(Number(e.target.value));
                    setLastSavedBanner(null);
                  }}
                  className="px-3 py-1.5 text-sm font-semibold border border-slate-300 rounded-md bg-white text-slate-900 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      سال {toPersianDigits(y)}
                      {y === currentPeriodYear ? ' (دوره فعلی)' : ''}
                      {yearlySettings?.[y] ? ' ✓' : ''}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!canManageSettings}
                  onClick={() => {
                    setShowAddYearInput((v) => !v);
                    setCustomYearError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>سال دلخواه</span>
                </button>

                {targetYear !== currentPeriodYear && (
                  <button
                    type="button"
                    disabled={!canManageSettings}
                    onClick={handleCopyFromActiveYear}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>کپی از سال {toPersianDigits(currentPeriodYear)}</span>
                  </button>
                )}
              </div>
            </div>

            {showAddYearInput && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                <label htmlFor="custom-year-input" className="text-xs text-slate-700">
                  شماره سال جدید (مثلاً ۱۴۰۸):
                </label>
                <input
                  id="custom-year-input"
                  type="text"
                  inputMode="numeric"
                  value={customYearInput}
                  onChange={(e) => setCustomYearInput(e.target.value)}
                  placeholder="۱۴۰۸"
                  className="w-28 px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono-num tabular-nums focus:outline-none focus:border-teal-600"
                />
                <button
                  type="button"
                  onClick={handleAddCustomYear}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
                >
                  افزودن سال
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddYearInput(false);
                    setCustomYearError(null);
                  }}
                  className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                >
                  انصراف
                </button>
                {customYearError && (
                  <span className="text-xs text-rose-700">{customYearError}</span>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-3 border-t border-slate-200">
              <div className="space-y-1.5">
                {targetYear !== currentPeriodYear && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activateYearOnSave}
                      onChange={(e) => setActivateYearOnSave(e.target.checked)}
                      className="w-4 h-4 accent-teal-700 rounded"
                    />
                    <span>
                      هنگام ثبت، دوره مالی فعال کل سامانه به سال{' '}
                      <strong>{toPersianDigits(targetYear)}</strong> تغییر یابد تا در پرداخت نهایی اعمال شود
                    </span>
                  </label>
                )}
                {hasUnsavedChanges ? (
                  <div className="text-xs font-medium text-amber-700">
                    تغییرات جدید برای سال {toPersianDigits(targetYear)} هنوز ثبت نشده است — برای اعمال در پرداخت نهایی، دکمه ثبت را بزنید.
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    تمامی مقادیر فعلی فرم سال {toPersianDigits(targetYear)} با مقادیر ذخیره‌شده هماهنگ است.
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hasUnsavedChanges && (
                  <button
                    type="button"
                    onClick={handleDiscardChanges}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>لغو تغییرات</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canManageSettings}
                  onClick={() => commitYearSettings()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>ثبت تغییرات سال {toPersianDigits(targetYear)}</span>
                </button>
                <button
                  type="button"
                  disabled={!canManageSettings}
                  onClick={() =>
                    commitYearSettings({
                      activateYear: true,
                      navigateToFinalPayments: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>ثبت و اعمال در پرداخت نهایی</span>
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {lastSavedBanner && (
              <div
                role="status"
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md text-xs"
              >
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>
                    نرخ‌ها و اعداد سال {toPersianDigits(lastSavedBanner.year)} با موفقیت ثبت شد
                    {lastSavedBanner.activated
                      ? ' و در صفحه ۷ (پرداخت نهایی هر کارمند) برای کل پرسنل فعال اعمال گردید.'
                      : ' (برای مشاهده محاسبات این سال، سال دوره مالی را در بالای صفحه انتخاب کنید).'}
                  </span>
                </div>
                {onNavigateToFinalPayments && (
                  <button
                    type="button"
                    onClick={onNavigateToFinalPayments}
                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-emerald-900 bg-white hover:bg-emerald-100 border border-emerald-300 rounded transition-colors self-start sm:self-auto whitespace-nowrap"
                  >
                    <span>مشاهده پرداخت نهایی هر کارمند</span>
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>

          <fieldset disabled={!canManageSettings} className="space-y-6 disabled:opacity-75">
            {/* General & Statutory Allowances */}
            <CollapsibleCard
              title={`پارامترهای عمومی و مزایای قانونی کار — سال ${toPersianDigits(targetYear)}`}
              subtitle="مقادیر زیر پایه محاسبه حقوق، مزایای مستمر و نرخ ساعتی کلیه کارمندان در دوره‌های مالی این سال است."
              defaultOpen
              resizable
              bodyClassName="space-y-5"
            >

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="set-company"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  نام سازمان / شرکت (جهت درج در فیش)
                </label>
                <input
                  id="set-company"
                  type="text"
                  value={draftSettings.companyName}
                  onChange={(e) => updateSettingField('companyName', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-currency"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  واحد پولی نمایش و محاسبه
                </label>
                <select
                  id="set-currency"
                  value={draftSettings.currency}
                  onChange={(e) =>
                    updateSettingField('currency', e.target.value as CurrencyUnit)
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                >
                  <option value="تومان">تومان</option>
                  <option value="ریال">ریال</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="set-hours"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  ساعات موظفی ماهانه (مخرج مزد ساعتی)
                </label>
                <input
                  id="set-hours"
                  type="number"
                  min={1}
                  value={draftSettings.standardMonthlyHours}
                  onChange={(e) =>
                    updateSettingField(
                      'standardMonthlyHours',
                      Math.max(1, Number(e.target.value) || 220)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-housing"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  حق مسکن ماهانه ({draftSettings.currency})
                </label>
                <input
                  id="set-housing"
                  type="number"
                  min={0}
                  step={50000}
                  value={draftSettings.housingAllowance}
                  onChange={(e) =>
                    updateSettingField(
                      'housingAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-food"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  بن خواربار / کارگری ماهانه ({draftSettings.currency})
                </label>
                <input
                  id="set-food"
                  type="number"
                  min={0}
                  step={50000}
                  value={draftSettings.foodAllowance}
                  onChange={(e) =>
                    updateSettingField(
                      'foodAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-marital"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  حق تاهل ماهانه ({draftSettings.currency})
                </label>
                <input
                  id="set-marital"
                  type="number"
                  min={0}
                  step={50000}
                  value={draftSettings.maritalAllowance}
                  onChange={(e) =>
                    updateSettingField(
                      'maritalAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-child"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  حق اولاد به ازای هر فرزند ({draftSettings.currency})
                </label>
                <input
                  id="set-child"
                  type="number"
                  min={0}
                  step={10000}
                  value={draftSettings.childAllowancePerChild}
                  onChange={(e) =>
                    updateSettingField(
                      'childAllowancePerChild',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>
            </div>
            </CollapsibleCard>

            {/* Dedicated Allowances for ماده ۲۸ and شرکتی سروش */}
            <CollapsibleCard
              title={`مزایای اختصاصی قراردادهای ماده ۲۸ و شرکتی سروش — سال ${toPersianDigits(targetYear)}`}
              subtitle="مبالغ زیر برای کارمندان با نوع قرارداد «ماده ۲۸»، «شرکتی سروش» و بر اساس تیک‌های مجوز مزایای هر فرد پرداخت می‌شود."
              defaultOpen
              resizable
              bodyClassName="space-y-5"
            >

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="set-special-housing"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  حق مسکن ماده ۲۸ و سروش ({draftSettings.currency})
                </label>
                <input
                  id="set-special-housing"
                  type="number"
                  min={0}
                  step={50000}
                  value={specialAllowances.housingAllowance}
                  onChange={(e) =>
                    updateSpecialAllowanceField(
                      'housingAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-special-food"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  بن خواربار ماده ۲۸ و سروش ({draftSettings.currency})
                </label>
                <input
                  id="set-special-food"
                  type="number"
                  min={0}
                  step={50000}
                  value={specialAllowances.foodAllowance}
                  onChange={(e) =>
                    updateSpecialAllowanceField(
                      'foodAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-special-marital"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  حق عائله‌مندی ماده ۲۸ و سروش ({draftSettings.currency})
                </label>
                <input
                  id="set-special-marital"
                  type="number"
                  min={0}
                  step={50000}
                  value={specialAllowances.maritalAllowance}
                  onChange={(e) =>
                    updateSpecialAllowanceField(
                      'maritalAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-special-child"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  حق فرزند ماده ۲۸ و سروش ({draftSettings.currency})
                </label>
                <input
                  id="set-special-child"
                  type="number"
                  min={0}
                  step={10000}
                  value={specialAllowances.childAllowance}
                  onChange={(e) =>
                    updateSpecialAllowanceField(
                      'childAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-special-other"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  سایر مزایای ثابت / فوق‌العاده ({draftSettings.currency})
                </label>
                <input
                  id="set-special-other"
                  type="number"
                  min={0}
                  step={50000}
                  value={specialAllowances.otherFixedAllowance}
                  onChange={(e) =>
                    updateSpecialAllowanceField(
                      'otherFixedAllowance',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={specialAllowances.alwaysIncludeMaritalAndChild}
                onChange={(e) =>
                  updateSpecialAllowanceField(
                    'alwaysIncludeMaritalAndChild',
                    e.target.checked
                  )
                }
                className="w-4 h-4 accent-teal-700 rounded"
              />
              <span>
                پرداخت اجباری حق عائله‌مندی به کارمندان مجرد ماده ۲۸ و سروش (در حالت پیش‌فرض و بدون تیک، حق همسر فقط به کارمندان «متاهل» و حق فرزند به تعداد فرزندان ثبت‌شده در مشخصات کارمند پرداخت می‌شود)
              </span>
            </label>
            </CollapsibleCard>

            {/* Multipliers, Day/Night Shift & Insurance Rates */}
            <CollapsibleCard
              title={`تنظیمات نوبت‌کاری روز و شب، ضرایب اضافه‌کاری و نرخ بیمه — سال ${toPersianDigits(targetYear)}`}
              subtitle="تنظیم ضریب شیفت روز، شب‌کاری، اضافه‌کاری و سقف بیمه تامین اجتماعی"
              defaultOpen
              resizable
              bodyClassName="space-y-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="set-ot-mult"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    ضریب اضافه‌کاری (پیش‌فرض ۱.۴)
                  </label>
                  <input
                    id="set-ot-mult"
                    type="number"
                    min={1}
                    step="any"
                    value={draftSettings.overtimeMultiplier}
                    onChange={(e) =>
                      updateSettingField(
                        'overtimeMultiplier',
                        Math.max(0, Number(e.target.value) || 0)
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="set-hol-mult"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    ضریب تعطیل‌کاری / جمعه‌کاری
                  </label>
                  <input
                    id="set-hol-mult"
                    type="number"
                    min={0}
                    step="any"
                    value={draftSettings.holidayMultiplier}
                    onChange={(e) =>
                      updateSettingField(
                        'holidayMultiplier',
                        Math.max(0, Number(e.target.value) || 0)
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="set-day-mult"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    ضریب نوبت‌کاری / شیفت روز (پیش‌فرض ۰.۱۵)
                  </label>
                  <input
                    id="set-day-mult"
                    type="number"
                    min={0}
                    step="any"
                    value={draftSettings.dayShiftMultiplier ?? 0.15}
                    onChange={(e) =>
                      updateSettingField(
                        'dayShiftMultiplier',
                        Math.max(0, Number(e.target.value) || 0)
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="set-night-mult"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    ضریب نوبت‌کاری / شیفت شب (۳۵٪ = ۰.۳۵)
                  </label>
                  <input
                    id="set-night-mult"
                    type="number"
                    min={0}
                    step="any"
                    value={draftSettings.nightShiftMultiplier}
                    onChange={(e) =>
                      updateSettingField(
                        'nightShiftMultiplier',
                        Math.max(0, Number(e.target.value) || 0)
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

              <div>
                <label
                  htmlFor="set-emp-ins"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  نرخ بیمه سهم کارگر (٪)
                </label>
                <input
                  id="set-emp-ins"
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  value={draftSettings.employeeInsuranceRate}
                  onChange={(e) =>
                    updateSettingField(
                      'employeeInsuranceRate',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-er-ins"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  نرخ بیمه سهم کارفرما (٪)
                </label>
                <input
                  id="set-er-ins"
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  value={draftSettings.employerInsuranceRate}
                  onChange={(e) =>
                    updateSettingField(
                      'employerInsuranceRate',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="set-ins-ceil"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  سقف حقوق مشمول بیمه ({draftSettings.currency} · ۰ = بدون سقف)
                </label>
                <input
                  id="set-ins-ceil"
                  type="number"
                  min={0}
                  step={1000000}
                  value={draftSettings.insuranceSalaryCeiling}
                  onChange={(e) =>
                    updateSettingField(
                      'insuranceSalaryCeiling',
                      Math.max(0, Number(e.target.value) || 0)
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>
            </div>
            </CollapsibleCard>

            {/* Labor Law Overtime Formula & Per-Employee Adjustment */}
            <CollapsibleCard
              title={`نحوه محاسبه اضافه‌کار بر اساس قانون کار و تنظیم به تفکیک هر کارمند — سال ${toPersianDigits(targetYear)}`}
              subtitle="فرمول رسمی قانون کار: (مبنای اضافه‌کار ماهانه ÷ ساعات موظفی ماهانه) × ضریب اضافه‌کار (۱.۴). برای هر کارمند می‌توانید شمول اضافه‌کار و مبنای محاسبه را مستقیماً اصلاح کنید."
              badge={`${toPersianDigits(employees.filter((e) => isEmployeeOvertimeEligible(e)).length)} نفر مشمول اضافه‌کار`}
              defaultOpen
              resizable
              bodyClassName="space-y-4"
            >
              <div className="p-4 bg-teal-50/60 border border-teal-200 rounded-lg space-y-3 text-xs">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-bold text-teal-950">
                      فرمول محاسبه نرخ یک ساعت اضافه‌کار مطابق قانون کار:
                    </div>
                    <div className="text-teal-900 font-medium leading-6">
                      نرخ ساعتی اضافه‌کار = (مبنای حقوق اضافه‌کار ماهانه ÷{' '}
                      <strong className="font-mono-num tabular-nums">
                        {toPersianDigits(draftSettings.standardMonthlyHours)}
                      </strong>{' '}
                      ساعت موظفی) × ضریب{' '}
                      <strong className="font-mono-num tabular-nums">
                        {toPersianDigits(draftSettings.overtimeMultiplier)}
                      </strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div>
                      <label
                        htmlFor="ot-card-hours"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        ساعات موظفی ماهانه
                      </label>
                      <input
                        id="ot-card-hours"
                        type="number"
                        min={1}
                        value={draftSettings.standardMonthlyHours}
                        onChange={(e) =>
                          updateSettingField(
                            'standardMonthlyHours',
                            Math.max(1, Number(e.target.value) || 220)
                          )
                        }
                        className="w-24 px-2.5 py-1.5 text-xs border border-teal-300 rounded bg-white font-mono-num tabular-nums focus:outline-none focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="ot-card-mult"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        ضریب اضافه‌کار (قانون کار)
                      </label>
                      <input
                        id="ot-card-mult"
                        type="number"
                        min={0}
                        step="any"
                        value={draftSettings.overtimeMultiplier}
                        onChange={(e) =>
                          updateSettingField(
                            'overtimeMultiplier',
                            Math.max(0, Number(e.target.value) || 0)
                          )
                        }
                        className="w-24 px-2.5 py-1.5 text-xs border border-teal-300 rounded bg-white font-mono-num tabular-nums focus:outline-none focus:border-teal-600"
                      />
                    </div>
                  </div>
                </div>
                <div className="pt-2 border-t border-teal-200/70 text-[11px] text-teal-900 font-mono-num tabular-nums">
                  مثال نمونه: با مبنای{' '}
                  {formatMoney(10_000_000)} {draftSettings.currency}، نرخ هر ساعت اضافه‌کار = (
                  {formatMoney(10_000_000)} ÷{' '}
                  {toPersianDigits(draftSettings.standardMonthlyHours)}) ×{' '}
                  {toPersianDigits(draftSettings.overtimeMultiplier)} ={' '}
                  <strong>
                    {formatMoney(
                      Math.round(
                        calculateLaborLawOvertimeHourlyRate(
                          10_000_000,
                          draftSettings.standardMonthlyHours,
                          draftSettings.overtimeMultiplier
                        )
                      )
                    )}{' '}
                    {draftSettings.currency}
                  </strong>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    type="text"
                    value={overtimeSearch}
                    onChange={(e) => setOvertimeSearch(e.target.value)}
                    placeholder="جستجوی کارمند (نام، شماره کارمندی، واحد)..."
                    aria-label="جستجوی کارمند در جدول تنظیمات اضافه‌کار"
                    className="w-full sm:w-64 px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-teal-600"
                  />
                  <select
                    value={overtimeContractFilter}
                    onChange={(e) =>
                      setOvertimeContractFilter(
                        e.target.value as 'all' | EmploymentType
                      )
                    }
                    aria-label="فیلتر نوع قرارداد برای تنظیم اضافه‌کار"
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-teal-600"
                  >
                    <option value="all">همه قراردادها</option>
                    {ALL_EMPLOYMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {EMPLOYMENT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                {overtimeSavedEmpId && (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>تنظیم اضافه‌کار کارمند ذخیره شد</span>
                  </span>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-md max-h-96 overflow-y-auto">
                <table className="w-full text-right border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">کارمند / قرارداد</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">شامل اضافه‌کار</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">نحوه محاسبه مبنا</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        مبنای محاسبه ({draftSettings.currency})
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        نرخ یک ساعت اضافه‌کار (قانون کار)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredOvertimeEmployees.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-6 px-4 text-center text-slate-500"
                        >
                          کارمندی مطابق جستجو یافت نشد.
                        </td>
                      </tr>
                    ) : (
                      filteredOvertimeEmployees.map((emp) => {
                        const eligible = isEmployeeOvertimeEligible(emp);
                        const otMode = getEffectiveOvertimeBaseMode(emp);
                        const resolvedBase = resolveEmployeeOvertimeBase(
                          emp,
                          periodDays
                        );
                        const hourlyOvertime = eligible
                          ? calculateLaborLawOvertimeHourlyRate(
                              resolvedBase,
                              draftSettings.standardMonthlyHours,
                              draftSettings.overtimeMultiplier
                            )
                          : 0;
                        const draftCustomVal =
                          customOtDrafts[emp.id] ??
                          String(
                            emp.customOvertimeBase && emp.customOvertimeBase > 0
                              ? emp.customOvertimeBase
                              : resolvedBase
                          );

                        return (
                          <tr
                            key={emp.id}
                            className={
                              eligible
                                ? 'bg-white hover:bg-slate-50/70'
                                : 'bg-slate-50/80 text-slate-500'
                            }
                          >
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-semibold text-slate-900">
                                {emp.fullName}
                                {!emp.isActive && (
                                  <span className="mr-1.5 px-1.5 py-0.5 text-[10px] bg-slate-200 text-slate-700 rounded">
                                    غیرفعال
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono-num tabular-nums mt-0.5">
                                {emp.personnelCode.trim()
                                  ? `کد ${toPersianDigits(emp.personnelCode)}`
                                  : 'بدون کد'}{' '}
                                ·{' '}
                                {getEmploymentTypeLabel(
                                  emp.employmentType,
                                  emp.customContractTitle
                                )}{' '}
                                · پایه:{' '}
                                {formatMoney(
                                  resolveEmployeeContractBaseSalary(emp)
                                )}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={!canEditEmployeeOvertime}
                                  checked={eligible}
                                  onChange={(e) =>
                                    handleToggleEmployeeOvertime(
                                      emp,
                                      e.target.checked
                                    )
                                  }
                                  aria-label={`شامل اضافه‌کار برای ${emp.fullName}`}
                                  className="w-4 h-4 accent-teal-700 rounded cursor-pointer disabled:opacity-50"
                                />
                                <span
                                  className={`text-[11px] font-medium ${
                                    eligible
                                      ? 'text-emerald-700'
                                      : 'text-rose-700'
                                  }`}
                                >
                                  {eligible ? 'شامل است' : 'غیرمشمول'}
                                </span>
                              </label>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <select
                                disabled={!canEditEmployeeOvertime || !eligible}
                                value={otMode}
                                onChange={(e) =>
                                  handleChangeEmployeeOvertimeMode(
                                    emp,
                                    e.target.value as OvertimeBaseMode
                                  )
                                }
                                aria-label={`مبنای محاسبه اضافه‌کار ${emp.fullName}`}
                                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-teal-600"
                              >
                                {(
                                  Object.keys(
                                    OVERTIME_BASE_MODE_LABELS
                                  ) as OvertimeBaseMode[]
                                ).map((mKey) => (
                                  <option key={mKey} value={mKey}>
                                    {OVERTIME_BASE_MODE_LABELS[mKey]}
                                  </option>
                                ))}
                              </select>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {otMode === 'custom' ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    dir="ltr"
                                    disabled={!canEditEmployeeOvertime || !eligible}
                                    value={draftCustomVal}
                                    onChange={(e) =>
                                      setCustomOtDrafts((prev) => ({
                                        ...prev,
                                        [emp.id]: e.target.value,
                                      }))
                                    }
                                    onBlur={() =>
                                      handleCommitEmployeeCustomOt(
                                        emp,
                                        draftCustomVal
                                      )
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleCommitEmployeeCustomOt(
                                          emp,
                                          draftCustomVal
                                        );
                                      }
                                    }}
                                    aria-label={`مبنای دستی اضافه‌کار ${emp.fullName}`}
                                    className="w-32 px-2 py-1 text-xs border border-teal-300 rounded bg-white font-mono-num tabular-nums text-left focus:outline-none focus:border-teal-600 disabled:bg-slate-100"
                                  />
                                  <button
                                    type="button"
                                    disabled={!canEditEmployeeOvertime || !eligible}
                                    onClick={() =>
                                      handleCommitEmployeeCustomOt(
                                        emp,
                                        draftCustomVal
                                      )
                                    }
                                    className="px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded disabled:opacity-40"
                                  >
                                    ثبت
                                  </button>
                                </div>
                              ) : (
                                <span className="font-mono-num tabular-nums text-slate-700">
                                  {formatMoney(resolvedBase)}{' '}
                                  <span className="text-[10px] text-slate-400">
                                    (خودکار)
                                  </span>
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap font-mono-num tabular-nums">
                              {eligible ? (
                                <span className="font-semibold text-teal-800">
                                  {formatMoney(Math.round(hourlyOvertime))}{' '}
                                  {draftSettings.currency}
                                </span>
                              ) : (
                                <span className="text-slate-400">
                                  ۰ (عدم شمول)
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CollapsibleCard>

            {/* Official Social Security (tamin.ir) Insurable vs Exempt Items + Manual Selection */}
            <CollapsibleCard
              title={`اقلام مشمول و معاف کسر حق بیمه (مرجع سازمان تامین اجتماعی — tamin.ir) — سال ${toPersianDigits(targetYear)}`}
              subtitle="فهرست اقلام حقوق و مزایا مطابق مقررات و بخشنامه‌های سازمان تامین اجتماعی (tamin.ir) استخراج شده است؛ با تیک زدن دستی هر ردیف می‌توانید اقلام مشمول کسر حق بیمه ۷٪ کارگر و ۲۳٪ کارفرما را تعیین کنید."
              badge={`${toPersianDigits(selectedInsurableCount)} از ${toPersianDigits(TAMIN_INSURABLE_ITEM_DEFINITIONS.length)} قلم مشمول`}
              defaultOpen
              resizable
              headerActions={
                <a
                  href="https://www.tamin.ir"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>مرجع رسمی tamin.ir</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              }
              bodyClassName="space-y-4"
            >
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium ${
                      isOfficialTaminDefault
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {isOfficialTaminDefault
                      ? 'مطابق استاندارد رسمی تامین اجتماعی (tamin.ir)'
                      : 'تنظیمات سفارشی‌سازی دستی فعال'}
                  </span>
                  <span className="text-slate-600">
                    تعداد اقلام انتخاب‌شده در مبنای بیمه:{' '}
                    <strong className="font-mono-num tabular-nums text-slate-900">
                      {toPersianDigits(selectedInsurableCount)}
                    </strong>{' '}
                    از{' '}
                    <span className="font-mono-num tabular-nums">
                      {toPersianDigits(TAMIN_INSURABLE_ITEM_DEFINITIONS.length)}
                    </span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!canManageSettings}
                    onClick={() => applyInsurablePreset('official')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>انتخاب استاندارد تامین اجتماعی (tamin.ir)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canManageSettings}
                    onClick={() => applyInsurablePreset('all')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <span>انتخاب همه</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canManageSettings}
                    onClick={() => applyInsurablePreset('base-only')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    <span>فقط حقوق پایه</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-3 w-24 text-center">انتخاب دستی</th>
                      <th className="py-2.5 px-3">آیتم حقوق و مزایا</th>
                      <th className="py-2.5 px-3 w-40">وضعیت رسمی tamin.ir</th>
                      <th className="py-2.5 px-3">مستند قانونی و توضیح</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {TAMIN_INSURABLE_ITEM_DEFINITIONS.map((def) => {
                      const checked = insurableItems[def.key];
                      const checkboxId = `insurable-item-${def.key}`;
                      return (
                        <tr
                          key={def.key}
                          className={checked ? 'bg-white' : 'bg-slate-50/60'}
                        >
                          <td className="py-2.5 px-3 text-center">
                            <input
                              id={checkboxId}
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                toggleInsurableItem(def.key, e.target.checked)
                              }
                              aria-label={`شمول بیمه برای ${def.label}`}
                              className="w-4 h-4 accent-teal-700 rounded cursor-pointer align-middle"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <label
                              htmlFor={checkboxId}
                              className="font-semibold text-slate-900 cursor-pointer block"
                            >
                              {def.label}
                            </label>
                            <span
                              className={`text-[11px] block mt-0.5 ${
                                checked ? 'text-teal-700 font-medium' : 'text-slate-400'
                              }`}
                            >
                              {checked
                                ? 'لحاظ در مبنای کسر بیمه ماهانه'
                                : 'خارج از مبنای کسر بیمه (معاف دستی)'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            {def.officialInsurable ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium whitespace-nowrap">
                                مشمول بیمه (تامین اجتماعی)
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-medium whitespace-nowrap">
                                معاف از بیمه (تامین اجتماعی)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 leading-5">
                            <span className="font-medium text-slate-800 block">
                              {def.legalBasis}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {def.description}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CollapsibleCard>

            {/* Progressive Tax Brackets */}
            <CollapsibleCard
              title={`جدول پلکانی مالیات بر درآمد حقوق (ماهانه) — سال ${toPersianDigits(targetYear)}`}
              subtitle="مالیات هر کارمند به صورت پلکانی بر اساس درآمد مشمول مالیات محاسبه می‌شود."
              defaultOpen
              resizable
              headerActions={
                <button
                  type="button"
                  onClick={addBracket}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>افزودن پله</span>
                </button>
              }
              bodyClassName="space-y-4"
            >

            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-3">از مبلغ ({draftSettings.currency})</th>
                    <th className="py-2.5 px-3">تا مبلغ ({draftSettings.currency} · خالی = بی‌نهایت)</th>
                    <th className="py-2.5 px-3">نرخ مالیات (٪)</th>
                    <th className="py-2.5 px-3 text-left">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {draftSettings.taxBrackets.map((bracket, idx) => (
                    <tr key={bracket.id}>
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min={0}
                          step={500000}
                          aria-label={`حداقل درآمد پله ${idx + 1}`}
                          value={bracket.minMonthly}
                          onChange={(e) =>
                            updateBracket(bracket.id, {
                              minMonthly: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-40 px-2.5 py-1.5 text-sm border border-slate-200 rounded font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min={0}
                          step={500000}
                          aria-label={`حداکثر درآمد پله ${idx + 1}`}
                          value={bracket.maxMonthly ?? ''}
                          placeholder="مازاد بر سقف"
                          onChange={(e) =>
                            updateBracket(bracket.id, {
                              maxMonthly:
                                e.target.value === ''
                                  ? null
                                  : Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-40 px-2.5 py-1.5 text-sm border border-slate-200 rounded font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="any"
                          aria-label={`درصد مالیات پله ${idx + 1}`}
                          value={bracket.ratePercent}
                          onChange={(e) =>
                            updateBracket(bracket.id, {
                              ratePercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-24 px-2.5 py-1.5 text-sm border border-slate-200 rounded font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-left">
                        <button
                          type="button"
                          disabled={draftSettings.taxBrackets.length <= 1}
                          onClick={() => removeBracket(bracket.id)}
                          aria-label={`حذف پله ${idx + 1}`}
                          className="p-1.5 text-slate-400 hover:text-rose-700 disabled:opacity-30 rounded transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </CollapsibleCard>
          </fieldset>

          {/* Bottom Save / Register Action Bar */}
          <div className="bg-white border border-teal-200 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-slate-700">
              {hasUnsavedChanges ? (
                <span className="font-semibold text-amber-800">
                  تغییرات اعداد سال {toPersianDigits(targetYear)} آماده ثبت و اعمال در صفحه ۷ (پرداخت نهایی هر کارمند) است.
                </span>
              ) : (
                <span>
                  تنظیمات سال <strong>{toPersianDigits(targetYear)}</strong> برای محاسبه حقوق کارمندان آماده است.
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={handleDiscardChanges}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>لغو تغییرات</span>
                </button>
              )}
              <button
                type="button"
                disabled={!canManageSettings}
                onClick={() => commitYearSettings()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>ثبت نهایی تغییرات سال {toPersianDigits(targetYear)}</span>
              </button>
              <button
                type="button"
                disabled={!canManageSettings}
                onClick={() =>
                  commitYearSettings({
                    activateYear: true,
                    navigateToFinalPayments: true,
                  })
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>ثبت و اعمال در پرداخت نهایی هر کارمند</span>
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Backup & Restore Section */}
          <CollapsibleCard
            title="پشتیبان‌گیری و بازیابی کامل سامانه (JSON)"
            subtitle="خروجی فایل پشتیبان JSON از کل اطلاعات پرسنل، کارکرد، وام‌ها و تنظیمات و بازیابی سریع در صورت نیاز"
            badge="پشتیبانی و بکاپ"
            defaultOpen={false}
            resizable
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="text-xs text-slate-600 leading-6">
                برای نگهداری امن داده‌های شرکت مهندسی لک می‌توانید در هر زمان از تمامی اطلاعات فایل پشتیبان JSON تهیه کنید و در صورت نیاز توسط ادمین سیستم آن را بازیابی نمایید.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!canManageBackup}
                  onClick={handleDownloadJsonBackup}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>دریافت بکاپ کامل (JSON)</span>
                </button>
                <button
                  type="button"
                  disabled={!canManageBackup}
                  onClick={() => backupFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>بازیابی از فایل بکاپ</span>
                </button>
                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleBackupFileChange}
                  className="hidden"
                  aria-label="بازیابی فایل پشتیبان JSON"
                />
              </div>
            </div>

            {backupError && (
              <div
                role="alert"
                className="mt-3 px-3 py-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md"
              >
                {backupError}
              </div>
            )}
            {backupSuccess && (
              <div
                role="status"
                className="mt-3 px-3 py-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md"
              >
                اطلاعات پشتیبان با موفقیت در سامانه بازیابی شد.
              </div>
            )}
          </CollapsibleCard>
        </div>
      )}

      {/* Add / Edit Loan Modal */}
      {isLoanModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="loan-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-lg shadow-lg">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2
                id="loan-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                {editingLoan
                  ? `ویرایش وام: ${editingLoan.title}`
                  : 'ثبت وام جدید برای کارمند'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setIsLoanModalOpen(false);
                  setEditingLoan(null);
                }}
                aria-label="بستن پنجره وام"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleLoanSubmit} className="p-6 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="loan-emp"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  کارمند *
                </label>
                <select
                  id="loan-emp"
                  value={loanForm.employeeId}
                  onChange={(e) =>
                    setLoanForm((f) => ({ ...f, employeeId: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                >
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({toPersianDigits(emp.personnelCode)})
                    </option>
                  ))}
                </select>
                {loanErrors.employeeId && (
                  <p className="mt-1 text-xs text-rose-600">{loanErrors.employeeId}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="loan-title"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  عنوان وام *
                </label>
                <input
                  id="loan-title"
                  type="text"
                  value={loanForm.title}
                  onChange={(e) =>
                    setLoanForm((f) => ({ ...f, title: e.target.value }))
                  }
                  placeholder="مثلاً وام ودیعه مسکن"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
                {loanErrors.title && (
                  <p className="mt-1 text-xs text-rose-600">{loanErrors.title}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="loan-total"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    مبلغ کل وام ({settings.currency}) *
                  </label>
                  <input
                    id="loan-total"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={loanTotalText}
                    onChange={(e) => {
                      const formatted = formatGroupedNumericInput(e.target.value);
                      const val = parseNumericInput(formatted);
                      setLoanTotalText(formatted);
                      setLoanForm((f) => {
                        const nextRemaining = editingLoan
                          ? Math.min(val, f.remainingBalance)
                          : val;
                        if (!editingLoan) {
                          setLoanRemainingText(formatGroupedNumericInput(String(nextRemaining)));
                        } else {
                          setLoanRemainingText(formatMoneyInput(nextRemaining));
                        }
                        return {
                          ...f,
                          totalAmount: val,
                          remainingBalance: nextRemaining,
                        };
                      });
                    }}
                    placeholder="20,000,000"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                  {loanErrors.totalAmount && (
                    <p className="mt-1 text-xs text-rose-600">{loanErrors.totalAmount}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="loan-installment"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    مبلغ قسط ماهانه ({settings.currency}) *
                  </label>
                  <input
                    id="loan-installment"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={loanInstallmentText}
                    onChange={(e) => {
                      const formatted = formatGroupedNumericInput(e.target.value);
                      const val = parseNumericInput(formatted);
                      setLoanInstallmentText(formatted);
                      setLoanForm((f) => ({
                        ...f,
                        monthlyInstallment: val,
                      }));
                    }}
                    placeholder="2,000,000"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                  {loanErrors.monthlyInstallment && (
                    <p className="mt-1 text-xs text-rose-600">
                      {loanErrors.monthlyInstallment}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="loan-remaining"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    مانده فعلی ({settings.currency})
                  </label>
                  <input
                    id="loan-remaining"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={loanRemainingText}
                    onChange={(e) => {
                      const formatted = formatGroupedNumericInput(e.target.value);
                      const val = parseNumericInput(formatted);
                      setLoanRemainingText(formatted);
                      setLoanForm((f) => ({
                        ...f,
                        remainingBalance: val,
                      }));
                    }}
                    placeholder="20,000,000"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                  {loanErrors.remainingBalance && (
                    <p className="mt-1 text-xs text-rose-600">
                      {loanErrors.remainingBalance}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="loan-start"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    دوره شروع کسر از حقوق
                  </label>
                  <input
                    id="loan-start"
                    type="text"
                    value={loanForm.startPeriod}
                    onChange={(e) =>
                      setLoanForm((f) => ({ ...f, startPeriod: e.target.value }))
                    }
                    placeholder="1405-08"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>
              </div>

              {editingLoan && (
                <div>
                  <label
                    htmlFor="loan-status-edit"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    وضعیت وام
                  </label>
                  <select
                    id="loan-status-edit"
                    value={loanForm.status}
                    onChange={(e) =>
                      setLoanForm((f) => ({
                        ...f,
                        status: e.target.value as LoanStatus,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    <option value="active">در حال بازپرداخت</option>
                    <option value="paused">متوقف</option>
                    <option value="settled">تسویه‌شده</option>
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setIsLoanModalOpen(false);
                    setEditingLoan(null);
                  }}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
                >
                  {editingLoan ? 'ذخیره تغییرات وام' : 'ثبت وام'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Loan Modal (Custom Payment / Settlement) */}
      {payingLoan && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pay-loan-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-lg">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2
                  id="pay-loan-modal-title"
                  className="text-base font-semibold text-slate-900"
                >
                  پرداخت وام و ثبت واریز
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {employeeMap.get(payingLoan.employeeId)?.fullName ?? 'کارمند'} —{' '}
                  {payingLoan.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingLoan(null)}
                aria-label="بستن پنجره پرداخت وام"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handlePayLoanSubmit} className="p-6 space-y-4" noValidate>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between text-xs">
                <span className="text-slate-600">مانده فعلی بدهی وام:</span>
                <strong className="font-mono-num tabular-nums text-slate-900">
                  {formatMoney(payingLoan.remainingBalance)} {settings.currency}
                </strong>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    setPayLoanAmountInput(
                      formatMoneyInput(
                        Math.min(
                          payingLoan.monthlyInstallment,
                          payingLoan.remainingBalance
                        )
                      )
                    )
                  }
                  className="px-2.5 py-1 bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 rounded transition-colors"
                >
                  معادل ۱ قسط ({formatMoney(payingLoan.monthlyInstallment)})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPayLoanAmountInput(formatMoneyInput(payingLoan.remainingBalance))
                  }
                  className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 rounded transition-colors"
                >
                  تسویه کامل مانده ({formatMoney(payingLoan.remainingBalance)})
                </button>
              </div>

              <div>
                <label
                  htmlFor="pay-loan-amount"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  مبلغ پرداختی ({settings.currency}) *
                </label>
                <input
                  id="pay-loan-amount"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={payLoanAmountInput}
                  onChange={(e) => {
                    setPayLoanAmountInput(formatGroupedNumericInput(e.target.value));
                    setPayLoanError(null);
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 font-mono-num tabular-nums">
                  <span>
                    مبلغ واریز: {formatMoney(parseNumericInput(payLoanAmountInput))}{' '}
                    {settings.currency}
                  </span>
                  <span>
                    مانده پس از پرداخت:{' '}
                    <strong className="text-teal-800">
                      {formatMoney(
                        Math.max(
                          0,
                          payingLoan.remainingBalance -
                            parseNumericInput(payLoanAmountInput)
                        )
                      )}{' '}
                      {settings.currency}
                    </strong>
                  </span>
                </div>
                {payLoanError && (
                  <p className="mt-1 text-xs text-rose-600">{payLoanError}</p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPayingLoan(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors"
                >
                  ثبت پرداخت وام
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
