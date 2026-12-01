import type {
  Employee,
  ManualSalaryMode,
  ManualSalaryPayment,
} from '../types/payroll';
import {
  parseNumericInput,
  resolveManualSalaryUnitType,
  toEnglishDigits,
  toPersianDigits,
} from './payroll';

export interface ManualSalary2DraftRow {
  employeeId: string;
  amountInput: string;
  mode: ManualSalaryMode;
  unitType: string;
  description: string;
  hazardPay?: number;
  nonCalloutPay?: number;
  terminationDate?: string;
  secondSalaryBonus?: number;
  deduction1?: number;
  commuteAllowance?: number;
}

export interface ManualSalary2SplitPart {
  amount: number;
  mode?: ManualSalaryMode;
  unitType?: string;
  description?: string;
  hazardPay?: number;
  nonCalloutPay?: number;
  terminationDate?: string;
  secondSalaryBonus?: number;
  deduction1?: number;
  commuteAllowance?: number;
}

export interface ManualSalary2RowUpdate {
  employeeId: string;
  amount: number;
  mode: ManualSalaryMode;
  unitType?: string;
  description: string;
  hazardPay?: number;
  nonCalloutPay?: number;
  terminationDate?: string;
  secondSalaryBonus?: number;
  deduction1?: number;
  commuteAllowance?: number;
  splitPayments?: ManualSalary2SplitPart[];
}

export function getDefaultManualSalary2PaymentDate(periodKey: string): string {
  const [y, m] = periodKey.split('-');
  return `${y}/${m}/25`;
}

export function buildManualSalary2Drafts(
  employees: ReadonlyArray<Employee>,
  manualPayments: ReadonlyArray<ManualSalaryPayment>,
  periodKey: string,
  defaultMode: ManualSalaryMode = 'override'
): Record<string, ManualSalary2DraftRow> {
  const drafts: Record<string, ManualSalary2DraftRow> = {};

  for (const emp of employees) {
    const empPeriodPayments = manualPayments.filter(
      (p) =>
        p.employeeId === emp.id &&
        p.periodKey === periodKey &&
        Number.isFinite(p.amount) &&
        p.amount > 0
    );

    const totalAmount = empPeriodPayments.reduce(
      (sum, p) => sum + Math.round(p.amount),
      0
    );

    const resolvedMode: ManualSalaryMode =
      empPeriodPayments.length > 0
        ? empPeriodPayments.some((p) => p.mode === 'override')
          ? 'override'
          : empPeriodPayments[0].mode
        : defaultMode;

    const latestUnit = empPeriodPayments
      .map((p) => (p.unitType ?? p.workLocation ?? '').trim())
      .find((u) => u.length > 0);

    const descriptions = Array.from(
      new Set(
        empPeriodPayments
          .map((p) => p.description.trim())
          .filter((d) => d.length > 0)
      )
    );

    const sumField = (
      pick: (p: ManualSalaryPayment) => number | undefined
    ): number =>
      empPeriodPayments.reduce(
        (s, p) => s + Math.max(0, Math.round(Number(pick(p)) || 0)),
        0
      );

    const terminationDate = empPeriodPayments
      .map((p) => p.terminationDate?.trim() ?? '')
      .find((d) => d.length > 0);

    drafts[emp.id] = {
      employeeId: emp.id,
      amountInput: totalAmount > 0 ? String(totalAmount) : '',
      mode: resolvedMode,
      unitType: resolveManualSalaryUnitType(emp, latestUnit),
      description: descriptions.join(' / '),
      hazardPay: sumField((p) => p.hazardPay),
      nonCalloutPay: sumField((p) => p.nonCalloutPay),
      terminationDate: terminationDate ?? '',
      secondSalaryBonus: sumField((p) => p.secondSalaryBonus),
      deduction1: sumField((p) => p.deduction1),
      commuteAllowance: sumField((p) => p.commuteAllowance),
    };
  }

  return drafts;
}

export function hasManualSalary2DraftChanged(
  draft: ManualSalary2DraftRow | undefined,
  saved: ManualSalary2DraftRow | undefined
): boolean {
  if (!draft || !saved) return false;
  const draftAmount = parseNumericInput(draft.amountInput);
  const savedAmount = parseNumericInput(saved.amountInput);
  if (draftAmount !== savedAmount) return true;
  if (draftAmount > 0 && draft.mode !== saved.mode) return true;
  if (draftAmount > 0 && draft.unitType.trim() !== saved.unitType.trim()) {
    return true;
  }
  if (draftAmount > 0 && draft.description.trim() !== saved.description.trim()) {
    return true;
  }
  return false;
}

export function upsertManualPaymentsForPeriod(
  existingPayments: ReadonlyArray<ManualSalaryPayment>,
  periodKey: string,
  updates: ReadonlyArray<ManualSalary2RowUpdate>,
  paymentDate = getDefaultManualSalary2PaymentDate(periodKey)
): ManualSalaryPayment[] {
  if (updates.length === 0) {
    return [...existingPayments];
  }

  const updateMap = new Map<string, ManualSalary2RowUpdate>();
  for (const upd of updates) {
    updateMap.set(upd.employeeId, upd);
  }

  const preserved = existingPayments.filter(
    (p) => !(p.periodKey === periodKey && updateMap.has(p.employeeId))
  );

  const stamp = Date.now();
  const createdAt = toPersianDigits(toEnglishDigits(paymentDate));
  const cleanPayDate = toEnglishDigits(paymentDate.trim()) ||
    getDefaultManualSalary2PaymentDate(periodKey);

  const additions: ManualSalaryPayment[] = [];
  let idx = 0;
  for (const upd of updates) {
    const cleanTotalAmount = Math.max(0, Math.round(upd.amount));
    if (cleanTotalAmount <= 0) continue;

    if (upd.splitPayments && upd.splitPayments.length > 0) {
      for (const part of upd.splitPayments) {
        const partAmt = Math.max(0, Math.round(part.amount));
        if (partAmt <= 0) continue;
        const partMode = part.mode ?? upd.mode;
        const partUnit = (part.unitType ?? upd.unitType)?.trim() || undefined;
        const partDesc =
          (part.description ?? upd.description).trim() ||
          (partMode === 'override'
            ? 'حقوق دستی توافقی (جدول ۲)'
            : 'پرداخت حقوق دستی (جدول ۲)');
        additions.push({
          id: `mpay2-${stamp}-${idx}`,
          employeeId: upd.employeeId,
          periodKey,
          amount: partAmt,
          mode: partMode,
          paymentDate: cleanPayDate,
          description: partDesc,
          referenceCode: '',
          unitType: partUnit,
          workLocation: partUnit,
          hazardPay: part.hazardPay
            ? Math.max(0, Math.round(part.hazardPay))
            : undefined,
          nonCalloutPay: part.nonCalloutPay
            ? Math.max(0, Math.round(part.nonCalloutPay))
            : undefined,
          terminationDate: part.terminationDate?.trim() || undefined,
          secondSalaryBonus: part.secondSalaryBonus
            ? Math.max(0, Math.round(part.secondSalaryBonus))
            : undefined,
          deduction1: part.deduction1
            ? Math.max(0, Math.round(part.deduction1))
            : undefined,
          commuteAllowance: part.commuteAllowance
            ? Math.max(0, Math.round(part.commuteAllowance))
            : undefined,
          createdAt,
        });
        idx += 1;
      }
      continue;
    }

    additions.push({
      id: `mpay2-${stamp}-${idx}`,
      employeeId: upd.employeeId,
      periodKey,
      amount: cleanTotalAmount,
      mode: upd.mode,
      paymentDate: cleanPayDate,
      description:
        upd.description.trim() ||
        (upd.mode === 'override'
          ? 'حقوق دستی توافقی (جدول ۲)'
          : 'پرداخت حقوق دستی (جدول ۲)'),
      referenceCode: '',
      unitType: upd.unitType?.trim() || undefined,
      workLocation: upd.unitType?.trim() || undefined,
      hazardPay: upd.hazardPay ? Math.max(0, Math.round(upd.hazardPay)) : undefined,
      nonCalloutPay: upd.nonCalloutPay
        ? Math.max(0, Math.round(upd.nonCalloutPay))
        : undefined,
      terminationDate: upd.terminationDate?.trim() || undefined,
      secondSalaryBonus: upd.secondSalaryBonus
        ? Math.max(0, Math.round(upd.secondSalaryBonus))
        : undefined,
      deduction1: upd.deduction1 ? Math.max(0, Math.round(upd.deduction1)) : undefined,
      commuteAllowance: upd.commuteAllowance
        ? Math.max(0, Math.round(upd.commuteAllowance))
        : undefined,
      createdAt,
    });
    idx += 1;
  }

  return [...preserved, ...additions];
}

export function appendManualPaymentsForPeriod(
  existingPayments: ReadonlyArray<ManualSalaryPayment>,
  periodKey: string,
  updates: ReadonlyArray<ManualSalary2RowUpdate>,
  paymentDate = getDefaultManualSalary2PaymentDate(periodKey)
): ManualSalaryPayment[] {
  const validUpdates = updates.filter((u) => Math.max(0, Math.round(u.amount)) > 0);
  if (validUpdates.length === 0) {
    return [...existingPayments];
  }

  const stamp = Date.now();
  const cleanPayDate =
    toEnglishDigits(paymentDate.trim()) ||
    getDefaultManualSalary2PaymentDate(periodKey);
  const createdAt = toPersianDigits(cleanPayDate);

  const additions: ManualSalaryPayment[] = [];
  let idx = 0;

  for (const upd of validUpdates) {
    const cleanAmount = Math.max(0, Math.round(upd.amount));
    if (cleanAmount <= 0) continue;

    if (upd.splitPayments && upd.splitPayments.length > 0) {
      for (const part of upd.splitPayments) {
        const partAmt = Math.max(0, Math.round(part.amount));
        if (partAmt <= 0) continue;
        const partMode = part.mode ?? upd.mode;
        const partUnit = (part.unitType ?? upd.unitType)?.trim() || undefined;
        const partDesc =
          (part.description ?? upd.description).trim() ||
          (partMode === 'override'
            ? 'حقوق دستی توافقی (جدول ۲)'
            : 'پرداخت حقوق دستی (جدول ۲)');
        additions.push({
          id: `mpay2-${stamp}-${existingPayments.length + idx}-${idx}`,
          employeeId: upd.employeeId,
          periodKey,
          amount: partAmt,
          mode: partMode,
          paymentDate: cleanPayDate,
          description: partDesc,
          referenceCode: '',
          unitType: partUnit,
          workLocation: partUnit,
          hazardPay: part.hazardPay
            ? Math.max(0, Math.round(part.hazardPay))
            : undefined,
          nonCalloutPay: part.nonCalloutPay
            ? Math.max(0, Math.round(part.nonCalloutPay))
            : undefined,
          terminationDate: part.terminationDate?.trim() || undefined,
          secondSalaryBonus: part.secondSalaryBonus
            ? Math.max(0, Math.round(part.secondSalaryBonus))
            : undefined,
          deduction1: part.deduction1
            ? Math.max(0, Math.round(part.deduction1))
            : undefined,
          commuteAllowance: part.commuteAllowance
            ? Math.max(0, Math.round(part.commuteAllowance))
            : undefined,
          createdAt,
        });
        idx += 1;
      }
      continue;
    }

    const cleanUnit = upd.unitType?.trim() || undefined;
    additions.push({
      id: `mpay2-${stamp}-${existingPayments.length + idx}-${idx}`,
      employeeId: upd.employeeId,
      periodKey,
      amount: cleanAmount,
      mode: upd.mode,
      paymentDate: cleanPayDate,
      description:
        upd.description.trim() ||
        (upd.mode === 'override'
          ? 'حقوق دستی توافقی (جدول ۲)'
          : 'پرداخت حقوق دستی (جدول ۲)'),
      referenceCode: '',
      unitType: cleanUnit,
      workLocation: cleanUnit,
      hazardPay: upd.hazardPay ? Math.max(0, Math.round(upd.hazardPay)) : undefined,
      nonCalloutPay: upd.nonCalloutPay
        ? Math.max(0, Math.round(upd.nonCalloutPay))
        : undefined,
      terminationDate: upd.terminationDate?.trim() || undefined,
      secondSalaryBonus: upd.secondSalaryBonus
        ? Math.max(0, Math.round(upd.secondSalaryBonus))
        : undefined,
      deduction1: upd.deduction1 ? Math.max(0, Math.round(upd.deduction1)) : undefined,
      commuteAllowance: upd.commuteAllowance
        ? Math.max(0, Math.round(upd.commuteAllowance))
        : undefined,
      createdAt,
    });
    idx += 1;
  }

  return [...existingPayments, ...additions];
}

export function updateSingleManualPaymentById(
  existingPayments: ReadonlyArray<ManualSalaryPayment>,
  paymentId: string,
  patch: {
    amount: number;
    mode: ManualSalaryMode;
    unitType?: string;
    description: string;
  }
): ManualSalaryPayment[] {
  const cleanAmount = Math.max(0, Math.round(patch.amount));
  if (cleanAmount <= 0) {
    return existingPayments.filter((p) => p.id !== paymentId);
  }
  const cleanUnit = patch.unitType?.trim() || undefined;
  return existingPayments.map((p) => {
    if (p.id !== paymentId) return p;
    return {
      ...p,
      amount: cleanAmount,
      mode: patch.mode,
      unitType: cleanUnit,
      workLocation: cleanUnit,
      description:
        patch.description.trim() ||
        (patch.mode === 'override'
          ? 'حقوق دستی توافقی (جدول ۲)'
          : 'پرداخت حقوق دستی (جدول ۲)'),
    };
  });
}

export function deleteSingleManualPaymentById(
  existingPayments: ReadonlyArray<ManualSalaryPayment>,
  paymentId: string
): ManualSalaryPayment[] {
  return existingPayments.filter((p) => p.id !== paymentId);
}

