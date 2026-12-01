import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Printer,
  Search,
  Settings2,
  UserX,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AppState,
  ComputedPayslip,
  Employee,
  EmploymentType,
  ManualSalaryPayment,
  PayrollReport,
  PayrollSettings,
} from '../types/payroll';
import {
  ALL_EMPLOYMENT_TYPES,
  SALARY_CALCULATION_MODE_SHORT_LABELS,
  SALARY_TIER_LABELS,
  formatMoney,
  formatPeriodLabel,
  getEffectiveSalaryMode,
  getEmploymentTypeLabel,
  isEmployeeDecreeRegistered,
  isWorkDaysApplicableContract,
  toPersianDigits,
} from '../utils/payroll';
import { extractEmployeeDepartments } from '../utils/manualSalaryFilter';
import { filterEmployees } from '../utils/employeeFilter';
import {
  buildManualPaymentDisplaySummaryMap,
  type ManualPaymentDisplaySummary,
} from '../utils/tierExtraction';
import {
  downloadEmployeePayslipXlsx,
  downloadFinalPaymentsXlsx,
  type FinalPaymentExportRow,
} from '../utils/xlsxExport';
import { CollapsibleCard } from './CollapsibleCard';
import { ContractDepartmentChecklist } from './ContractDepartmentChecklist';
import { PayslipModal } from './PayslipModal';
import {
  PayslipPrintPortal,
  type PayslipPrintJob,
} from './PayslipPrintPortal';

interface FinalPaymentsPageProps {
  employees: Employee[];
  manualPayments: ManualSalaryPayment[];
  report: PayrollReport;
  settings: PayrollSettings;
  appState?: AppState;
  periodKey: string;
  selectedYear?: number;
  hasCustomYearSettings?: boolean;
  onOpenPayrollSettings?: () => void;
  onOpenMonthlyPayslips?: () => void;
}

type CalculationFilter = 'all' | 'manual' | 'system';

export const FinalPaymentsPage: React.FC<FinalPaymentsPageProps> = ({
  employees,
  manualPayments,
  report,
  settings,
  appState,
  periodKey,
  selectedYear,
  hasCustomYearSettings,
  onOpenPayrollSettings,
  onOpenMonthlyPayslips,
}) => {
  const currency = settings.currency;
  const activeYear = selectedYear ?? (Number(periodKey.split('-')[0]) || 1405);
  const specialAllowances = settings.specialContractAllowances;
  const departments = useMemo(
    () => extractEmployeeDepartments(employees),
    [employees]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>(() =>
    extractEmployeeDepartments(employees)
  );
  const [selectedContracts, setSelectedContracts] = useState<EmploymentType[]>(
    () => [...ALL_EMPLOYMENT_TYPES]
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>(
    'active'
  );
  const [calcFilter, setCalcFilter] = useState<CalculationFilter>('all');
  const [selectedPayslip, setSelectedPayslip] = useState<ComputedPayslip | null>(
    null
  );
  const [batchPrintJob, setBatchPrintJob] = useState<PayslipPrintJob | null>(
    null
  );
  const knownDepartmentsRef = useRef<Set<string>>(new Set(departments));

  useEffect(() => {
    const brandNew = departments.filter(
      (d) => !knownDepartmentsRef.current.has(d)
    );
    if (brandNew.length > 0) {
      brandNew.forEach((d) => knownDepartmentsRef.current.add(d));
      setSelectedDepartments((prev) => [...prev, ...brandNew]);
    }
  }, [departments]);

  const payslipByEmpId = useMemo(() => {
    const map = new Map<string, ComputedPayslip>();
    for (const p of report.payslips) {
      map.set(p.employee.id, p);
    }
    return map;
  }, [report.payslips]);

  const manualSummaryByEmpId = useMemo(
    () =>
      buildManualPaymentDisplaySummaryMap(
        employees,
        manualPayments,
        periodKey
      ),
    [employees, manualPayments, periodKey]
  );

  const filteredEmployees = useMemo(() => {
    const base = filterEmployees(employees, {
      searchQuery,
      selectedDepartments,
      selectedContracts,
      statusFilter,
    });
    if (calcFilter === 'all') return base;
    return base.filter((emp) => {
      if (!emp.isActive) return false;
      const slip = payslipByEmpId.get(emp.id);
      const isManual =
        Boolean(slip?.isManualOverride) ||
        (slip?.manualAdditionalPay ?? 0) > 0 ||
        getEffectiveSalaryMode(emp) === 'manual';
      return calcFilter === 'manual' ? isManual : !isManual;
    });
  }, [
    employees,
    searchQuery,
    selectedDepartments,
    selectedContracts,
    statusFilter,
    calcFilter,
    payslipByEmpId,
  ]);

  const activeRows = useMemo(() => {
    return filteredEmployees
      .filter((emp) => emp.isActive)
      .map((emp) => {
        const slip = payslipByEmpId.get(emp.id);
        const manualSummary = manualSummaryByEmpId.get(emp.id);
        return {
          emp,
          slip,
          manualSummary,
        };
      });
  }, [filteredEmployees, payslipByEmpId, manualSummaryByEmpId]);

  const allActiveStats = useMemo(() => {
    let activeCount = 0;
    let payableCount = 0;
    let grossTotal = 0;
    let deductionsTotal = 0;
    let netTotal = 0;
    let manualOnlyTotal = 0;

    for (const emp of employees) {
      if (!emp.isActive) continue;
      activeCount += 1;
      const slip = payslipByEmpId.get(emp.id);
      if (!slip) continue;
      if (slip.netPayable > 0) payableCount += 1;
      grossTotal += slip.grossSalary;
      deductionsTotal += slip.totalDeductions;
      netTotal += slip.netPayable;
      if (slip.isManualOverride) {
        manualOnlyTotal += slip.netPayable;
      } else if (slip.manualAdditionalPay > 0) {
        manualOnlyTotal += slip.manualAdditionalPay;
      }
    }

    return {
      activeCount,
      payableCount,
      grossTotal,
      deductionsTotal,
      netTotal,
      manualOnlyTotal,
    };
  }, [employees, payslipByEmpId]);

  const filteredTotals = useMemo(() => {
    let grossTotal = 0;
    let deductionsTotal = 0;
    let netTotal = 0;

    for (const { slip } of activeRows) {
      if (!slip) continue;
      grossTotal += slip.grossSalary;
      deductionsTotal += slip.totalDeductions;
      netTotal += slip.netPayable;
    }

    return { grossTotal, deductionsTotal, netTotal };
  }, [activeRows]);

  const bankBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { bankName: string; count: number; netTotal: number }
    >();
    for (const { emp, slip } of activeRows) {
      if (!slip) continue;
      const bank = emp.bankName.trim() || 'نامشخص';
      const cur = map.get(bank) ?? { bankName: bank, count: 0, netTotal: 0 };
      cur.count += 1;
      cur.netTotal += slip.netPayable;
      map.set(bank, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.netTotal - a.netTotal);
  }, [activeRows]);

  const departmentBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { department: string; count: number; grossTotal: number; netTotal: number }
    >();
    for (const { emp, slip } of activeRows) {
      if (!slip) continue;
      const dept = emp.department.trim() || 'عمومی';
      const cur = map.get(dept) ?? {
        department: dept,
        count: 0,
        grossTotal: 0,
        netTotal: 0,
      };
      cur.count += 1;
      cur.grossTotal += slip.grossSalary;
      cur.netTotal += slip.netPayable;
      map.set(dept, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.netTotal - a.netTotal);
  }, [activeRows]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      selectedDepartments.length < departments.length ||
      selectedContracts.length < ALL_EMPLOYMENT_TYPES.length ||
      statusFilter !== 'active' ||
      calcFilter !== 'all'
  );

  const resetAllFilters = () => {
    setSearchQuery('');
    setSelectedDepartments([...departments]);
    setSelectedContracts([...ALL_EMPLOYMENT_TYPES]);
    setStatusFilter('active');
    setCalcFilter('all');
  };

  const getCalculationBadge = (emp: Employee, slip?: ComputedPayslip) => {
    if (slip?.isManualOverride) {
      return {
        label: 'حقوق دستی توافقی',
        cls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
      };
    }
    if (
      isEmployeeDecreeRegistered(emp) &&
      Math.max(0, Math.round(Number(emp.manualOneDayPay) || 0)) > 0
    ) {
      return {
        label: 'محاسبه حقوق روزانه دستی حکم',
        cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    }
    if ((slip?.manualAdditionalPay ?? 0) > 0) {
      return {
        label: 'سیستمی + پرداخت دستی مجزا',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    const mode = getEffectiveSalaryMode(emp);
    return {
      label: SALARY_CALCULATION_MODE_SHORT_LABELS[mode],
      cls: 'bg-teal-50 text-teal-800 border-teal-200',
    };
  };

  const getSummaryUnitEntries = (
    summary: ManualPaymentDisplaySummary | undefined
  ): Array<{ unitLabel: string; amount: number }> => {
    if (!summary?.hasPayments) return [];
    const items: Array<{ unitLabel: string; amount: number }> = [];
    summary.tiers.forEach((amt, idx) => {
      if (amt > 0) {
        items.push({ unitLabel: SALARY_TIER_LABELS[idx], amount: amt });
      }
    });
    for (const [label, amt] of Object.entries(summary.customTierAmounts)) {
      if (amt > 0) {
        items.push({ unitLabel: label, amount: amt });
      }
    }
    return items;
  };

  const handleExportXlsx = () => {
    if (activeRows.length === 0) return;
    const rows: FinalPaymentExportRow[] = activeRows.map(
      ({ emp, slip, manualSummary }) => {
        const calc = getCalculationBadge(emp, slip);
        const unitEntries = getSummaryUnitEntries(manualSummary);
        const unitSummary =
          unitEntries.length > 0
            ? unitEntries
                .map((e) => `${e.unitLabel}: ${formatMoney(e.amount)}`)
                .join(' | ')
            : emp.workLocation || emp.department || '—';
        return {
          employeeId: emp.id,
          personnelCode: emp.personnelCode,
          fullName: emp.fullName,
          nationalId: emp.nationalId,
          department: emp.department,
          contractLabel: getEmploymentTypeLabel(
            emp.employmentType,
            emp.customContractTitle
          ),
          bankName: emp.bankName || '—',
          bankAccount: emp.bankAccount || '—',
          calculationLabel: calc.label,
          unitSummary,
          grossAmount: slip?.grossSalary ?? 0,
          deductionsAmount: slip?.totalDeductions ?? 0,
          netPayableAmount: slip?.netPayable ?? 0,
        };
      }
    );
    downloadFinalPaymentsXlsx(rows, `final-payments-${periodKey}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* Top Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
          <p className="text-xs text-slate-500 font-medium">
            مشمولین پرداخت نهایی ({formatPeriodLabel(periodKey)})
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
            {toPersianDigits(allActiveStats.payableCount)}{' '}
            <span className="text-xs font-normal text-slate-500">
              از {toPersianDigits(allActiveStats.activeCount)} کارمند فعال
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
          <p className="text-xs text-slate-500 font-medium">
            جمع ناخالص و پرداخت‌های دستی
          </p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 font-mono-num tabular-nums">
            {formatMoney(allActiveStats.grossTotal)}{' '}
            <span className="text-xs font-normal text-slate-500">{currency}</span>
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono-num">
            سهم پرداخت دستی دوره: {formatMoney(allActiveStats.manualOnlyTotal)}{' '}
            {currency}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
          <p className="text-xs text-slate-500 font-medium">
            جمع کل کسورات (بیمه، مالیات، وام، مساعده)
          </p>
          <p className="mt-1.5 text-xl font-semibold text-rose-700 font-mono-num tabular-nums">
            {formatMoney(allActiveStats.deductionsTotal)}{' '}
            <span className="text-xs font-normal text-slate-500">{currency}</span>
          </p>
        </div>

        <div className="bg-teal-50/70 border border-teal-200 rounded-lg px-5 py-4">
          <p className="text-xs text-teal-900 font-semibold flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            <span>جمع پرداخت نهایی کل پرسنل</span>
          </p>
          <p className="mt-1.5 text-2xl font-bold text-teal-800 font-mono-num tabular-nums">
            {formatMoney(allActiveStats.netTotal)}{' '}
            <span className="text-xs font-medium text-teal-700">{currency}</span>
          </p>
        </div>
      </div>

      {/* Applied Yearly Settings Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 no-print">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              نرخ‌ها و تنظیمات اعمال‌شده برای سال {toPersianDigits(activeYear)}:
            </span>
            <span
              className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                hasCustomYearSettings
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              {hasCustomYearSettings ? 'ثبت اختصاصی سال جاری' : 'نرخ پایه سامانه'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono-num">
            <span>حق مسکن: {formatMoney(settings.housingAllowance)} {currency}</span>
            <span>بن خواربار: {formatMoney(settings.foodAllowance)} {currency}</span>
            <span>حق تاهل: {formatMoney(settings.maritalAllowance)} {currency}</span>
            <span>حق اولاد: {formatMoney(settings.childAllowancePerChild)} {currency}</span>
            {specialAllowances && (
              <span>
                ماده ۲۸/سروش (مسکن {formatMoney(specialAllowances.housingAllowance)} · بن{' '}
                {formatMoney(specialAllowances.foodAllowance)})
              </span>
            )}
            <span>بیمه کارگر: {toPersianDigits(settings.employeeInsuranceRate)}٪</span>
            <span>ضریب اضافه‌کار: {toPersianDigits(settings.overtimeMultiplier)}</span>
          </div>
        </div>
        {onOpenPayrollSettings && (
          <button
            type="button"
            onClick={onOpenPayrollSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors self-start lg:self-auto whitespace-nowrap shrink-0"
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ویرایش نرخ‌ها در مدیریت کسورات</span>
          </button>
        )}
      </div>

      {/* Main Final Payment Per Employee Card */}
      <CollapsibleCard
        title={`جدول پرداخت نهایی هر کارمند — ${formatPeriodLabel(periodKey)}`}
        subtitle="محاسبه نهایی حقوق هر کارمند بر اساس حقوق پایه ارسال‌شده، کارکرد، کسورات، شماره حساب بانکی و مبلغ خالص قابل پرداخت"
        defaultOpen={true}
        resizable={true}
        defaultSize="lg"
        headerActions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            {onOpenMonthlyPayslips && (
              <button
                type="button"
                onClick={onOpenMonthlyPayslips}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>فیش‌های ماهانه و چاپ</span>
              </button>
            )}
            <button
              type="button"
              disabled={activeRows.length === 0}
              onClick={handleExportXlsx}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>خروجی اکسل پرداخت نهایی (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={activeRows.filter((r) => Boolean(r.slip)).length === 0}
              onClick={() =>
                setBatchPrintJob({
                  id: Date.now(),
                  items: activeRows
                    .filter((r) => Boolean(r.slip))
                    .map((r) => ({
                      payslip: r.slip!,
                      settings,
                    })),
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>چاپ فیش‌های ماه</span>
            </button>
            <button
              type="button"
              disabled={activeRows.length === 0}
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>چاپ لیست نهایی</span>
            </button>
          </div>
        }
      >
        {/* Filters */}
        <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/60 space-y-3 no-print">
          <ContractDepartmentChecklist
            departments={departments}
            selectedDepartments={selectedDepartments}
            selectedContracts={selectedContracts}
            onChangeDepartments={setSelectedDepartments}
            onChangeContracts={setSelectedContracts}
            idPrefix="final-pay"
          />

          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 pt-2 border-t border-slate-200/80">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <label htmlFor="final-pay-search" className="sr-only">
                  جستجو در پرداخت نهایی هر کارمند
                </label>
                <Search
                  className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="final-pay-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="جستجو نام، کد پرسنلی، کد ملی یا شماره حساب..."
                  className="w-full pr-9 pl-8 py-1.5 text-xs sm:text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="پاک کردن جستجو"
                    className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <select
                aria-label="فیلتر وضعیت پرسنل پرداخت نهایی"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value as 'all' | 'active' | 'inactive'
                  )
                }
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-teal-600"
              >
                <option value="active">فقط فعال</option>
                <option value="all">همه وضعیت‌ها</option>
                <option value="inactive">فقط غیرفعال</option>
              </select>

              <select
                aria-label="فیلتر نحوه محاسبه پرداخت نهایی"
                value={calcFilter}
                onChange={(e) =>
                  setCalcFilter(e.target.value as CalculationFilter)
                }
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-teal-600"
              >
                <option value="all">همه روش‌های محاسبه</option>
                <option value="manual">دارای پرداخت دستی / توافقی</option>
                <option value="system">محاسبه سیستمی (کارکرد و حقوق پایه)</option>
              </select>
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-600">
              <span>
                نمایش{' '}
                <strong className="font-mono-num tabular-nums text-slate-900">
                  {toPersianDigits(filteredEmployees.length)}
                </strong>{' '}
                از{' '}
                <strong className="font-mono-num tabular-nums text-slate-900">
                  {toPersianDigits(employees.length)}
                </strong>{' '}
                کارمند
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-teal-700 hover:text-teal-900 font-medium hover:underline whitespace-nowrap"
                >
                  بازنشانی فیلترها
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Table */}
        {filteredEmployees.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-slate-500 space-y-2">
            <p className="text-sm font-medium text-slate-700">
              کارمندی مطابق فیلترهای فعلی یافت نشد.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors"
              >
                انتخاب همه گزینه‌ها
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                  <th className="py-2 px-2 whitespace-nowrap w-10">ردیف</th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    کارمند / کد / قرارداد
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    بانک و شماره حساب
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    نوع محاسبه و بخش‌ها
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    ناخالص ({currency})
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    کسورات ({currency})
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    پرداخت نهایی ({currency})
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap text-left no-print">
                    فیش حقوقی
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredEmployees.map((emp, idx) => {
                  const slip = emp.isActive
                    ? payslipByEmpId.get(emp.id)
                    : undefined;
                  const manualSummary = emp.isActive
                    ? manualSummaryByEmpId.get(emp.id)
                    : undefined;
                  const calcBadge = getCalculationBadge(emp, slip);
                  const contractLabel = getEmploymentTypeLabel(
                    emp.employmentType,
                    emp.customContractTitle
                  );

                  return (
                    <tr
                      key={emp.id}
                      className={
                        !emp.isActive
                          ? 'bg-slate-50/70 opacity-75'
                          : 'hover:bg-slate-50/70 transition-colors'
                      }
                    >
                      <td className="py-2 px-2 font-mono-num tabular-nums text-slate-500 whitespace-nowrap align-top">
                        {toPersianDigits(idx + 1)}
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap align-top">
                        <div className="flex items-center gap-1.5">
                          {emp.isActive && slip ? (
                            <button
                              type="button"
                              onClick={() => setSelectedPayslip(slip)}
                              className="font-semibold text-slate-900 hover:text-teal-800 hover:underline text-right"
                            >
                              {emp.fullName}
                            </button>
                          ) : (
                            <span className="font-semibold text-slate-900">
                              {emp.fullName}
                            </span>
                          )}
                          {!emp.isActive && (
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-200">
                              غیرفعال
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                          {emp.personnelCode.trim()
                            ? `کد ${toPersianDigits(emp.personnelCode)}`
                            : 'بدون شماره کارمندی'}{' '}
                          · {emp.department} · {contractLabel}
                        </div>
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap align-top">
                        <div className="text-slate-800 font-medium">
                          {emp.bankName || '—'}
                        </div>
                        <div
                          dir="ltr"
                          className="text-[11px] text-slate-500 font-mono-num text-right mt-0.5"
                        >
                          {emp.bankAccount || '—'}
                        </div>
                      </td>

                      <td className="py-2 px-2 align-top min-w-[160px]">
                        {!emp.isActive ? (
                          <span className="text-[11px] text-slate-500">—</span>
                        ) : (
                          <div className="space-y-1">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded border ${calcBadge.cls}`}
                            >
                              {calcBadge.label}
                            </span>
                            {(() => {
                              const unitEntries =
                                getSummaryUnitEntries(manualSummary);
                              return unitEntries.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {unitEntries.map((entry, eIdx) => (
                                    <span
                                      key={`${emp.id}-unit-${eIdx}`}
                                      className="inline-flex items-center px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-700 border border-slate-200 font-mono-num"
                                    >
                                      {entry.unitLabel}: {formatMoney(entry.amount)}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[10px] text-slate-500">
                                  کارکرد: {toPersianDigits(slip?.effectiveDays ?? 0)} روز ·{' '}
                                  محل خدمت: {emp.workLocation || emp.department}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap font-mono-num tabular-nums align-top">
                        {!emp.isActive || !slip ? (
                          <span className="text-[11px] text-slate-500">—</span>
                        ) : (
                          <div>
                            <span className="text-slate-800 font-medium">
                              {formatMoney(slip.grossSalary)}
                            </span>
                            {!slip.isManualOverride && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {(() => {
                                  const allowances =
                                    slip.housingEarned +
                                    slip.foodEarned +
                                    slip.maritalEarned +
                                    slip.childEarned +
                                    slip.specialFixedAllowanceEarned;
                                  const extras =
                                    slip.overtimePay +
                                    slip.holidayPay +
                                    slip.dayShiftPay +
                                    slip.nightShiftPay +
                                    slip.missionAllowance +
                                    slip.bonus +
                                    slip.otherAllowances +
                                    slip.manualAdditionalPay;
                                  return [
                                    slip.baseSalaryEarned > 0
                                      ? `پایه ${formatMoney(slip.baseSalaryEarned)}`
                                      : '',
                                    slip.seniorityEarned > 0
                                      ? `سنوات ${formatMoney(slip.seniorityEarned)}`
                                      : '',
                                    allowances > 0
                                      ? `مزایا ${formatMoney(allowances)}`
                                      : '',
                                    extras > 0
                                      ? `اضافه‌کار/سایر ${formatMoney(extras)}`
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ');
                                })()}
                              </div>
                            )}
                            {!slip.isManualOverride &&
                              isEmployeeDecreeRegistered(emp) &&
                              Math.max(0, Math.round(Number(emp.manualOneDayPay) || 0)) >
                                0 && (
                                <div className="text-[10px] text-emerald-800 mt-0.5">
                                  {isWorkDaysApplicableContract(emp.employmentType)
                                    ? `روزانه دستی: ${formatMoney(slip.dailyWage)} × ${toPersianDigits(slip.effectiveDays)} روز`
                                    : `روزانه دستی: ${formatMoney(slip.dailyWage)}`}
                                </div>
                              )}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap font-mono-num tabular-nums align-top">
                        {!emp.isActive || !slip ? (
                          <span className="text-[11px] text-slate-500">—</span>
                        ) : (
                          <div>
                            <span
                              className={
                                slip.totalDeductions > 0
                                  ? 'text-rose-700 font-medium'
                                  : 'text-slate-400'
                              }
                            >
                              {formatMoney(slip.totalDeductions)}
                            </span>
                            {slip.totalDeductions > 0 && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {[
                                  slip.employeeInsurance > 0
                                    ? `بیمه ${formatMoney(slip.employeeInsurance)}`
                                    : '',
                                  slip.incomeTax > 0
                                    ? `مالیات ${formatMoney(slip.incomeTax)}`
                                    : '',
                                  slip.loanDeduction > 0
                                    ? `وام ${formatMoney(slip.loanDeduction)}`
                                    : '',
                                  slip.advancePayment + slip.otherDeductions > 0
                                    ? `سایر ${formatMoney(
                                        slip.advancePayment +
                                          slip.otherDeductions
                                      )}`
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap font-mono-num tabular-nums align-top">
                        {!emp.isActive || !slip ? (
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded">
                            <UserX
                              className="w-3 h-3 text-slate-500 shrink-0"
                              aria-hidden="true"
                            />
                            <span>غیرفعال — حقوق پنهان</span>
                          </div>
                        ) : (
                          <span className="text-sm font-bold text-teal-800">
                            {formatMoney(slip.netPayable)}
                          </span>
                        )}
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap text-left align-top no-print">
                        {!emp.isActive || !slip ? (
                          <span className="text-[11px] text-slate-400">—</span>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setSelectedPayslip(slip)}
                              aria-label={`مشاهده و چاپ فیش پرداخت نهایی ${emp.fullName}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors whitespace-nowrap shrink-0"
                            >
                              <FileText className="w-3 h-3" aria-hidden="true" />
                              <span>فیش</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadEmployeePayslipXlsx(slip, settings)
                              }
                              aria-label={`خروجی اکسل فیش ${emp.fullName}`}
                              title="خروجی اکسل فیش حقوقی (.xlsx)"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors whitespace-nowrap shrink-0"
                            >
                              <FileSpreadsheet className="w-3 h-3" aria-hidden="true" />
                              <span>اکسل</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                  <td className="py-2.5 px-2 whitespace-nowrap" colSpan={4}>
                    جمع کل ({toPersianDigits(activeRows.length)} کارمند فعال نمایش‌داده‌شده)
                  </td>
                  <td className="py-2.5 px-2 font-mono-num tabular-nums whitespace-nowrap">
                    {formatMoney(filteredTotals.grossTotal)} {currency}
                  </td>
                  <td className="py-2.5 px-2 font-mono-num tabular-nums text-rose-700 whitespace-nowrap">
                    {formatMoney(filteredTotals.deductionsTotal)} {currency}
                  </td>
                  <td className="py-2.5 px-2 font-mono-num tabular-nums text-teal-800 text-sm whitespace-nowrap">
                    {formatMoney(filteredTotals.netTotal)} {currency}
                  </td>
                  <td className="py-2.5 px-2 no-print" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </CollapsibleCard>

      {/* Bank & Department Breakdown Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <CollapsibleCard
          title="جمع پرداخت نهایی به تفکیک بانک عامل"
          subtitle="مناسب برای آماده‌سازی فایل حواله و پرداخت‌های بانکی"
          defaultOpen={true}
          resizable={false}
        >
          {bankBreakdown.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-500">
              موردی برای نمایش وجود ندارد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                    <th className="py-2.5 px-3">نام بانک</th>
                    <th className="py-2.5 px-3">تعداد پرسنل</th>
                    <th className="py-2.5 px-3">جمع پرداخت نهایی ({currency})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {bankBreakdown.map((b) => (
                    <tr key={b.bankName} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-medium text-slate-900 flex items-center gap-1.5">
                        <Landmark
                          className="w-3.5 h-3.5 text-teal-700 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{b.bankName}</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums text-slate-600">
                        {toPersianDigits(b.count)} نفر
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums font-semibold text-teal-800">
                        {formatMoney(b.netTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CollapsibleCard>

        <CollapsibleCard
          title="جمع پرداخت نهایی به تفکیک دپارتمان / واحد"
          subtitle="تفکیک هزینه و خالص پرداختی نهایی هر واحد سازمانی"
          defaultOpen={true}
          resizable={false}
        >
          {departmentBreakdown.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-500">
              موردی برای نمایش وجود ندارد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                    <th className="py-2.5 px-3">دپارتمان / واحد</th>
                    <th className="py-2.5 px-3">تعداد</th>
                    <th className="py-2.5 px-3">ناخالص ({currency})</th>
                    <th className="py-2.5 px-3">پرداخت نهایی ({currency})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {departmentBreakdown.map((d) => (
                    <tr key={d.department} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-medium text-slate-900 flex items-center gap-1.5">
                        <Building2
                          className="w-3.5 h-3.5 text-slate-500 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{d.department}</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums text-slate-600">
                        {toPersianDigits(d.count)} نفر
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums text-slate-700">
                        {formatMoney(d.grossTotal)}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num tabular-nums font-semibold text-teal-800">
                        {formatMoney(d.netTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CollapsibleCard>
      </div>

      {selectedPayslip && (
        <PayslipModal
          payslip={selectedPayslip}
          settings={settings}
          appState={appState}
          onClose={() => setSelectedPayslip(null)}
        />
      )}

      <PayslipPrintPortal
        job={batchPrintJob}
        onComplete={() => setBatchPrintJob(null)}
      />
    </div>
  );
};
