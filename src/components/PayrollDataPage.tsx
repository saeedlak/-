import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  Check,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import type {
  Employee,
  Loan,
  ManualSalaryPayment,
  MonthlyTimesheet,
  PayrollSettings,
} from '../types/payroll';
import {
  OVERTIME_BASE_MODE_LABELS,
  SALARY_CALCULATION_MODE_SHORT_LABELS,
  calculateDailyFeeWorkDays,
  calculateEmployeePayslip,
  calculateSoroushWorkDerivation,
  createEmptyTimesheet,
  formatMoney,
  formatPeriodLabel,
  getEffectiveOvertimeBaseMode,
  getEffectiveSalaryMode,
  getEmploymentTypeLabel,
  getMonthFromPeriodKey,
  getPeriodDays,
  isEmployeeDecreeRegistered,
  isWorkDaysApplicableContract,
  parseNumericInput,
  resolveEmployeeContractBaseSalary,
  resolveEmployeeDecreeWorkDayRate,
  resolveEmployeeSeniority,
  resolveRow5TotalAmount,
  resolveSpecialContractDerivedWorkDays,
  toPersianDigits,
} from '../utils/payroll';
import {
  importPayrollAmountsFromRows,
  parseSpreadsheetFile,
  type EmployeeContractUpdate,
} from '../utils/xlsxImport';
import { CollapsibleCard } from './CollapsibleCard';

interface PayrollDataPageProps {
  employees: Employee[];
  timesheets: MonthlyTimesheet[];
  loans: Loan[];
  manualPayments: ManualSalaryPayment[];
  settings: PayrollSettings;
  periodKey: string;
  canEnterSalaries: boolean;
  onUpsertTimesheet: (timesheet: MonthlyTimesheet) => void;
  onBatchUpsertTimesheets: (timesheets: MonthlyTimesheet[]) => void;
  onFillStandardMonth: () => void;
  onApplyContractUpdates?: (updates: EmployeeContractUpdate[]) => void;
}

export const PayrollDataPage: React.FC<PayrollDataPageProps> = ({
  employees,
  timesheets,
  loans,
  manualPayments,
  settings,
  periodKey,
  canEnterSalaries,
  onUpsertTimesheet,
  onBatchUpsertTimesheets,
  onFillStandardMonth,
  onApplyContractUpdates,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [detailEmployeeId, setDetailEmployeeId] = useState<string | null>(null);
  const [filledToast, setFilledToast] = useState(false);
  const [importStatus, setImportStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const fileImportRef = useRef<HTMLInputElement>(null);

  const periodDays = getPeriodDays(getMonthFromPeriodKey(periodKey));
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.isActive),
    [employees]
  );

  const timesheetMap = useMemo(() => {
    const map = new Map<string, MonthlyTimesheet>();
    for (const ts of timesheets) {
      if (ts.periodKey === periodKey) {
        map.set(ts.employeeId, ts);
      }
    }
    return map;
  }, [timesheets, periodKey]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeEmployees;
    return activeEmployees.filter(
      (emp) =>
        emp.fullName.toLowerCase().includes(q) ||
        emp.personnelCode.toLowerCase().includes(q) ||
        emp.department.toLowerCase().includes(q)
    );
  }, [activeEmployees, searchQuery]);

  const getTimesheetFor = (employeeId: string): MonthlyTimesheet => {
    return (
      timesheetMap.get(employeeId) ?? createEmptyTimesheet(employeeId, periodKey)
    );
  };

  const updateField = <K extends keyof MonthlyTimesheet>(
    employeeId: string,
    field: K,
    value: MonthlyTimesheet[K]
  ) => {
    if (!canEnterSalaries) return;
    const current = getTimesheetFor(employeeId);
    onUpsertTimesheet({
      ...current,
      [field]: value,
    });
  };

  const updateEnteredSalary = (emp: Employee, rawValue: string) => {
    if (!canEnterSalaries) return;
    if (emp.employmentType === 'sherkati-soroush') return;
    const entered = parseNumericInput(rawValue);
    const current = getTimesheetFor(emp.id);
    const salaryMode = getEffectiveSalaryMode(emp);
    if (emp.employmentType === 'article-28') {
      const { oneDayRate } = resolveEmployeeDecreeWorkDayRate(emp, periodDays);
      const dailyDerived = calculateDailyFeeWorkDays(oneDayRate, entered);
      onUpsertTimesheet({
        ...current,
        enteredSalary: entered,
        workingDays: dailyDerived.hasValidCalculation
          ? dailyDerived.roundedWorkingDays
          : periodDays,
      });
    } else if (salaryMode === 'daily-divided' && isWorkDaysApplicableContract(emp.employmentType)) {
      const derivation = calculateSoroushWorkDerivation(
        emp.baseMonthlySalary,
        entered,
        periodDays
      );
      onUpsertTimesheet({
        ...current,
        enteredSalary: entered,
        workingDays: derivation.usedEnteredSalary
          ? derivation.derivedWorkingDays
          : periodDays,
      });
    } else {
      onUpsertTimesheet({
        ...current,
        enteredSalary: entered,
        workingDays: isWorkDaysApplicableContract(emp.employmentType)
          ? current.workingDays
          : 0,
      });
    }
  };

  const handleFillMonth = () => {
    if (!canEnterSalaries) return;
    onFillStandardMonth();
    setFilledToast(true);
    window.setTimeout(() => setFilledToast(false), 2000);
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canEnterSalaries) return;
    try {
      const rows = await parseSpreadsheetFile(file);
      const res = importPayrollAmountsFromRows(
        rows,
        employees,
        timesheets,
        periodKey,
        'timesheet-entered-salary'
      );
      if (
        res.matchedCount === 0 ||
        (res.timesheetsToUpsert.length === 0 &&
          (res.employeeContractUpdates?.length ?? 0) === 0)
      ) {
        setImportStatus({
          type: 'error',
          message:
            'هیچ ردیف مطابقی (کد پرسنلی / نام و مبلغ حقوق، کارکرد یا نوع قرارداد) در فایل اکسل یافت نشد.',
        });
        return;
      }
      if (res.timesheetsToUpsert.length > 0) {
        onBatchUpsertTimesheets(res.timesheetsToUpsert);
      }
      if (
        onApplyContractUpdates &&
        res.employeeContractUpdates &&
        res.employeeContractUpdates.length > 0
      ) {
        onApplyContractUpdates(res.employeeContractUpdates);
      }
      setImportStatus({
        type: 'success',
        message: `اطلاعات کارکرد و حقوق ماهانه ${toPersianDigits(
          res.matchedCount
        )} کارمند از فایل اکسل وارد و محاسبه شد.`,
      });
      window.setTimeout(() => setImportStatus(null), 4000);
    } catch {
      setImportStatus({
        type: 'error',
        message: 'خطا در خواندن فایل اکسل (.xlsx یا .csv).',
      });
    }
  };

  const detailEmployee =
    activeEmployees.find((e) => e.id === detailEmployeeId) ?? null;
  const detailTimesheet = detailEmployee
    ? getTimesheetFor(detailEmployee.id)
    : null;
  const detailPayslip = detailEmployee
    ? calculateEmployeePayslip(
        detailEmployee,
        detailTimesheet ?? undefined,
        loans,
        settings,
        periodKey,
        manualPayments
      )
    : null;

  return (
    <div className="space-y-5">
          {/* Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ورود کارکرد و متغیرهای ماهانه — {formatPeriodLabel(periodKey)}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                سقف روزهای استاندارد این ماه{' '}
                <span className="font-mono-num tabular-nums font-medium text-slate-700">
                  {toPersianDigits(periodDays)} روز
                </span>{' '}
                است · کارکرد فقط برای نیروهای ماده ۲۸ و شرکتی سروش نمایش و محاسبه می‌شود و برای سایر قراردادها صفر است.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="payroll-data-search" className="sr-only">
                فیلتر پرسنل در جدول کارکرد
              </label>
              <input
                id="payroll-data-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجوی نام یا کد..."
                className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 w-44"
              />

              <input
                ref={fileImportRef}
                type="file"
                accept=".xlsx,.csv,.tsv"
                onChange={handleExcelImport}
                className="hidden"
              />
              <button
                type="button"
                disabled={!canEnterSalaries || activeEmployees.length === 0}
                onClick={() => fileImportRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>ورود از اکسل</span>
              </button>

              <button
                type="button"
                onClick={handleFillMonth}
                disabled={!canEnterSalaries}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {filledToast ? (
                  <Check className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {filledToast
                    ? 'کارکرد استاندارد ثبت شد'
                    : `ثبت کارکرد استاندارد (${toPersianDigits(periodDays)} روز)`}
                </span>
              </button>
            </div>
          </div>

          {importStatus && (
            <div
              role="status"
              className={`px-4 py-2.5 text-xs rounded-md border ${
                importStatus.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {importStatus.message}
            </div>
          )}

          {/* Collapsible & Resizable Spreadsheet Input Table */}
          <CollapsibleCard
            title={`جدول کارکرد و نرخ روزانه پرسنل — ${formatPeriodLabel(periodKey)}`}
            subtitle={`نمایش ${toPersianDigits(filteredEmployees.length)} کارمند فعال`}
            defaultOpen={true}
            resizable={true}
            defaultSize="lg"
          >
            {filteredEmployees.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="text-sm font-medium text-slate-700">
                  کارمند فعالی برای ثبت کارکرد وجود ندارد.
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  در صفحه «مشخصات کارمندان» پرسنل جدید اضافه یا وضعیت آن‌ها را فعال کنید.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                      <th className="py-2.5 px-2 whitespace-nowrap">کارمند / پایه و سنوات</th>
                      <th className="py-2.5 px-1.5 whitespace-nowrap">
                        مبلغ حقوق / روش
                      </th>
                      <th className="py-2.5 px-1 whitespace-nowrap">کارکرد</th>
                      <th className="py-2.5 px-1 whitespace-nowrap">غیبت</th>
                      <th className="py-2.5 px-1.5 whitespace-nowrap">کارکرد روزانه (مبلغ)</th>
                      <th className="py-2.5 px-1.5 whitespace-nowrap">مزایای کارکرد (عائله/فرزند/...)</th>
                      <th className="py-2.5 px-1.5 whitespace-nowrap">اضافه‌کار (ساعت / مبلغ)</th>
                      <th className="py-2.5 px-1 whitespace-nowrap">شیفت روز</th>
                      <th className="py-2.5 px-1 whitespace-nowrap">پاداش</th>
                      <th className="py-2.5 px-1 whitespace-nowrap">مساعده</th>
                      <th className="py-2.5 px-1.5 whitespace-nowrap">خالص تخمینی</th>
                      <th className="py-2.5 px-2 whitespace-nowrap text-left">
                        جزئیات
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredEmployees.map((emp) => {
                      const ts = getTimesheetFor(emp.id);
                      const salaryMode = getEffectiveSalaryMode(emp);
                      const overtimeMode = getEffectiveOvertimeBaseMode(emp);
                      const isDailyDivided = salaryMode === 'daily-divided';
                      const isManualMode = salaryMode === 'manual';
                      const isFixedMode = salaryMode === 'fixed';
                      const isSoroush = emp.employmentType === 'sherkati-soroush';
                      const isArticle28 = emp.employmentType === 'article-28';
                      const isSpecialContract = isSoroush || isArticle28;
                      const contractBase = resolveEmployeeContractBaseSalary(emp);
                      const row5Total = resolveRow5TotalAmount(
                        emp.id,
                        manualPayments,
                        periodKey
                      );
                      const specialWork = isSpecialContract
                        ? resolveSpecialContractDerivedWorkDays(
                            emp,
                            manualPayments,
                            periodKey,
                            ts.enteredSalary ?? 0
                          )
                        : null;
                      const soroushInfo = calculateSoroushWorkDerivation(
                        emp.baseMonthlySalary,
                        ts.enteredSalary ?? 0,
                        periodDays
                      );
                      const slip = calculateEmployeePayslip(
                        emp,
                        ts,
                        loans,
                        settings,
                        periodKey,
                        manualPayments
                      );
                      const dailyWorkedTotal = slip.baseSalaryEarned;
                      const specialOrStatutoryAllowancesTotal =
                        slip.housingEarned +
                        slip.foodEarned +
                        slip.maritalEarned +
                        slip.childEarned +
                        slip.specialFixedAllowanceEarned;
                      const displayedBaseSalary = isSpecialContract
                        ? contractBase
                        : emp.baseMonthlySalary;
                      const decreeRegistered = isEmployeeDecreeRegistered(emp);
                      const effectiveSeniority = decreeRegistered
                        ? resolveEmployeeSeniority(emp, periodDays).monthlySeniority
                        : 0;
                      const hasWorkDays = isWorkDaysApplicableContract(emp.employmentType);
                      const isWorkDaysLocked =
                        !hasWorkDays ||
                        isFixedMode ||
                        (isSpecialContract &&
                          Boolean(specialWork?.hasValidCalculation)) ||
                        (isSoroush && !(specialWork?.hasValidCalculation ?? false));
                      const displayedWorkingDays = !hasWorkDays
                        ? 0
                        : isSpecialContract && specialWork?.hasValidCalculation
                          ? specialWork.roundedWorkingDays
                          : isSoroush
                            ? periodDays
                            : isFixedMode
                              ? periodDays
                              : ts.workingDays;

                      return (
                        <tr
                          key={emp.id}
                          className="hover:bg-slate-50/70 transition-colors"
                        >
                          <td className="py-2 px-2 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-slate-900 text-xs">
                                {emp.fullName}
                              </span>
                              {!decreeRegistered && (
                                <span className="px-1.5 py-0.5 text-[9px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded">
                                  حکم: عدم ثبت
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono-num tabular-nums">
                              {toPersianDigits(emp.personnelCode)} ·{' '}
                              {getEmploymentTypeLabel(
                                emp.employmentType,
                                emp.customContractTitle
                              )}
                            </div>
                            <div className="text-[10px] text-slate-600 font-mono-num tabular-nums mt-0.5">
                              پایه: <strong className="text-slate-800">{formatMoney(displayedBaseSalary)}</strong>
                              {' · '}
                              سنوات: <strong className="text-slate-800">{formatMoney(effectiveSeniority)}</strong>
                            </div>
                            <div className="text-[10px] text-teal-800 font-mono-num tabular-nums font-medium">
                              حق‌الزحمه روزانه: {formatMoney(slip.dailyWage)}{' '}
                              {settings.currency}
                            </div>
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            {isSpecialContract ? (
                              row5Total > 0 ? (
                                <div className="space-y-0.5 min-w-[145px]">
                                  <div className="text-[11px] font-semibold text-indigo-800 font-mono-num tabular-nums">
                                    جمع کل حقوق: {formatMoney(row5Total)}
                                  </div>
                                  <div className="text-[10px] text-slate-600 font-mono-num tabular-nums">
                                    ÷ حق‌الزحمه روزانه: {formatMoney(specialWork?.dailyFee ?? slip.dailyWage)}
                                  </div>
                                  {specialWork?.hasValidCalculation ? (
                                    <span className="inline-block px-1.5 py-0.5 text-[10px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded font-mono-num tabular-nums">
                                      کارکرد رندشده: {toPersianDigits(specialWork.roundedWorkingDays)} روز
                                    </span>
                                  ) : (
                                    <span className="inline-block px-1.5 py-0.5 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded">
                                      حق‌الزحمه روزانه / پایه صفر است
                                    </span>
                                  )}
                                </div>
                              ) : isSoroush ? (
                                <div className="space-y-0.5">
                                  <span className="inline-block px-1.5 py-0.5 text-[10px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded">
                                    کارکرد کامل ماهانه ({toPersianDigits(periodDays)} روز)
                                  </span>
                                  <div className="text-[10px] text-slate-500 font-mono-num tabular-nums">
                                    جمع کل ردیف ۵/۶: ۰ · روزانه: {formatMoney(slip.dailyWage)}
                                  </div>
                                </div>
                              ) : (
                                <div className="w-36 space-y-1">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    dir="ltr"
                                    disabled={!canEnterSalaries}
                                    aria-label={`مبلغ حقوق ماهانه ${emp.fullName}`}
                                    value={
                                      ts.enteredSalary && ts.enteredSalary > 0
                                        ? String(ts.enteredSalary)
                                        : ''
                                    }
                                    onChange={(e) =>
                                      updateEnteredSalary(emp, e.target.value)
                                    }
                                    placeholder="از پرداخت حقوق یا دستی..."
                                    className="w-full px-1.5 py-1 text-xs border border-teal-300 rounded bg-teal-50/40 disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                                  />
                                  <div className="text-[10px] text-teal-800 font-mono-num tabular-nums truncate">
                                    {specialWork?.hasValidCalculation
                                      ? `رندشده: ${toPersianDigits(
                                          specialWork.roundedWorkingDays
                                        )} روز`
                                      : 'جمع کل حقوق خالی · ورود دستی'}
                                  </div>
                                </div>
                              )
                            ) : isDailyDivided || isManualMode ? (
                              <div className="w-28 space-y-1">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  dir="ltr"
                                  disabled={!canEnterSalaries}
                                  aria-label={`مبلغ حقوق ماهانه ${emp.fullName}`}
                                  value={
                                    ts.enteredSalary && ts.enteredSalary > 0
                                      ? String(ts.enteredSalary)
                                      : ''
                                  }
                                  onChange={(e) =>
                                    updateEnteredSalary(emp, e.target.value)
                                  }
                                  placeholder={
                                    isManualMode
                                      ? 'مبلغ توافقی...'
                                      : 'مبلغ محاسبه...'
                                  }
                                  className="w-full px-1.5 py-1 text-xs border border-teal-300 rounded bg-teal-50/40 disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                                />
                                <div className="text-[10px] text-teal-800 font-mono-num tabular-nums truncate">
                                  {isManualMode
                                    ? 'حالت تمام‌دستی'
                                    : soroushInfo.usedEnteredSalary
                                      ? hasWorkDays
                                        ? `محاسبه‌شده: ${toPersianDigits(
                                            soroushInfo.derivedWorkingDays
                                          )} روز`
                                        : 'بر اساس مبلغ واردشده'
                                      : SALARY_CALCULATION_MODE_SHORT_LABELS[
                                          salaryMode
                                        ]}
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-0.5">
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-medium text-slate-700 bg-slate-100 rounded">
                                  حقوق ثابت ماهانه
                                </span>
                                {isFixedMode && (
                                  <div className="text-[10px] text-slate-500 font-mono-num tabular-nums">
                                    پایه: {formatMoney(emp.baseMonthlySalary)}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="py-2 px-1 whitespace-nowrap">
                            <input
                              type="number"
                              min={0}
                              max={
                                isSpecialContract && specialWork?.hasValidCalculation
                                  ? Math.max(99, specialWork.roundedWorkingDays)
                                  : isDailyDivided && soroushInfo.usedEnteredSalary
                                    ? 99
                                    : periodDays
                              }
                              step={
                                !isSpecialContract &&
                                isDailyDivided &&
                                soroushInfo.usedEnteredSalary
                                  ? '0.01'
                                  : '1'
                              }
                              disabled={!canEnterSalaries || isWorkDaysLocked}
                              aria-label={`روز کارکرد ${emp.fullName}`}
                              value={displayedWorkingDays}
                              onChange={(e) =>
                                updateField(
                                  emp.id,
                                  'workingDays',
                                  Math.max(
                                    0,
                                    Math.min(periodDays, Number(e.target.value) || 0)
                                  )
                                )
                              }
                              className="w-14 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50 disabled:text-slate-700 disabled:font-semibold font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                            />
                            <div className="text-[10px] text-slate-500 font-mono-num tabular-nums mt-0.5">
                              {!hasWorkDays
                                ? 'موثر: ۰'
                                : isSpecialContract && specialWork?.hasValidCalculation
                                  ? `رند تقسیم · موثر: ${toPersianDigits(slip.effectiveDays)}`
                                  : isSoroush
                                    ? `کامل · موثر: ${toPersianDigits(slip.effectiveDays)}`
                                    : `موثر: ${toPersianDigits(slip.effectiveDays)}`}
                            </div>
                          </td>

                          <td className="py-2 px-1">
                            <input
                              type="number"
                              min={0}
                              max={periodDays}
                              disabled={!canEnterSalaries || isFixedMode}
                              aria-label={`روز غیبت ${emp.fullName}`}
                              value={ts.absentDays}
                              onChange={(e) =>
                                updateField(
                                  emp.id,
                                  'absentDays',
                                  Math.max(
                                    0,
                                    Math.min(periodDays, Number(e.target.value) || 0)
                                  )
                                )
                              }
                              className="w-12 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                            />
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <div className="text-xs font-semibold text-indigo-800 font-mono-num tabular-nums">
                              {formatMoney(dailyWorkedTotal)}
                            </div>
                            {slip.seniorityEarned > 0 && (
                              <div className="text-[10px] text-slate-500 font-mono-num tabular-nums">
                                سنوات کارکرد: {formatMoney(slip.seniorityEarned)}
                              </div>
                            )}
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <div className="text-xs font-semibold text-emerald-800 font-mono-num tabular-nums">
                              {formatMoney(specialOrStatutoryAllowancesTotal)}
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono-num tabular-nums space-y-0.5">
                              {specialOrStatutoryAllowancesTotal === 0 ? (
                                <span>بدون مزایای مشمول</span>
                              ) : (
                                <>
                                  {(slip.maritalEarned > 0 || slip.childEarned > 0) && (
                                    <div>
                                      {slip.maritalEarned > 0
                                        ? `عائله: ${formatMoney(slip.maritalEarned)}`
                                        : ''}
                                      {slip.maritalEarned > 0 && slip.childEarned > 0
                                        ? ' · '
                                        : ''}
                                      {slip.childEarned > 0
                                        ? `اولاد: ${formatMoney(slip.childEarned)}`
                                        : ''}
                                    </div>
                                  )}
                                  {slip.housingEarned +
                                    slip.foodEarned +
                                    slip.specialFixedAllowanceEarned >
                                    0 && (
                                    <div>
                                      مسکن/بن/سایر:{' '}
                                      {formatMoney(
                                        slip.housingEarned +
                                          slip.foodEarned +
                                          slip.specialFixedAllowanceEarned
                                      )}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                step={0.5}
                                disabled={!canEnterSalaries}
                                aria-label={`ساعت اضافه‌کاری ${emp.fullName}`}
                                value={ts.overtimeHours}
                                onChange={(e) =>
                                  updateField(
                                    emp.id,
                                    'overtimeHours',
                                    Math.max(0, Number(e.target.value) || 0)
                                  )
                                }
                                className="w-14 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                              />
                              <span className="text-xs font-semibold text-teal-800 font-mono-num tabular-nums">
                                {formatMoney(slip.overtimePay)}
                              </span>
                            </div>
                            <div
                              className="text-[10px] text-slate-500 font-mono-num tabular-nums mt-0.5"
                              title={OVERTIME_BASE_MODE_LABELS[overtimeMode]}
                            >
                              مبنای اضافه‌کار: {formatMoney(slip.overtimeBaseAmount)}
                            </div>
                          </td>

                          <td className="py-2 px-1">
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              disabled={!canEnterSalaries}
                              aria-label={`ساعت شیفت روز ${emp.fullName}`}
                              value={ts.dayShiftHours ?? 0}
                              onChange={(e) =>
                                updateField(
                                  emp.id,
                                  'dayShiftHours',
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              className="w-12 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                            />
                          </td>

                          <td className="py-2 px-1">
                            <input
                              type="number"
                              min={0}
                              step={100000}
                              disabled={!canEnterSalaries}
                              aria-label={`پاداش ${emp.fullName}`}
                              value={ts.bonus}
                              onChange={(e) =>
                                updateField(
                                  emp.id,
                                  'bonus',
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              className="w-20 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                            />
                          </td>

                          <td className="py-2 px-1">
                            <input
                              type="number"
                              min={0}
                              step={100000}
                              disabled={!canEnterSalaries}
                              aria-label={`مساعده ${emp.fullName}`}
                              value={ts.advancePayment}
                              onChange={(e) =>
                                updateField(
                                  emp.id,
                                  'advancePayment',
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              className="w-20 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                            />
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <div className="font-semibold text-teal-800 font-mono-num tabular-nums text-xs">
                              {formatMoney(slip.netPayable)}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono-num tabular-nums">
                              ناخالص: {formatMoney(slip.grossSalary)}
                            </div>
                          </td>

                          <td className="py-2 px-2 whitespace-nowrap text-left">
                            <button
                              type="button"
                              onClick={() => setDetailEmployeeId(emp.id)}
                              aria-label={`سایر مزایا و کسورات ${emp.fullName}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                            >
                              <SlidersHorizontal
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>سایر</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CollapsibleCard>

          {/* Extra Allowances / Deductions Detail Modal */}
          {detailEmployee && detailTimesheet && detailPayslip && (
            <div
              className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="detail-modal-title"
            >
              <div className="bg-white border border-slate-200 rounded-lg w-full max-w-xl shadow-lg overflow-hidden">
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
                  <div>
                    <h3
                      id="detail-modal-title"
                      className="text-base font-semibold text-slate-900"
                    >
                      سایر اطلاعات ماهانه — {detailEmployee.fullName}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      دوره {formatPeriodLabel(periodKey)} · نرخ روزانه:{' '}
                      {formatMoney(detailPayslip.dailyWage)} {settings.currency}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailEmployeeId(null)}
                    aria-label="بستن جزئیات"
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
                  >
                    <X className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>

                <div className="p-6 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="detail-mission"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        حق ماموریت ({settings.currency})
                      </label>
                      <input
                        id="detail-mission"
                        type="number"
                        min={0}
                        step={100000}
                        disabled={!canEnterSalaries}
                        value={detailTimesheet.missionAllowance}
                        onChange={(e) =>
                          updateField(
                            detailEmployee.id,
                            'missionAllowance',
                            Math.max(0, Number(e.target.value) || 0)
                          )
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="detail-other-allow"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        سایر مزایا و کارانه ({settings.currency})
                      </label>
                      <input
                        id="detail-other-allow"
                        type="number"
                        min={0}
                        step={100000}
                        disabled={!canEnterSalaries}
                        value={detailTimesheet.otherAllowances}
                        onChange={(e) =>
                          updateField(
                            detailEmployee.id,
                            'otherAllowances',
                            Math.max(0, Number(e.target.value) || 0)
                          )
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="detail-other-deduct"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        سایر کسورات / جریمه ({settings.currency})
                      </label>
                      <input
                        id="detail-other-deduct"
                        type="number"
                        min={0}
                        step={50000}
                        disabled={!canEnterSalaries}
                        value={detailTimesheet.otherDeductions}
                        onChange={(e) =>
                          updateField(
                            detailEmployee.id,
                            'otherDeductions',
                            Math.max(0, Number(e.target.value) || 0)
                          )
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="detail-note"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        توضیحات فیش حقوقی
                      </label>
                      <input
                        id="detail-note"
                        type="text"
                        disabled={!canEnterSalaries}
                        value={detailTimesheet.note}
                        onChange={(e) =>
                          updateField(detailEmployee.id, 'note', e.target.value)
                        }
                        placeholder="مثلاً پورسانت فروش"
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">حقوق پایه ثبت‌شده (مشخصات)</span>
                      <span className="font-semibold text-slate-900 font-mono-num tabular-nums">
                        {formatMoney(resolveEmployeeContractBaseSalary(detailEmployee))}{' '}
                        {settings.currency}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">کارکرد موثر / پایه سنوات</span>
                      <span className="font-semibold text-slate-900 font-mono-num tabular-nums">
                        {toPersianDigits(detailPayslip.effectiveDays)} روز ·{' '}
                        {formatMoney(
                          resolveEmployeeSeniority(detailEmployee, periodDays)
                            .monthlySeniority
                        )}{' '}
                        {settings.currency}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">مبلغ کارکرد روزانه (پایه)</span>
                      <span className="font-semibold text-indigo-800 font-mono-num tabular-nums">
                        {formatMoney(detailPayslip.baseSalaryEarned)}{' '}
                        {settings.currency}
                      </span>
                      {detailPayslip.seniorityEarned > 0 && (
                        <span className="text-[11px] text-slate-600 block font-mono-num tabular-nums mt-0.5">
                          پایه سنوات کارکرد: {formatMoney(detailPayslip.seniorityEarned)}{' '}
                          {settings.currency}
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-500 block">حق عائله‌مندی و اولاد</span>
                      <span className="font-semibold text-emerald-800 font-mono-num tabular-nums">
                        {formatMoney(detailPayslip.maritalEarned)} +{' '}
                        {formatMoney(detailPayslip.childEarned)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">مسکن، بن و سایر مزایا</span>
                      <span className="font-semibold text-emerald-800 font-mono-num tabular-nums">
                        {formatMoney(
                          detailPayslip.housingEarned +
                            detailPayslip.foodEarned +
                            detailPayslip.specialFixedAllowanceEarned
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">مبنای / مبلغ اضافه‌کار</span>
                      <span className="font-semibold text-teal-800 font-mono-num tabular-nums">
                        {formatMoney(detailPayslip.overtimePay)} (مبنا:{' '}
                        {formatMoney(detailPayslip.overtimeBaseAmount)})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">جمع ناخالص</span>
                      <span className="font-semibold text-slate-900 font-mono-num tabular-nums">
                        {formatMoney(detailPayslip.grossSalary)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">بیمه + مالیات + قسط وام</span>
                      <span className="font-semibold text-rose-700 font-mono-num tabular-nums">
                        {formatMoney(
                          detailPayslip.employeeInsurance +
                            detailPayslip.incomeTax +
                            detailPayslip.loanDeduction
                        )}
                      </span>
                    </div>
                    <div className="col-span-2 sm:col-span-3 pt-2 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-slate-600 font-medium">خالص پرداختی نهایی</span>
                      <span className="font-bold text-teal-800 font-mono-num tabular-nums text-sm">
                        {formatMoney(detailPayslip.netPayable)} {settings.currency}
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      onClick={() => setDetailEmployeeId(null)}
                      className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
                    >
                      بستن و تایید
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
    </div>
  );
};
