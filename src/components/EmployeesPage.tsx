import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  History,
  Lock,
  MapPin,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type {
  CurrencyUnit,
  Employee,
  EmployeeChangeAction,
  EmploymentType,
  Gender,
  MaritalStatus,
  OvertimeBaseMode,
  SalaryCalculationMode,
} from '../types/payroll';
import {
  ALL_EMPLOYMENT_TYPES,
  DEFAULT_ALLOWANCE_FLAGS,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_UNIT_OPTIONS,
  GENDER_LABELS,
  IRANIAN_BANKS,
  IRANIAN_PROVINCES,
  OVERTIME_BASE_MODE_LABELS,
  SALARY_CALCULATION_MODE_LABELS,
  SALARY_CALCULATION_MODE_SHORT_LABELS,
  SALARY_TIER_LABELS,
  composeEmployeeFullName,
  detectBankFromSheba,
  formatMoney,
  getEffectiveOvertimeBaseMode,
  getEffectiveSalaryMode,
  getEmploymentTypeLabel,
  getMonthFromPeriodKey,
  getPeriodDays,
  normalizeAllowanceFlags,
  normalizeCustomTierAmounts,
  normalizeManualSalaries,
  parseNumericInput,
  resolveEmployeeContractBaseSalary,
  resolveEmployeeNameParts,
  resolveEmployeeOvertimeBase,
  toEnglishDigits,
  toPersianDigits,
  validateEmployeeInput,
  type SalaryTierTuple,
  type ValidationErrors,
} from '../utils/payroll';
import { extractEmployeeDepartments } from '../utils/manualSalaryFilter';
import { filterEmployees } from '../utils/employeeFilter';
import { resolveStrictTierIndexFromLocation } from '../utils/tierExtraction';
import {
  EMPLOYEE_ALL_CUSTOM_EXPORT_FIELD_KEYS,
  EMPLOYEE_EXPORT_CATEGORY_LABELS,
  EMPLOYEE_EXPORT_FIELD_DEFS,
  EMPLOYEE_EXPORT_FIELD_MAP,
  EMPLOYEE_INPUT_EXPORT_FIELD_KEYS,
  downloadCustomEmployeesXlsx,
  downloadEmployeesXlsx,
  type EmployeeExportCategory,
  type EmployeeExportFieldKey,
} from '../utils/xlsxExport';
import {
  importEmployeesFromRows,
  parseSpreadsheetFile,
} from '../utils/xlsxImport';
import { CollapsibleCard } from './CollapsibleCard';
import { ContractDepartmentChecklist } from './ContractDepartmentChecklist';

interface EmployeesPageProps {
  employees: Employee[];
  currency: CurrencyUnit;
  periodKey?: string;
  isAdmin?: boolean;
  canManageEmployees: boolean;
  onAddEmployee: (emp: Omit<Employee, 'id'>) => void;
  onUpdateEmployee: (emp: Employee) => void;
  onToggleActive: (id: string) => void;
  onDeleteEmployee?: (id: string) => void;
  onDeleteAllEmployees?: () => void;
  onImportEmployeesBatch?: (nextEmployees: Employee[]) => void;
}

const EMPTY_FORM: Omit<Employee, 'id'> = {
  personnelCode: '',
  firstName: '',
  lastName: '',
  fullName: '',
  fatherName: '',
  gender: 'male',
  birthDate: '',
  birthPlace: '',
  birthCertificateNumber: '',
  nationalId: '',
  department: SALARY_TIER_LABELS[0],
  jobTitle: '',
  workLocation: SALARY_TIER_LABELS[0],
  serviceProvince: 'تهران',
  address: '',
  postalCode: '',
  homePhone: '',
  mobileNumber: '',
  workPhone: '',
  employmentType: 'employed',
  customContractTitle: '',
  salaryCalculationMode: 'daily-divided',
  allowanceFlags: { ...DEFAULT_ALLOWANCE_FLAGS },
  baseMonthlySalary: 0,
  contractBaseSalary: 0,
  seniorityAllowance: 0,
  dailyFee: 0,
  overtimeEligible: true,
  overtimeCalculationBase: 'base-plus-seniority',
  customOvertimeBase: 0,
  insuranceBaseCap: 0,
  manualSalaries: [0, 0, 0, 0, 0, 0, 0, 0],
  maritalStatus: 'single',
  childrenCount: 0,
  bankName: 'بانک ملی ایران',
  bankAccount: '',
  hireDate: '1405/01/01',
  isActive: true,
};

const MARITAL_LABELS: Record<MaritalStatus, string> = {
  single: 'مجرد',
  married: 'متاهل',
};

const CHANGE_ACTION_META: Record<
  EmployeeChangeAction,
  { label: string; badgeClass: string }
> = {
  created: {
    label: 'ثبت اولیه',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  updated: {
    label: 'ویرایش مشخصات',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  'status-changed': {
    label: 'تغییر وضعیت',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  'imported-excel': {
    label: 'ورود از اکسل',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  'salary-updated': {
    label: 'بروزرسانی حقوق',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
  },
};

const CUSTOM_UNIT_OPTION = '__custom__';

function buildPreservedTierData(
  salaryNum: number,
  workLocation: string,
  department: string,
  previous?: Pick<
    Employee,
    'baseMonthlySalary' | 'contractBaseSalary' | 'manualSalaries' | 'customTierAmounts'
  >
): {
  manualSalaries: SalaryTierTuple;
  customTierAmounts: Record<string, number>;
} {
  const prevContractBase = previous
    ? resolveEmployeeContractBaseSalary(previous)
    : undefined;
  const salaryUnchanged =
    Boolean(previous) &&
    (salaryNum === previous?.baseMonthlySalary || salaryNum === prevContractBase);

  if (salaryUnchanged && previous) {
    return {
      manualSalaries: normalizeManualSalaries(
        previous.manualSalaries,
        salaryNum,
        previous.customTierAmounts
      ),
      customTierAmounts: normalizeCustomTierAmounts(previous.customTierAmounts),
    };
  }

  if (salaryNum <= 0) {
    return {
      manualSalaries: [0, 0, 0, 0, 0, 0, 0, 0],
      customTierAmounts: {},
    };
  }

  const strictIdx = resolveStrictTierIndexFromLocation(
    workLocation.trim(),
    department.trim()
  );
  if (strictIdx !== null) {
    const nextTiers: SalaryTierTuple = [0, 0, 0, 0, 0, 0, 0, 0];
    nextTiers[strictIdx] = salaryNum;
    return {
      manualSalaries: nextTiers,
      customTierAmounts: {},
    };
  }

  const locTrimmed = workLocation.trim();
  const customUnit =
    (locTrimmed &&
    locTrimmed !== 'ستاد مرکزی تهران' &&
    locTrimmed !== 'ستاد مرکزی'
      ? locTrimmed
      : '') || department.trim();
  if (customUnit) {
    return {
      manualSalaries: [0, 0, 0, 0, 0, 0, 0, 0],
      customTierAmounts: { [customUnit]: salaryNum },
    };
  }

  return {
    manualSalaries: [salaryNum, 0, 0, 0, 0, 0, 0, 0],
    customTierAmounts: {},
  };
}

interface DepartmentUnitSelectProps {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (nextDepartment: string) => void;
}

const DepartmentUnitSelect: React.FC<DepartmentUnitSelectProps> = ({
  id,
  value,
  disabled = false,
  onChange,
}) => {
  const isKnownUnit = (SALARY_TIER_LABELS as ReadonlyArray<string>).includes(
    value.trim()
  );
  const [customMode, setCustomMode] = useState<boolean>(
    () => Boolean(value.trim()) && !isKnownUnit
  );

  useEffect(() => {
    const known = (SALARY_TIER_LABELS as ReadonlyArray<string>).includes(
      value.trim()
    );
    if (known) {
      setCustomMode(false);
    } else if (value.trim()) {
      setCustomMode(true);
    }
  }, [value]);

  const selectValue = customMode || (!isKnownUnit && value.trim())
    ? CUSTOM_UNIT_OPTION
    : isKnownUnit
      ? value.trim()
      : SALARY_TIER_LABELS[0];

  return (
    <div className="space-y-1.5">
      <select
        id={id}
        disabled={disabled}
        value={selectValue}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === CUSTOM_UNIT_OPTION) {
            setCustomMode(true);
            if (isKnownUnit) onChange('');
          } else {
            setCustomMode(false);
            onChange(picked);
          }
        }}
        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
      >
        {SALARY_TIER_LABELS.map((unit) => (
          <option key={unit} value={unit}>
            {unit}
          </option>
        ))}
        <option value={CUSTOM_UNIT_OPTION}>سایر (ورود دستی عنوان واحد)...</option>
      </select>

      {(customMode || (!isKnownUnit && value.trim())) && (
        <input
          type="text"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="نام واحد یا معاونت سفارشی..."
          aria-label="عنوان واحد خدمتی سفارشی"
          className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
        />
      )}
    </div>
  );
};

export const EmployeesPage: React.FC<EmployeesPageProps> = ({
  employees,
  currency,
  periodKey,
  isAdmin = false,
  canManageEmployees,
  onAddEmployee,
  onUpdateEmployee,
  onToggleActive,
  onDeleteEmployee,
  onDeleteAllEmployees,
  onImportEmployeesBatch,
}) => {
  const departments = useMemo(
    () => extractEmployeeDepartments(employees),
    [employees]
  );

  const [pendingDeleteEmployee, setPendingDeleteEmployee] =
    useState<Employee | null>(null);
  const [pendingDeleteAll, setPendingDeleteAll] = useState(false);
  const [deleteToast, setDeleteToast] = useState<string | null>(null);
  const [excelImportStatus, setExcelImportStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const employeesExcelInputRef = useRef<HTMLInputElement>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>(() =>
    extractEmployeeDepartments(employees)
  );
  const [selectedContracts, setSelectedContracts] = useState<EmploymentType[]>(
    () => [...ALL_EMPLOYMENT_TYPES]
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>(
    'all'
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

  const [selectedId, setSelectedId] = useState<string | null>(
    employees[0]?.id ?? null
  );

  // Card 2 Inspector state (مشخصات تکمیلی، قرارداد، حساب بانکی و سوابق)
  const [inspectorPersonnelCode, setInspectorPersonnelCode] = useState('');
  const [inspectorFirstName, setInspectorFirstName] = useState('');
  const [inspectorLastName, setInspectorLastName] = useState('');
  const [inspectorFatherName, setInspectorFatherName] = useState('');
  const [inspectorGender, setInspectorGender] = useState<Gender>('male');
  const [inspectorBirthDate, setInspectorBirthDate] = useState('');
  const [inspectorBirthPlace, setInspectorBirthPlace] = useState('');
  const [inspectorBirthCertNumber, setInspectorBirthCertNumber] = useState('');
  const [inspectorDepartment, setInspectorDepartment] = useState<string>(
    SALARY_TIER_LABELS[0]
  );
  const [inspectorEmploymentType, setInspectorEmploymentType] =
    useState<EmploymentType>('employed');
  const [inspectorCustomContract, setInspectorCustomContract] = useState('');
  const [inspectorWorkLocation, setInspectorWorkLocation] = useState('');
  const [inspectorServiceProvince, setInspectorServiceProvince] = useState('تهران');
  const [inspectorMobile, setInspectorMobile] = useState('');
  const [inspectorHomePhone, setInspectorHomePhone] = useState('');
  const [inspectorWorkPhone, setInspectorWorkPhone] = useState('');
  const [inspectorPostalCode, setInspectorPostalCode] = useState('');
  const [inspectorAddress, setInspectorAddress] = useState('');
  const [inspectorBankName, setInspectorBankName] = useState('بانک ملی ایران');
  const [inspectorBankAccount, setInspectorBankAccount] = useState('');
  const [inspectorNewAccountMode, setInspectorNewAccountMode] = useState(false);
  const [inspectorMaritalStatus, setInspectorMaritalStatus] =
    useState<MaritalStatus>('single');
  const [inspectorChildrenInput, setInspectorChildrenInput] = useState('0');
  const [inspectorErrors, setInspectorErrors] = useState<ValidationErrors>({});
  const [inspectorSaved, setInspectorSaved] = useState(false);

  // Custom Excel export builder state right inside Employee Management
  const [isCustomExportOpen, setIsCustomExportOpen] = useState(false);
  const [customExportKeys, setCustomExportKeys] = useState<EmployeeExportFieldKey[]>(
    () => [...EMPLOYEE_INPUT_EXPORT_FIELD_KEYS]
  );
  const [customExportIncludeRowIndex, setCustomExportIncludeRowIndex] = useState(true);
  const [customExportIncludeInactive, setCustomExportIncludeInactive] = useState(true);
  const [customExportOnlyFiltered, setCustomExportOnlyFiltered] = useState(false);

  // Card 3 Inline Add-Employee state (NO auto-generated personnelCode when omitted)
  const [addForm, setAddForm] = useState<Omit<Employee, 'id'>>(() => ({
    ...EMPTY_FORM,
    personnelCode: '',
    allowanceFlags: { ...DEFAULT_ALLOWANCE_FLAGS },
  }));
  const [addSalaryText, setAddSalaryText] = useState('0');
  const [addSeniorityText, setAddSeniorityText] = useState('0');
  const [addCustomOvertimeText, setAddCustomOvertimeText] = useState('0');
  const [addInsuranceCapText, setAddInsuranceCapText] = useState('0');
  const [addErrors, setAddErrors] = useState<ValidationErrors>({});
  const [addSuccessMsg, setAddSuccessMsg] = useState<string | null>(null);

  // Edit Modal state (for full identity edits from row button or inspector banner)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [formState, setFormState] = useState<Omit<Employee, 'id'>>(EMPTY_FORM);
  const [errors, setErrors] = useState<ValidationErrors>({});

  const selectedEmployee = useMemo(
    () => employees.find((e) => e.id === selectedId) ?? employees[0] ?? null,
    [employees, selectedId]
  );

  useEffect(() => {
    if (!selectedEmployee) return;
    const parts = resolveEmployeeNameParts(selectedEmployee);
    setInspectorPersonnelCode(selectedEmployee.personnelCode ?? '');
    setInspectorFirstName(parts.firstName);
    setInspectorLastName(parts.lastName);
    setInspectorFatherName(selectedEmployee.fatherName ?? '');
    setInspectorGender(selectedEmployee.gender === 'female' ? 'female' : 'male');
    setInspectorBirthDate(selectedEmployee.birthDate ?? '');
    setInspectorBirthPlace(selectedEmployee.birthPlace ?? '');
    setInspectorBirthCertNumber(selectedEmployee.birthCertificateNumber ?? '');
    setInspectorDepartment(selectedEmployee.department || SALARY_TIER_LABELS[0]);
    setInspectorEmploymentType(selectedEmployee.employmentType);
    setInspectorCustomContract(selectedEmployee.customContractTitle ?? '');
    setInspectorWorkLocation(selectedEmployee.workLocation);
    setInspectorServiceProvince(selectedEmployee.serviceProvince || 'تهران');
    setInspectorMobile(selectedEmployee.mobileNumber ?? '');
    setInspectorHomePhone(selectedEmployee.homePhone ?? '');
    setInspectorWorkPhone(selectedEmployee.workPhone ?? '');
    setInspectorPostalCode(selectedEmployee.postalCode ?? '');
    setInspectorAddress(selectedEmployee.address ?? '');
    setInspectorBankName(selectedEmployee.bankName || 'بانک ملی ایران');
    setInspectorBankAccount(selectedEmployee.bankAccount);
    setInspectorNewAccountMode(false);
    setInspectorMaritalStatus(selectedEmployee.maritalStatus);
    setInspectorChildrenInput(String(selectedEmployee.childrenCount));
    setInspectorErrors({});
    setInspectorSaved(false);
  }, [selectedEmployee]);

  const filteredEmployees = useMemo(
    () =>
      filterEmployees(employees, {
        searchQuery,
        selectedDepartments,
        selectedContracts,
        statusFilter,
      }),
    [employees, searchQuery, selectedDepartments, selectedContracts, statusFilter]
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      selectedDepartments.length < departments.length ||
      selectedContracts.length < ALL_EMPLOYMENT_TYPES.length ||
      statusFilter !== 'all'
  );

  const resetAllFilters = () => {
    setSearchQuery('');
    setSelectedDepartments(departments);
    setSelectedContracts([...ALL_EMPLOYMENT_TYPES]);
    setStatusFilter('all');
  };

  const activeCount = employees.filter((e) => e.isActive).length;
  const officialActiveCount = employees.filter(
    (e) =>
      e.isActive &&
      (e.employmentType === 'employed' || e.employmentType === 'retired')
  ).length;
  const contractActiveCount = Math.max(0, activeCount - officialActiveCount);

  const handleInspectorAccountChange = (val: string) => {
    setInspectorBankAccount(val);
    const detected = detectBankFromSheba(val);
    if (detected) {
      setInspectorBankName(detected);
    }
  };

  const handleInspectorSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee || !canManageEmployees) return;

    const childrenNum = parseNumericInput(inspectorChildrenInput);
    const cleanCode = toEnglishDigits(inspectorPersonnelCode.trim());
    const cleanFirst = inspectorFirstName.replace(/\s+/g, ' ').trim();
    const cleanLast = inspectorLastName.replace(/\s+/g, ' ').trim();
    const cleanDept = inspectorDepartment.trim();
    const cleanLoc = inspectorWorkLocation.trim();
    const cleanPostal = toEnglishDigits(
      inspectorPostalCode.replace(/[\s-]/g, '').trim()
    );
    const errs: ValidationErrors = {};

    if (!cleanFirst) {
      errs.firstName = 'نام الزامی است.';
    }
    if (!cleanLast) {
      errs.lastName = 'نام خانوادگی الزامی است.';
    }
    if (cleanCode) {
      const duplicateCode = employees.find(
        (emp) =>
          emp.id !== selectedEmployee.id &&
          toEnglishDigits(emp.personnelCode.trim()) === cleanCode
      );
      if (duplicateCode) {
        errs.personnelCode = 'این شماره کارمندی قبلاً برای کارمند دیگری ثبت شده است.';
      }
    }
    if (!cleanDept) {
      errs.department = 'نام دپارتمان یا واحد خدمتی الزامی است.';
    }
    if (!cleanLoc) {
      errs.workLocation = 'محل خدمت نمی‌تواند خالی باشد.';
    }
    if (cleanPostal && !/^\d{10}$/.test(cleanPostal)) {
      errs.postalCode = 'کد پستی در صورت وارد کردن باید ۱۰ رقم باشد.';
    }
    if (Object.keys(errs).length > 0) {
      setInspectorErrors(errs);
      return;
    }

    onUpdateEmployee({
      ...selectedEmployee,
      personnelCode: cleanCode,
      firstName: cleanFirst,
      lastName: cleanLast,
      fullName: composeEmployeeFullName(cleanFirst, cleanLast),
      fatherName: inspectorFatherName.trim(),
      gender: inspectorGender,
      birthDate: toEnglishDigits(inspectorBirthDate.trim()),
      birthPlace: inspectorBirthPlace.trim(),
      birthCertificateNumber: toEnglishDigits(inspectorBirthCertNumber.trim()),
      department: cleanDept,
      employmentType: inspectorEmploymentType,
      customContractTitle:
        inspectorEmploymentType === 'custom'
          ? inspectorCustomContract.trim()
          : '',
      workLocation: cleanLoc,
      serviceProvince: inspectorServiceProvince.trim() || 'تهران',
      address: inspectorAddress.trim(),
      postalCode: cleanPostal,
      homePhone: toEnglishDigits(inspectorHomePhone.trim()),
      mobileNumber: toEnglishDigits(inspectorMobile.trim()),
      workPhone: toEnglishDigits(inspectorWorkPhone.trim()),
      bankName: inspectorBankName,
      bankAccount: toEnglishDigits(inspectorBankAccount.trim()),
      maritalStatus: inspectorMaritalStatus,
      childrenCount: childrenNum,
    });
    setInspectorErrors({});
    setInspectorNewAccountMode(false);
    setInspectorSaved(true);
    window.setTimeout(() => setInspectorSaved(false), 2200);
  };

  const handleAddInlineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageEmployees) return;

    const parsedSalary = parseNumericInput(addSalaryText);
    const parsedSeniority = parseNumericInput(addSeniorityText);
    const parsedCustomOt = parseNumericInput(addCustomOvertimeText);
    const parsedInsCap = parseNumericInput(addInsuranceCapText);
    const cleanFirst = (addForm.firstName ?? '').replace(/\s+/g, ' ').trim();
    const cleanLast = (addForm.lastName ?? '').replace(/\s+/g, ' ').trim();
    const cleanDept = addForm.department.trim();
    const cleanWorkLoc = addForm.workLocation.trim() || cleanDept || 'ستاد مرکزی';
    const tierData = buildPreservedTierData(parsedSalary, cleanWorkLoc, cleanDept);

    const cleanedInput: Omit<Employee, 'id'> = {
      ...addForm,
      personnelCode: toEnglishDigits(addForm.personnelCode.trim()),
      firstName: cleanFirst,
      lastName: cleanLast,
      fullName: composeEmployeeFullName(cleanFirst, cleanLast, addForm.fullName),
      nationalId: toEnglishDigits(addForm.nationalId.trim()),
      fatherName: (addForm.fatherName ?? '').trim(),
      gender: addForm.gender === 'female' ? 'female' : 'male',
      birthDate: toEnglishDigits((addForm.birthDate ?? '').trim()),
      birthPlace: (addForm.birthPlace ?? '').trim(),
      birthCertificateNumber: toEnglishDigits(
        (addForm.birthCertificateNumber ?? '').trim()
      ),
      department: cleanDept,
      overtimeEligible: addForm.overtimeEligible !== false,
      jobTitle: addForm.jobTitle.trim(),
      workLocation: cleanWorkLoc,
      serviceProvince: (addForm.serviceProvince ?? '').trim() || 'تهران',
      address: (addForm.address ?? '').trim(),
      postalCode: toEnglishDigits(
        (addForm.postalCode ?? '').replace(/[\s-]/g, '').trim()
      ),
      homePhone: toEnglishDigits((addForm.homePhone ?? '').trim()),
      mobileNumber: toEnglishDigits(addForm.mobileNumber.trim()),
      workPhone: toEnglishDigits(addForm.workPhone.trim()),
      customContractTitle:
        addForm.employmentType === 'custom'
          ? (addForm.customContractTitle ?? '').trim()
          : '',
      salaryCalculationMode: addForm.salaryCalculationMode ?? 'daily-divided',
      allowanceFlags: normalizeAllowanceFlags(addForm.allowanceFlags),
      bankName: addForm.bankName.trim() || 'بانک ملی ایران',
      bankAccount: toEnglishDigits(addForm.bankAccount.trim()),
      baseMonthlySalary: parsedSalary,
      contractBaseSalary: parsedSalary,
      seniorityAllowance: parsedSeniority,
      overtimeCalculationBase: addForm.overtimeCalculationBase ?? 'base-plus-seniority',
      customOvertimeBase:
        addForm.overtimeCalculationBase === 'custom' ? parsedCustomOt : 0,
      insuranceBaseCap: parsedInsCap,
      manualSalaries: tierData.manualSalaries,
      customTierAmounts: tierData.customTierAmounts,
      hireDate: toEnglishDigits(addForm.hireDate.trim()) || '1405/01/01',
    };

    const validation = validateEmployeeInput(cleanedInput, employees);
    if (Object.keys(validation).length > 0) {
      setAddErrors(validation);
      return;
    }

    onAddEmployee(cleanedInput);
    setAddErrors({});
    setAddSuccessMsg(
      `کارمند «${cleanedInput.fullName}»${
        cleanedInput.personnelCode
          ? ` با شماره کارمندی ${toPersianDigits(cleanedInput.personnelCode)}`
          : ' (بدون شماره کارمندی — قابل ویرایش در کادر ۲)'
      } با موفقیت ثبت شد.`
    );
    window.setTimeout(() => setAddSuccessMsg(null), 4000);

    setAddForm({
      ...EMPTY_FORM,
      personnelCode: '',
      allowanceFlags: { ...DEFAULT_ALLOWANCE_FLAGS },
    });
    setAddSalaryText('0');
    setAddSeniorityText('0');
    setAddCustomOvertimeText('0');
    setAddInsuranceCapText('0');
  };

  const commitImportedEmployees = (
    nextEmployees: Employee[],
    createdCount: number,
    updatedCount: number,
    removedCount = 0
  ) => {
    if (onImportEmployeesBatch) {
      onImportEmployeesBatch(nextEmployees);
    } else {
      for (const emp of nextEmployees) {
        const exists = employees.some((ex) => ex.id === emp.id);
        if (exists) {
          onUpdateEmployee(emp);
        } else {
          const { id: _id, ...rest } = emp;
          onAddEmployee(rest);
        }
      }
    }

    const removedPart =
      removedCount > 0
        ? ` (${toPersianDigits(removedCount)} ردیف تکراری حذف شد)`
        : '';
    setExcelImportStatus({
      type: 'success',
      message: `ورود مشخصات کارمندان با موفقیت انجام شد: ${toPersianDigits(
        createdCount
      )} کارمند جدید و ${toPersianDigits(
        updatedCount
      )} کارمند بروزرسانی شد${removedPart}.`,
    });
    window.setTimeout(() => setExcelImportStatus(null), 6000);
  };

  const handleExportEmployeesExcel = () => {
    try {
      downloadEmployeesXlsx(employees, 'employees-profiles-rtl.xlsx');
      setExcelImportStatus({
        type: 'success',
        message: `فایل اکسل پرسنل (${toPersianDigits(
          employees.length
        )} نفر) ساخته شد و دانلود آغاز شد. اگر فایلی دانلود نشد، پنل پیش‌نمایش دانلود را مسدود کرده است؛ نسخه EXE/HTML را در ویندوز امتحان کنید.`,
      });
      window.setTimeout(() => setExcelImportStatus(null), 8000);
    } catch (err) {
      setExcelImportStatus({
        type: 'error',
        message: `خطا در ساخت خروجی اکسل: ${
          err instanceof Error ? err.message : 'خطای ناشناخته'
        }`,
      });
      window.setTimeout(() => setExcelImportStatus(null), 10000);
    }
  };

  const customExportSourceEmployees = useMemo(() => {
    const baseList = customExportOnlyFiltered ? filteredEmployees : employees;
    return customExportIncludeInactive
      ? baseList
      : baseList.filter((emp) => emp.isActive);
  }, [
    customExportOnlyFiltered,
    customExportIncludeInactive,
    filteredEmployees,
    employees,
  ]);

  const handleToggleCustomExportKey = (key: EmployeeExportFieldKey) => {
    setCustomExportKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleMoveCustomExportKey = (
    key: EmployeeExportFieldKey,
    direction: -1 | 1
  ) => {
    setCustomExportKeys((prev) => {
      const idx = prev.indexOf(key);
      if (idx < 0) return prev;
      const target = idx + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const customExportCtx = useMemo(
    () => ({
      periodKey,
      periodDays: periodKey ? getPeriodDays(getMonthFromPeriodKey(periodKey)) : 30,
    }),
    [periodKey]
  );

  const handleExportCustomExcel = () => {
    if (customExportKeys.length === 0 || customExportSourceEmployees.length === 0) {
      setExcelImportStatus({
        type: 'error',
        message:
          'برای خروجی گزارش‌ساز، ابتدا حداقل یک ستون و یک کارمند انتخاب کنید.',
      });
      window.setTimeout(() => setExcelImportStatus(null), 6000);
      return;
    }
    try {
      downloadCustomEmployeesXlsx(
        customExportSourceEmployees,
        customExportKeys,
        'employees-custom-report-rtl.xlsx',
        {
          includeRowIndex: customExportIncludeRowIndex,
          sheetName: 'CustomReport',
          periodKey,
        }
      );
      setExcelImportStatus({
        type: 'success',
        message: `فایل گزارش‌ساز با ${toPersianDigits(
          customExportKeys.length
        )} ستون و ${toPersianDigits(
          customExportSourceEmployees.length
        )} کارمند ساخته شد و دانلود آغاز شد. اگر فایلی دانلود نشد، پنل پیش‌نمایش دانلود را مسدود کرده است؛ نسخه EXE/HTML را در ویندوز امتحان کنید.`,
      });
      window.setTimeout(() => setExcelImportStatus(null), 8000);
    } catch (err) {
      setExcelImportStatus({
        type: 'error',
        message: `خطا در ساخت گزارش‌ساز اکسل: ${
          err instanceof Error ? err.message : 'خطای ناشناخته'
        }`,
      });
      window.setTimeout(() => setExcelImportStatus(null), 10000);
    }
  };

  const handleImportEmployeesExcel = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canManageEmployees) return;

    try {
      const rows = await parseSpreadsheetFile(file);
      const res = importEmployeesFromRows(rows, employees, {
        duplicateHandling: 'allow',
      });

      if (res.createdCount === 0 && res.updatedCount === 0) {
        setExcelImportStatus({
          type: 'error',
          message:
            'هیچ ردیف کارمند معتبری در فایل اکسل یافت نشد. لطفاً از فایل خروجی مشخصات کارمندان استفاده کنید.',
        });
        return;
      }

      commitImportedEmployees(
        res.updatedEmployees,
        res.createdCount,
        res.updatedCount
      );
    } catch {
      setExcelImportStatus({
        type: 'error',
        message:
          'خطا در خواندن فایل اکسل مشخصات کارمندان. لطفاً فایل .xlsx یا .csv معتبر انتخاب کنید.',
      });
    }
  };

  const focusDetailsForEmployee = (empId: string) => {
    setSelectedId(empId);
    const el = document.getElementById('employee-details-card');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const focusHistoryForEmployee = (empId: string) => {
    setSelectedId(empId);
    window.setTimeout(() => {
      const el =
        document.getElementById('employee-history-section') ??
        document.getElementById('employee-details-card');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  };

  const openEditModal = (emp: Employee) => {
    if (!canManageEmployees) return;
    setEditingEmployee(emp);
    const { id: _id, ...rest } = emp;
    const parts = resolveEmployeeNameParts(emp);
    setFormState({
      ...rest,
      firstName: parts.firstName,
      lastName: parts.lastName,
      fullName: composeEmployeeFullName(parts.firstName, parts.lastName, emp.fullName),
      fatherName: emp.fatherName ?? '',
      gender: emp.gender === 'female' ? 'female' : 'male',
      birthDate: emp.birthDate ?? '',
      birthPlace: emp.birthPlace ?? '',
      birthCertificateNumber: emp.birthCertificateNumber ?? '',
      serviceProvince: emp.serviceProvince || 'تهران',
      address: emp.address ?? '',
      postalCode: emp.postalCode ?? '',
      homePhone: emp.homePhone ?? '',
      customContractTitle: emp.customContractTitle ?? '',
      salaryCalculationMode: getEffectiveSalaryMode(emp),
      overtimeEligible: emp.overtimeEligible !== false,
      overtimeCalculationBase: getEffectiveOvertimeBaseMode(emp),
      customOvertimeBase: emp.customOvertimeBase ?? 0,
      allowanceFlags: normalizeAllowanceFlags(emp.allowanceFlags),
    });
    setErrors({});
    setIsModalOpen(true);
  };

  const handleModalBankAccountChange = (val: string) => {
    const detected = detectBankFromSheba(val);
    setFormState((s) => ({
      ...s,
      bankAccount: val,
      bankName: detected ?? s.bankName,
    }));
  };

  const handleSubmitModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageEmployees) return;
    const cleanFirst = (formState.firstName ?? '').replace(/\s+/g, ' ').trim();
    const cleanLast = (formState.lastName ?? '').replace(/\s+/g, ' ').trim();
    const cleanDept = formState.department.trim();
    const cleanWorkLoc = formState.workLocation.trim() || 'ستاد مرکزی';
    const preservedBaseSalary = editingEmployee
      ? editingEmployee.baseMonthlySalary
      : Math.max(0, Math.round(Number(formState.baseMonthlySalary) || 0));
    const preservedContractBase = editingEmployee
      ? resolveEmployeeContractBaseSalary(editingEmployee)
      : Math.max(0, Math.round(Number(formState.contractBaseSalary ?? formState.baseMonthlySalary) || 0));
    const tierData = buildPreservedTierData(
      preservedBaseSalary,
      cleanWorkLoc,
      cleanDept,
      editingEmployee ?? undefined
    );

    const cleanedInput: Omit<Employee, 'id'> = {
      ...formState,
      personnelCode: toEnglishDigits(formState.personnelCode.trim()),
      nationalId: toEnglishDigits(formState.nationalId.trim()),
      firstName: cleanFirst,
      lastName: cleanLast,
      fullName: composeEmployeeFullName(cleanFirst, cleanLast, formState.fullName),
      fatherName: (formState.fatherName ?? '').trim(),
      gender: formState.gender === 'female' ? 'female' : 'male',
      birthDate: toEnglishDigits((formState.birthDate ?? '').trim()),
      birthPlace: (formState.birthPlace ?? '').trim(),
      birthCertificateNumber: toEnglishDigits(
        (formState.birthCertificateNumber ?? '').trim()
      ),
      department: cleanDept,
      overtimeEligible: formState.overtimeEligible !== false,
      jobTitle: formState.jobTitle.trim(),
      workLocation: cleanWorkLoc,
      serviceProvince: (formState.serviceProvince ?? '').trim() || 'تهران',
      address: (formState.address ?? '').trim(),
      postalCode: toEnglishDigits(
        (formState.postalCode ?? '').replace(/[\s-]/g, '').trim()
      ),
      homePhone: toEnglishDigits((formState.homePhone ?? '').trim()),
      mobileNumber: toEnglishDigits(formState.mobileNumber.trim()),
      workPhone: toEnglishDigits(formState.workPhone.trim()),
      customContractTitle:
        formState.employmentType === 'custom'
          ? (formState.customContractTitle ?? '').trim()
          : '',
      salaryCalculationMode: formState.salaryCalculationMode ?? 'daily-divided',
      allowanceFlags: normalizeAllowanceFlags(formState.allowanceFlags),
      bankName: formState.bankName.trim() || 'بانک ملی ایران',
      bankAccount: toEnglishDigits(formState.bankAccount.trim()),
      baseMonthlySalary: preservedBaseSalary,
      contractBaseSalary: preservedContractBase,
      seniorityAllowance: editingEmployee
        ? Math.max(0, Math.round(Number(editingEmployee.seniorityAllowance) || 0))
        : Math.max(0, Math.round(Number(formState.seniorityAllowance) || 0)),
      dailyFee: editingEmployee
        ? Math.max(0, Math.round(Number(editingEmployee.dailyFee) || 0))
        : Math.max(0, Math.round(Number(formState.dailyFee) || 0)),
      overtimeCalculationBase:
        formState.overtimeCalculationBase ?? 'base-plus-seniority',
      customOvertimeBase:
        formState.overtimeCalculationBase === 'custom'
          ? Math.max(0, Math.round(Number(formState.customOvertimeBase) || 0))
          : 0,
      insuranceBaseCap: editingEmployee
        ? Math.max(0, Math.round(Number(editingEmployee.insuranceBaseCap) || 0))
        : Math.max(0, Math.round(Number(formState.insuranceBaseCap) || 0)),
      manualSalaries: tierData.manualSalaries,
      customTierAmounts: tierData.customTierAmounts,
      hireDate: toEnglishDigits(formState.hireDate.trim()),
    };

    const validation = validateEmployeeInput(
      cleanedInput,
      employees,
      editingEmployee?.id
    );
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      return;
    }

    if (editingEmployee) {
      onUpdateEmployee({
        id: editingEmployee.id,
        changeHistory: editingEmployee.changeHistory,
        ...cleanedInput,
      });
      setSelectedId(editingEmployee.id);
    } else {
      onAddEmployee(cleanedInput);
    }
    setIsModalOpen(false);
  };

  const formatShortAccount = (account: string): string => {
    if (!account) return 'ثبت نشده';
    if (account.length <= 16) return account;
    return `${account.slice(0, 6)}...${account.slice(-4)}`;
  };

  const addSalaryNum = parseNumericInput(addSalaryText);
  const addSeniorityNum = parseNumericInput(addSeniorityText);
  const addOvertimeBase = resolveEmployeeOvertimeBase({
    baseMonthlySalary: addSalaryNum,
    seniorityAllowance: addSeniorityNum,
    overtimeCalculationBase: addForm.overtimeCalculationBase ?? 'base-plus-seniority',
    customOvertimeBase: parseNumericInput(addCustomOvertimeText),
  });

  return (
    <div className="space-y-6">
      <datalist id="emp-work-location-options">
        {EMPLOYMENT_UNIT_OPTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
        <option value="ستاد مرکزی تهران" />
        <option value="شعبه غرب تهران" />
      </datalist>

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
          <p className="text-xs text-slate-500 font-medium">تعداد کل پرسنل</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
            {toPersianDigits(employees.length)}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({toPersianDigits(activeCount)} فعال)
            </span>
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
          <p className="text-xs text-slate-500 font-medium">واحدهای خدمتی فعال</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
            {toPersianDigits(departments.length)}{' '}
            <span className="text-xs font-normal text-slate-500">واحد سازمانی</span>
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
          <p className="text-xs text-slate-500 font-medium">
            ترکیب قرارداد پرسنل فعال
          </p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num tabular-nums">
            {toPersianDigits(officialActiveCount)}{' '}
            <span className="text-xs font-normal text-slate-500">رسمی/بازنشسته</span>
            <span className="mx-1.5 text-slate-300 text-base">/</span>
            {toPersianDigits(contractActiveCount)}{' '}
            <span className="text-xs font-normal text-slate-500">قراردادی</span>
          </p>
        </div>
      </div>

      {/* Side-by-Side Excel Import & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3.5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              aria-expanded={isCustomExportOpen}
              onClick={() => setIsCustomExportOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                isCustomExportOpen
                  ? 'bg-indigo-700 text-white border-indigo-700 hover:bg-indigo-800'
                  : 'bg-indigo-50 text-indigo-900 border-indigo-200 hover:bg-indigo-100'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              <span>گزارش‌ساز اکسل انتخابی</span>
            </button>
            <input
              ref={employeesExcelInputRef}
              type="file"
              accept=".xlsx,.csv,.tsv"
              onChange={handleImportEmployeesExcel}
              className="hidden"
              aria-label="فایل اکسل ورود مشخصات کارمندان"
            />
            <button
              type="button"
              disabled={!canManageEmployees}
              onClick={() => employeesExcelInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>ورود کارمندان از اکسل (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={employees.length === 0}
              onClick={handleExportEmployeesExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>خروجی اکسل کارمندان (.xlsx)</span>
            </button>
          </div>
          <span className="text-[11px] text-slate-500 leading-5">
            ورود و خروجی کامل پرسنل با بروزرسانی خودکار کارمندان تکراری (کد پرسنلی، کد ملی، حساب یا نام)
          </span>
        </div>

        {isCustomExportOpen && (
          <div
            id="employee-custom-export-panel"
            className="border-t border-indigo-200 bg-indigo-50/40 p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-indigo-950">
                  انتخاب آیتم‌های دلخواه برای خروجی اکسل مدیریت کارمندان
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  هر ستونی که نیاز دارید تیک بزنید، ترتیب ستون‌ها را تنظیم کنید و مستقیماً فایل اکسل دریافت کنید ({toPersianDigits(customExportKeys.length)} آیتم انتخاب شده).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCustomExportKeys([...EMPLOYEE_INPUT_EXPORT_FIELD_KEYS])}
                  className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-300 rounded transition-colors"
                >
                  قالب ۱۲ ستون ورودی
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCustomExportKeys([
                      'personnelCode',
                      'firstName',
                      'lastName',
                      'fatherName',
                      'gender',
                      'birthDate',
                      'birthPlace',
                      'nationalId',
                    ])
                  }
                  className="px-2.5 py-1 text-[11px] font-medium bg-white text-slate-700 hover:bg-slate-100 border border-slate-200 rounded transition-colors"
                >
                  مشخصات هویتی
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCustomExportKeys([
                      'personnelCode',
                      'firstName',
                      'lastName',
                      'mobileNumber',
                      'homePhone',
                      'workPhone',
                      'bankAccount',
                      'workLocation',
                      'serviceProvince',
                      'address',
                    ])
                  }
                  className="px-2.5 py-1 text-[11px] font-medium bg-white text-slate-700 hover:bg-slate-100 border border-slate-200 rounded transition-colors"
                >
                  تماس، حساب و محل خدمت
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCustomExportKeys([...EMPLOYEE_ALL_CUSTOM_EXPORT_FIELD_KEYS])
                  }
                  className="px-2.5 py-1 text-[11px] font-medium bg-white text-indigo-800 hover:bg-indigo-100 border border-indigo-200 rounded transition-colors"
                >
                  انتخاب همه (
                  {toPersianDigits(EMPLOYEE_ALL_CUSTOM_EXPORT_FIELD_KEYS.length)})
                </button>
                <button
                  type="button"
                  onClick={() => setCustomExportKeys([])}
                  className="px-2.5 py-1 text-[11px] font-medium bg-white text-rose-700 hover:bg-rose-50 border border-rose-200 rounded transition-colors"
                >
                  پاک کردن
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {(['input', 'identity', 'contact', 'salary'] as EmployeeExportCategory[]).map(
                (cat) => {
                  const fieldsInCat = EMPLOYEE_EXPORT_FIELD_DEFS.filter(
                    (f) => f.category === cat
                  );
                  return (
                    <div
                      key={cat}
                      className="bg-white border border-slate-200 rounded-md p-3 space-y-2"
                    >
                      <div className="text-[11px] font-bold text-slate-800 pb-1 border-b border-slate-100">
                        {EMPLOYEE_EXPORT_CATEGORY_LABELS[cat]}
                      </div>
                      <div className="space-y-1.5">
                        {fieldsInCat.map((field) => {
                          const checked = customExportKeys.includes(field.key);
                          return (
                            <label
                              key={field.key}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none hover:text-slate-950"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleCustomExportKey(field.key)}
                                className="w-3.5 h-3.5 accent-indigo-700 rounded"
                              />
                              <span>{field.header}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                }
              )}
            </div>

            {customExportKeys.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-700">
                  ترتیب ستون‌های خروجی ({toPersianDigits(customExportKeys.length)} ستون):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {customExportKeys.map((key, idx) => {
                    const def = EMPLOYEE_EXPORT_FIELD_MAP[key];
                    if (!def) return null;
                    return (
                      <div
                        key={key}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-indigo-50 text-indigo-950 border border-indigo-200 rounded-md"
                      >
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveCustomExportKey(key, -1)}
                          aria-label={`جابجایی ${def.header} به راست`}
                          className="p-0.5 text-indigo-700 hover:text-indigo-950 disabled:opacity-30"
                        >
                          <ChevronRight className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <span className="font-mono-num text-[10px] text-indigo-700">
                          {toPersianDigits(idx + 1)}.
                        </span>
                        <span className="font-medium">{def.header}</span>
                        <button
                          type="button"
                          disabled={idx === customExportKeys.length - 1}
                          onClick={() => handleMoveCustomExportKey(key, 1)}
                          aria-label={`جابجایی ${def.header} به چپ`}
                          className="p-0.5 text-indigo-700 hover:text-indigo-950 disabled:opacity-30"
                        >
                          <ChevronLeft className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleCustomExportKey(key)}
                          aria-label={`حذف ${def.header}`}
                          className="p-0.5 text-rose-600 hover:text-rose-900"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customExportIncludeRowIndex}
                    onChange={(e) => setCustomExportIncludeRowIndex(e.target.checked)}
                    className="w-3.5 h-3.5 accent-indigo-700 rounded"
                  />
                  <span>افزودن ستون ردیف</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customExportIncludeInactive}
                    onChange={(e) => setCustomExportIncludeInactive(e.target.checked)}
                    className="w-3.5 h-3.5 accent-indigo-700 rounded"
                  />
                  <span>شامل کارمندان غیرفعال</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customExportOnlyFiltered}
                    onChange={(e) => setCustomExportOnlyFiltered(e.target.checked)}
                    className="w-3.5 h-3.5 accent-indigo-700 rounded"
                  />
                  <span>فقط نتیجه فیلتر فعلی</span>
                </label>
              </div>

              <button
                type="button"
                disabled={
                  customExportKeys.length === 0 ||
                  customExportSourceEmployees.length === 0
                }
                onClick={handleExportCustomExcel}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>
                  خروجی اکسل آیتم‌های انتخابی ({toPersianDigits(customExportSourceEmployees.length)} نفر)
                </span>
              </button>
            </div>

            {customExportKeys.length > 0 && customExportSourceEmployees.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
                <div className="px-3 py-1.5 text-[11px] font-medium text-slate-500 border-b border-slate-100 bg-slate-50">
                  پیش‌نمایش ستون‌های انتخابی (حداکثر ۳ ردیف اول)
                </div>
                <table className="w-full text-right border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-600">
                      {customExportIncludeRowIndex && (
                        <th className="py-1.5 px-2.5 whitespace-nowrap">ردیف</th>
                      )}
                      {customExportKeys.map((key) => (
                        <th key={key} className="py-1.5 px-2.5 whitespace-nowrap">
                          {EMPLOYEE_EXPORT_FIELD_MAP[key]?.header ?? key}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {customExportSourceEmployees.slice(0, 3).map((emp, rowIdx) => (
                      <tr key={emp.id}>
                        {customExportIncludeRowIndex && (
                          <td className="py-1.5 px-2.5 font-mono-num tabular-nums text-slate-500">
                            {toPersianDigits(rowIdx + 1)}
                          </td>
                        )}
                        {customExportKeys.map((key) => {
                          const def = EMPLOYEE_EXPORT_FIELD_MAP[key];
                          const rawVal = def ? def.getValue(emp, customExportCtx) : '';
                          return (
                            <td
                              key={key}
                              className="py-1.5 px-2.5 whitespace-nowrap text-slate-800 font-mono-num"
                            >
                              {typeof rawVal === 'number'
                                ? formatMoney(rawVal)
                                : rawVal !== ''
                                  ? String(rawVal)
                                  : '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* منطقه خطر: حذف کلی پرسنل — فقط مدیر سیستم */}
      {isAdmin && onDeleteAllEmployees && employees.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold text-rose-900">
              حذف کلی پرسنل (فقط مدیر سیستم)
            </h3>
            <p className="text-[11px] text-rose-700/90 mt-0.5 leading-5">
              با این عمل همه پرسنل به‌همراه کارکردها، وام‌ها و پرداخت‌های دستی
              آن‌ها حذف می‌شوند و قابل بازگشت نیستند؛ سپس می‌توانید فایل اکسل
              جدید را وارد کنید.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPendingDeleteAll(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 border border-rose-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              حذف کلی پرسنل ({toPersianDigits(employees.length)} نفر)
            </span>
          </button>
        </div>
      )}

      {excelImportStatus && (
        <div
          role={excelImportStatus.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2.5 text-xs rounded-md border flex items-center justify-between gap-2 ${
            excelImportStatus.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{excelImportStatus.message}</span>
          <button
            type="button"
            onClick={() => setExcelImportStatus(null)}
            aria-label="بستن اعلان"
            className="p-0.5 hover:opacity-75"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* CARD 1 (Teal): جستجو و فهرست کارمندان */}
      <CollapsibleCard
        id="employees-list-card"
        accent="teal"
        title="۱. جستجو و فهرست کارمندان"
        subtitle={`نمایش ${toPersianDigits(filteredEmployees.length)} از ${toPersianDigits(
          employees.length
        )} کارمند · با کلیک بر روی هر ردیف، مشخصات تکمیلی آن در کادر دوم نمایش داده می‌شود`}
        badge={
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 rounded">
            <Users className="w-3 h-3" aria-hidden="true" />
            <span>{toPersianDigits(filteredEmployees.length)} نفر</span>
          </span>
        }
        defaultOpen={true}
        resizable={false}
      >
        <div className="p-4 border-b border-slate-200 flex flex-col gap-3 bg-white">
          <ContractDepartmentChecklist
            departments={departments}
            selectedDepartments={selectedDepartments}
            selectedContracts={selectedContracts}
            onChangeDepartments={setSelectedDepartments}
            onChangeContracts={setSelectedContracts}
            idPrefix="emp-list"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex items-center gap-1 p-1 bg-slate-100 rounded-md"
              role="group"
              aria-label="فیلتر وضعیت پرسنل"
            >
              {(
                [
                  { key: 'all', label: 'همه' },
                  { key: 'active', label: 'فعال' },
                  { key: 'inactive', label: 'غیرفعال' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStatusFilter(item.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === item.key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-[11px] font-medium text-teal-700 hover:text-teal-900 hover:underline whitespace-nowrap"
              >
                بازنشانی فیلترها
              </button>
            )}
          </div>

          <div>
            <label
              htmlFor="emp-search"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              جستجوی متنی (نام، نام خانوادگی یا کد پرسنلی)
            </label>
            <div className="relative max-w-xl">
              <Search
                className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="emp-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="نام، نام خانوادگی یا کد پرسنلی را وارد کنید (مثلاً کریمی یا ۱۰۰۲)..."
                className="w-full pr-9 pl-8 py-2 text-sm border border-slate-300 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 transition-colors"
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
          </div>
        </div>

        {filteredEmployees.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">
              {employees.length === 0
                ? 'هنوز کارمندی ثبت نشده است.'
                : 'کارمندی با این مشخصات یافت نشد.'}
            </p>
            {hasActiveFilters && employees.length > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors"
              >
                نمایش همه کارمندان
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-2 whitespace-nowrap">شماره کارمندی</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">نام</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">نام خانوادگی</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">واحد و محل خدمت</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">بانک و شماره حساب</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">نوع قرارداد</th>
                  <th className="py-2.5 px-2 whitespace-nowrap">وضعیت</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredEmployees.map((emp) => {
                  const isSelected = selectedEmployee?.id === emp.id;
                  const salaryMode = getEffectiveSalaryMode(emp);
                  const nameParts = resolveEmployeeNameParts(emp);
                  return (
                    <tr
                      key={emp.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50/70'
                      } ${emp.isActive ? '' : 'opacity-65'}`}
                    >
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => focusDetailsForEmployee(emp.id)}
                          className="text-right font-mono-num tabular-nums"
                        >
                          {emp.personnelCode.trim() ? (
                            <span className="inline-block px-2 py-0.5 text-xs font-semibold text-teal-900 bg-teal-50 border border-teal-200 rounded">
                              {toPersianDigits(emp.personnelCode)}
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 text-[11px] font-medium text-slate-500 bg-slate-100 border border-slate-200 rounded">
                              بدون شماره
                            </span>
                          )}
                        </button>
                      </td>

                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => focusDetailsForEmployee(emp.id)}
                          aria-label={`مشخصات تکمیلی کارمند ${emp.fullName}`}
                          className="text-right group"
                        >
                          <div className="text-sm font-semibold text-slate-900 group-hover:text-teal-700 transition-colors">
                            {nameParts.firstName || emp.fullName}
                          </div>
                          {(emp.fatherName || emp.nationalId.trim()) && (
                            <div className="text-[11px] text-slate-500 font-mono-num tabular-nums mt-0.5">
                              {emp.fatherName ? `فرزند ${emp.fatherName}` : ''}
                              {emp.fatherName && emp.nationalId.trim() ? ' · ' : ''}
                              {emp.nationalId.trim()
                                ? toPersianDigits(emp.nationalId)
                                : ''}
                            </div>
                          )}
                        </button>
                      </td>

                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => focusDetailsForEmployee(emp.id)}
                          className="text-right group"
                        >
                          <div className="text-sm font-semibold text-slate-900 group-hover:text-teal-700 transition-colors">
                            {nameParts.lastName || '—'}
                          </div>
                          {(emp.birthPlace || emp.mobileNumber) && (
                            <div className="text-[10px] text-slate-500 font-mono-num tabular-nums mt-0.5">
                              {emp.birthPlace ? `${emp.birthPlace}` : ''}
                              {emp.birthPlace && emp.mobileNumber ? ' · ' : ''}
                              {emp.mobileNumber ? (
                                <span dir="ltr">
                                  {toPersianDigits(emp.mobileNumber)}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </button>
                        {(emp.changeHistory?.length ?? 0) > 0 && (() => {
                          const latestRec = emp.changeHistory![0];
                          const firstDiff = latestRec?.changes?.[0];
                          return (
                            <div className="mt-1">
                              <button
                                type="button"
                                onClick={() => focusHistoryForEmployee(emp.id)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded transition-colors"
                                title={
                                  firstDiff
                                    ? `آخرین تغییر (${firstDiff.fieldLabel}): قبلی ${firstDiff.oldValue} ← جدید ${firstDiff.newValue}`
                                    : latestRec.summary
                                }
                              >
                                <History className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {toPersianDigits(emp.changeHistory!.length)} تغییر ·{' '}
                                  {firstDiff
                                    ? `${firstDiff.fieldLabel}: ${firstDiff.oldValue} ← ${firstDiff.newValue}`
                                    : latestRec.summary}
                                </span>
                              </button>
                            </div>
                          );
                        })()}
                      </td>

                      <td className="py-2.5 px-2">
                        <div className="text-xs font-medium text-slate-800">
                          {emp.department}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 inline-flex items-center gap-1">
                          <Building2
                            className="w-3 h-3 text-slate-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            {emp.workLocation || 'ستاد مرکزی'} · مرکز: {emp.serviceProvince || 'تهران'}
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <div className="text-xs font-medium text-slate-800">
                          {emp.bankName || 'نامشخص'}
                        </div>
                        <div
                          className="text-[11px] text-slate-500 font-mono-num tabular-nums mt-0.5"
                          dir="ltr"
                          title={emp.bankAccount}
                        >
                          {formatShortAccount(emp.bankAccount)}
                        </div>
                      </td>

                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <div>
                          <span className="inline-block px-2 py-0.5 text-[11px] font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded">
                            {getEmploymentTypeLabel(
                              emp.employmentType,
                              emp.customContractTitle
                            )}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-1">
                          {MARITAL_LABELS[emp.maritalStatus]}
                          <span
                            className="mx-1 text-slate-300"
                            aria-hidden="true"
                          >
                            ·
                          </span>
                          <span className="text-teal-800">
                            {SALARY_CALCULATION_MODE_SHORT_LABELS[salaryMode]}
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={!canManageEmployees}
                          onClick={() => onToggleActive(emp.id)}
                          className={`inline-flex items-center gap-1 text-xs font-medium disabled:opacity-60 disabled:cursor-not-allowed ${
                            emp.isActive ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {emp.isActive ? (
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{emp.isActive ? 'فعال' : 'غیرفعال'}</span>
                        </button>
                      </td>

                      <td className="py-2.5 px-2.5 whitespace-nowrap text-left">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => focusDetailsForEmployee(emp.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded transition-colors"
                          >
                            <UserCog className="w-3 h-3" aria-hidden="true" />
                            <span>مشخصات</span>
                          </button>
                          <button
                            type="button"
                            disabled={!canManageEmployees}
                            onClick={() => openEditModal(emp)}
                            aria-label={`ویرایش ${emp.fullName}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-teal-800 bg-slate-100 hover:bg-teal-50 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors"
                          >
                            <Edit3 className="w-3 h-3" aria-hidden="true" />
                            <span>ویرایش</span>
                          </button>
                          {isAdmin && onDeleteEmployee ? (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteEmployee(emp)}
                              aria-label={`حذف کارمند ${emp.fullName}`}
                              title="حذف کامل کارمند و سوابق مرتبط (دسترسی مدیر سیستم)"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              <span>حذف</span>
                            </button>
                          ) : (
                            <span
                              title="امکان حذف پرسنل فقط در اختیار مدیر سیستم است"
                              className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded"
                            >
                              <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                              <span>فقط مدیر</span>
                            </span>
                          )}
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

      {/* CARD 2 (Indigo): مشخصات تکمیلی، قرارداد، حساب بانکی و سوابق کارمند */}
      <CollapsibleCard
        id="employee-details-card"
        accent="indigo"
        title="۲. مشخصات تکمیلی، قرارداد، حساب بانکی و سوابق کارمند"
        subtitle="ویرایش دپارتمان، نوع قرارداد، محل خدمت، اطلاعات تماس، حساب بانکی، تاهل و مشاهده سوابق تغییرات کارمند"
        defaultOpen={true}
        resizable={false}
        headerActions={
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="details-emp-switcher"
              className="text-xs text-slate-600 whitespace-nowrap"
            >
              انتخاب کارمند:
            </label>
            <select
              id="details-emp-switcher"
              value={selectedEmployee?.id ?? ''}
              onChange={(e) => setSelectedId(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-indigo-200 rounded-md bg-white text-slate-800 focus:outline-none focus:border-indigo-600"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} (
                  {emp.personnelCode.trim()
                    ? `شماره کارمندی ${toPersianDigits(emp.personnelCode)}`
                    : 'بدون شماره کارمندی'}
                  )
                </option>
              ))}
            </select>
          </div>
        }
      >
        {!selectedEmployee ? (
          <div className="p-8 text-center text-xs text-slate-500">
            کارمندی برای نمایش انتخاب نشده است.
          </div>
        ) : (
          <form
            onSubmit={handleInspectorSave}
            className="p-5 space-y-5"
            noValidate
          >
            {/* Selected Employee Identity Banner */}
            <div className="p-4 bg-indigo-50/60 border border-indigo-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-base font-bold text-slate-900">
                  {selectedEmployee.fullName}
                  {selectedEmployee.fatherName ? (
                    <span className="text-xs font-medium text-slate-600 mr-2">
                      (فرزند {selectedEmployee.fatherName})
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-slate-600 mt-0.5 font-mono-num tabular-nums">
                  {selectedEmployee.personnelCode.trim()
                    ? `شماره کارمندی ${toPersianDigits(selectedEmployee.personnelCode)}`
                    : 'بدون شماره کارمندی'}
                  {selectedEmployee.birthCertificateNumber?.trim()
                    ? ` · شناسنامه ${toPersianDigits(selectedEmployee.birthCertificateNumber)}`
                    : ''}
                  {selectedEmployee.nationalId.trim()
                    ? ` · کد ملی ${toPersianDigits(selectedEmployee.nationalId)}`
                    : ''}{' '}
                  · جنسیت:{' '}
                  {GENDER_LABELS[selectedEmployee.gender === 'female' ? 'female' : 'male']}
                  {selectedEmployee.birthDate
                    ? ` · تولد ${toPersianDigits(selectedEmployee.birthDate)}`
                    : ''}
                  {selectedEmployee.birthPlace
                    ? ` (${selectedEmployee.birthPlace})`
                    : ''}{' '}
                  · {selectedEmployee.department}
                  {selectedEmployee.jobTitle ? ` · ${selectedEmployee.jobTitle}` : ''} · مرکز:{' '}
                  {selectedEmployee.serviceProvince || 'تهران'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-xs font-medium px-2.5 py-1 rounded border whitespace-nowrap ${
                    selectedEmployee.isActive
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                      : 'text-slate-700 bg-slate-100 border-slate-300'
                  }`}
                >
                  {selectedEmployee.isActive ? 'فعال' : 'غیرفعال (حقوق پنهان)'}
                </span>
                <span className="text-xs font-medium text-indigo-800 bg-white border border-indigo-200 px-2.5 py-1 rounded whitespace-nowrap">
                  {getEmploymentTypeLabel(
                    selectedEmployee.employmentType,
                    selectedEmployee.customContractTitle
                  )}
                </span>
                <button
                  type="button"
                  disabled={!canManageEmployees}
                  onClick={() => openEditModal(selectedEmployee)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-40 rounded transition-colors"
                >
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ویرایش هویتی و کامل</span>
                </button>
                {isAdmin && onDeleteEmployee && (
                  <button
                    type="button"
                    onClick={() => setPendingDeleteEmployee(selectedEmployee)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>حذف کارمند</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <CollapsibleCard
                  title="الف) مشخصات فردی، محل خدمت (مرکز/استان) و تماس"
                  defaultOpen={true}
                  resizable={false}
                  bodyClassName="p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label
                        htmlFor="inspector-personnel-code"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        شماره کارمندی (اختیاری)
                      </label>
                      <input
                        id="inspector-personnel-code"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorPersonnelCode}
                        onChange={(e) => setInspectorPersonnelCode(e.target.value)}
                        placeholder="خالی در صورت نداشتن"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                      {inspectorErrors.personnelCode && (
                        <p className="mt-1 text-xs text-rose-600">
                          {inspectorErrors.personnelCode}
                        </p>
                      )}
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-first-name"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        نام *
                      </label>
                      <input
                        id="inspector-first-name"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorFirstName}
                        onChange={(e) => setInspectorFirstName(e.target.value)}
                        placeholder="مثلاً سارا"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                      {inspectorErrors.firstName && (
                        <p className="mt-1 text-xs text-rose-600">
                          {inspectorErrors.firstName}
                        </p>
                      )}
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-last-name"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        نام خانوادگی *
                      </label>
                      <input
                        id="inspector-last-name"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorLastName}
                        onChange={(e) => setInspectorLastName(e.target.value)}
                        placeholder="مثلاً محمدی"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                      {inspectorErrors.lastName && (
                        <p className="mt-1 text-xs text-rose-600">
                          {inspectorErrors.lastName}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    <div>
                      <label
                        htmlFor="inspector-father-name"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        نام پدر
                      </label>
                      <input
                        id="inspector-father-name"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorFatherName}
                        onChange={(e) => setInspectorFatherName(e.target.value)}
                        placeholder="مثلاً محمد"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-birth-cert"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        شماره شناسنامه
                      </label>
                      <input
                        id="inspector-birth-cert"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorBirthCertNumber}
                        onChange={(e) => setInspectorBirthCertNumber(e.target.value)}
                        placeholder="1234"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-gender"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        جنسیت
                      </label>
                      <select
                        id="inspector-gender"
                        disabled={!canManageEmployees}
                        value={inspectorGender}
                        onChange={(e) =>
                          setInspectorGender(e.target.value as Gender)
                        }
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      >
                        <option value="male">مرد</option>
                        <option value="female">زن</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-birth-date"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        تاریخ تولد
                      </label>
                      <input
                        id="inspector-birth-date"
                        type="text"
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorBirthDate}
                        onChange={(e) => setInspectorBirthDate(e.target.value)}
                        placeholder="1368/04/15"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-birth-place"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        محل تولد
                      </label>
                      <input
                        id="inspector-birth-place"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorBirthPlace}
                        onChange={(e) => setInspectorBirthPlace(e.target.value)}
                        placeholder="مثلاً تهران"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="inspector-department"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      دپارتمان / واحد خدمتی (واحدهای سازمانی)
                    </label>
                    <DepartmentUnitSelect
                      id="inspector-department"
                      disabled={!canManageEmployees}
                      value={inspectorDepartment}
                      onChange={setInspectorDepartment}
                    />
                    {inspectorErrors.department && (
                      <p className="mt-1 text-xs text-rose-600">
                        {inspectorErrors.department}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="inspector-employment-type"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      نوع قرارداد
                    </label>
                    <select
                      id="inspector-employment-type"
                      disabled={!canManageEmployees}
                      value={inspectorEmploymentType}
                      onChange={(e) =>
                        setInspectorEmploymentType(
                          e.target.value as EmploymentType
                        )
                      }
                      className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    >
                      {(
                        Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]
                      ).map((key) => (
                        <option key={key} value={key}>
                          {EMPLOYMENT_TYPE_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {inspectorEmploymentType === 'custom' && (
                    <div>
                      <label
                        htmlFor="inspector-custom-contract"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        عنوان قرارداد سفارشی
                      </label>
                      <input
                        id="inspector-custom-contract"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorCustomContract}
                        onChange={(e) =>
                          setInspectorCustomContract(e.target.value)
                        }
                        placeholder="مثلاً پروژه‌ای تولید صدا"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="inspector-work-location"
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1"
                      >
                        <MapPin
                          className="w-3.5 h-3.5 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>محل خدمت</span>
                      </label>
                      <input
                        id="inspector-work-location"
                        type="text"
                        list="emp-work-location-options"
                        disabled={!canManageEmployees}
                        value={inspectorWorkLocation}
                        onChange={(e) => setInspectorWorkLocation(e.target.value)}
                        placeholder="مثلاً تولید صدا، خبر، ستاد مرکزی..."
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                      {inspectorErrors.workLocation && (
                        <p className="mt-1 text-xs text-rose-600">
                          {inspectorErrors.workLocation}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="inspector-service-province"
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1"
                      >
                        <Building2
                          className="w-3.5 h-3.5 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>محل خدمت مرکز (استان)</span>
                      </label>
                      <select
                        id="inspector-service-province"
                        disabled={!canManageEmployees}
                        value={inspectorServiceProvince}
                        onChange={(e) =>
                          setInspectorServiceProvince(e.target.value)
                        }
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      >
                        {IRANIAN_PROVINCES.map((prov) => (
                          <option key={prov} value={prov}>
                            {prov}
                          </option>
                        ))}
                        {!IRANIAN_PROVINCES.includes(inspectorServiceProvince) &&
                          inspectorServiceProvince && (
                            <option value={inspectorServiceProvince}>
                              {inspectorServiceProvince}
                            </option>
                          )}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label
                        htmlFor="inspector-mobile"
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1"
                      >
                        <Smartphone
                          className="w-3.5 h-3.5 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>تلفن همراه (موبایل)</span>
                      </label>
                      <input
                        id="inspector-mobile"
                        type="tel"
                        inputMode="tel"
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorMobile}
                        onChange={(e) => setInspectorMobile(e.target.value)}
                        placeholder="09123456789"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-home-phone"
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1"
                      >
                        <Phone
                          className="w-3.5 h-3.5 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>تلفن منزل</span>
                      </label>
                      <input
                        id="inspector-home-phone"
                        type="tel"
                        inputMode="tel"
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorHomePhone}
                        onChange={(e) => setInspectorHomePhone(e.target.value)}
                        placeholder="021-44201020"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-work-phone"
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1"
                      >
                        <Phone
                          className="w-3.5 h-3.5 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>تلفن محل کار</span>
                      </label>
                      <input
                        id="inspector-work-phone"
                        type="tel"
                        inputMode="tel"
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorWorkPhone}
                        onChange={(e) => setInspectorWorkPhone(e.target.value)}
                        placeholder="021-88401210"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label
                        htmlFor="inspector-postal-code"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        کد پستی (۱۰ رقمی)
                      </label>
                      <input
                        id="inspector-postal-code"
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorPostalCode}
                        onChange={(e) => setInspectorPostalCode(e.target.value)}
                        placeholder="1415512345"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                      {inspectorErrors.postalCode && (
                        <p className="mt-1 text-xs text-rose-600">
                          {inspectorErrors.postalCode}
                        </p>
                      )}
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="inspector-address"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        آدرس محل سکونت
                      </label>
                      <input
                        id="inspector-address"
                        type="text"
                        disabled={!canManageEmployees}
                        value={inspectorAddress}
                        onChange={(e) => setInspectorAddress(e.target.value)}
                        placeholder="استان، شهر، خیابان، پلاک، واحد"
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                  </div>
                </CollapsibleCard>

                <CollapsibleCard
                  title="ب) اطلاعات بانکی، تاهل و فرزندان"
                  defaultOpen={true}
                  resizable={false}
                  bodyClassName="p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <CreditCard
                        className="w-3.5 h-3.5 text-teal-700"
                        aria-hidden="true"
                      />
                      <span>حساب و بانک عامل</span>
                    </span>
                    <button
                      type="button"
                      disabled={!canManageEmployees}
                      onClick={() => {
                        setInspectorNewAccountMode((prev) => {
                          const next = !prev;
                          if (next) {
                            setInspectorBankAccount('');
                          } else {
                            setInspectorBankAccount(selectedEmployee.bankAccount);
                            setInspectorBankName(selectedEmployee.bankName);
                          }
                          return next;
                        });
                      }}
                      className="text-xs font-medium text-teal-700 hover:text-teal-900 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {inspectorNewAccountMode
                        ? 'بازگشت به شماره فعلی'
                        : '+ شماره حساب جدید'}
                    </button>
                  </div>

                  <div>
                    <label
                      htmlFor="inspector-bank-name"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      نوع بانک
                    </label>
                    <select
                      id="inspector-bank-name"
                      disabled={!canManageEmployees}
                      value={inspectorBankName}
                      onChange={(e) => setInspectorBankName(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    >
                      {IRANIAN_BANKS.map((bank) => (
                        <option key={bank} value={bank}>
                          {bank}
                        </option>
                      ))}
                      {!IRANIAN_BANKS.includes(inspectorBankName) &&
                        inspectorBankName && (
                          <option value={inspectorBankName}>
                            {inspectorBankName}
                          </option>
                        )}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="inspector-bank-account"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      {inspectorNewAccountMode
                        ? 'ورود شماره حساب / شبا جدید'
                        : 'شماره حساب / شبا فعلی'}
                    </label>
                    <input
                      id="inspector-bank-account"
                      type="text"
                      dir="ltr"
                      disabled={!canManageEmployees}
                      value={inspectorBankAccount}
                      onChange={(e) =>
                        handleInspectorAccountChange(e.target.value)
                      }
                      placeholder="IR000000000000000000000000 یا شماره حساب"
                      className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="inspector-marital"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        وضعیت تاهل
                      </label>
                      <select
                        id="inspector-marital"
                        disabled={!canManageEmployees}
                        value={inspectorMaritalStatus}
                        onChange={(e) =>
                          setInspectorMaritalStatus(
                            e.target.value as MaritalStatus
                          )
                        }
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500"
                      >
                        <option value="single">مجرد</option>
                        <option value="married">متاهل</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="inspector-children"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        تعداد فرزندان
                      </label>
                      <input
                        id="inspector-children"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        disabled={!canManageEmployees}
                        value={inspectorChildrenInput}
                        onChange={(e) =>
                          setInspectorChildrenInput(e.target.value)
                        }
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-500 font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-5">
                    بر اساس قوانین حقوق، حق تاهل (همسر) صرفاً برای وضعیت «متاهل» و حق فرزند به تعداد فرزندان ثبت‌شده محاسبه و پرداخت می‌شود.
                  </p>
                </CollapsibleCard>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <button
                type="submit"
                disabled={!canManageEmployees}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {inspectorSaved && (
                  <Check className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {inspectorSaved
                    ? 'ذخیره و در سوابق ثبت شد'
                    : 'ذخیره مشخصات تکمیلی'}
                </span>
              </button>
            </div>

            {inspectorSaved && selectedEmployee.changeHistory?.[0] && (
              <div
                role="status"
                className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-md space-y-2 text-xs"
              >
                <div className="font-bold text-emerald-900 flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>
                    تغییرات جدید با موفقیت ذخیره شد (مقایسه مقدار قبلی و جدید):
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {selectedEmployee.changeHistory[0].changes.map((ch, idx) => (
                    <div
                      key={`just-saved-${idx}`}
                      className="bg-white border border-emerald-200 rounded px-2.5 py-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
                    >
                      <span className="font-semibold text-slate-800">
                        {ch.fieldLabel}:
                      </span>
                      <span className="font-mono-num tabular-nums">
                        <span className="text-rose-700 ml-1">
                          قبلی: <span className="line-through">{ch.oldValue}</span>
                        </span>
                        ←
                        <strong className="text-emerald-800 mr-1">
                          جدید: {ch.newValue}
                        </strong>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Employee Audit / Change History Log */}
            <div id="employee-history-section" className="pt-4 border-t border-indigo-100">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
                  <History className="w-4 h-4 text-indigo-700" aria-hidden="true" />
                  <span>
                    سوابق تغییرات و اقدامات انجام‌شده ({selectedEmployee.fullName}) — نمایش مقدار قبلی و جدید
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 font-mono-num tabular-nums">
                  {toPersianDigits((selectedEmployee.changeHistory ?? []).length)}{' '}
                  رویداد ثبت‌شده
                </span>
              </div>

              {(selectedEmployee.changeHistory ?? []).length === 0 ? (
                <div className="p-3.5 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-md">
                  هنوز تغییری روی این پرونده ثبت نشده است. با هر ویرایش، تغییر وضعیت، پرداخت دستی یا ورود اکسل، سابقه دقیق با ذکر «مقدار قبلی» و «مقدار جدید» در اینجا نمایش داده می‌شود.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto pl-1">
                  {(selectedEmployee.changeHistory ?? []).map((rec) => {
                    const meta = CHANGE_ACTION_META[rec.action] ?? CHANGE_ACTION_META.updated;
                    return (
                      <div
                        key={rec.id}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 text-[10px] font-semibold border rounded ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            <span className="font-semibold text-slate-800">
                              {rec.summary}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500 font-mono-num tabular-nums">
                            {rec.actorName && <span>کاربر: {rec.actorName}</span>}
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" aria-hidden="true" />
                              {rec.timestamp}
                            </span>
                          </div>
                        </div>

                        {rec.changes.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 border-t border-slate-200/70">
                            {rec.changes.map((ch, idx) => (
                              <div
                                key={`${rec.id}-${idx}`}
                                className="text-[11px] bg-white border border-slate-200 rounded px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5"
                              >
                                <span className="font-semibold text-slate-700">
                                  {ch.fieldLabel}:
                                </span>
                                <span className="font-mono-num tabular-nums text-slate-600">
                                  <span className="text-rose-700 ml-1">
                                    قبلی:{' '}
                                    <span className="line-through">{ch.oldValue}</span>
                                  </span>
                                  ←
                                  <strong className="text-emerald-800 mr-1">
                                    جدید: {ch.newValue}
                                  </strong>
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </form>
        )}
      </CollapsibleCard>

      {/* CARD 3 (Amber): افزودن کارمند جدید */}
      <CollapsibleCard
        id="add-employee-card"
        accent="amber"
        title="۳. افزودن کارمند جدید"
        subtitle="ثبت مستقیم کارمند جدید با انتخاب واحد خدمتی (ردیف‌های سازمانی)، حقوق پایه (حتی صفر)، پایه سنوات و مبنای اضافه‌کار"
        badge={
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-amber-900 bg-white border border-amber-200 rounded">
            <UserPlus className="w-3 h-3" aria-hidden="true" />
            <span>ثبت مستقیم</span>
          </span>
        }
        defaultOpen={true}
        resizable={false}
      >
        <form onSubmit={handleAddInlineSubmit} className="p-5 space-y-5" noValidate>
          {addSuccessMsg && (
            <div
              role="status"
              className="px-4 py-2.5 text-xs rounded-md border bg-emerald-50 border-emerald-200 text-emerald-800 flex items-center justify-between gap-2"
            >
              <span>{addSuccessMsg}</span>
              <button
                type="button"
                onClick={() => setAddSuccessMsg(null)}
                aria-label="بستن پیام ثبت"
                className="p-0.5 hover:opacity-75"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* ۱. شماره کارمندی (اختیاری — در صورت نداشتن خالی بگذارید) */}
            <div>
              <label
                htmlFor="add-code"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                ۱. شماره کارمندی (در صورت نداشتن خالی بگذارید)
              </label>
              <input
                id="add-code"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.personnelCode}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, personnelCode: e.target.value }))
                }
                placeholder="خالی در صورت نداشتن (بعداً قابل ویرایش)"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-600"
              />
              {addErrors.personnelCode && (
                <p className="mt-1 text-xs text-rose-600">
                  {addErrors.personnelCode}
                </p>
              )}
            </div>

            {/* ۲. نام، نام خانوادگی، جنسیت، تاریخ تولد، محل تولد */}
            <div>
              <label
                htmlFor="add-first-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                ۲. نام *
              </label>
              <input
                id="add-first-name"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.firstName ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, firstName: e.target.value }))
                }
                placeholder="مثلاً حسین"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-600"
              />
              {addErrors.firstName && (
                <p className="mt-1 text-xs text-rose-600">{addErrors.firstName}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="add-last-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نام خانوادگی *
              </label>
              <input
                id="add-last-name"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.lastName ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, lastName: e.target.value }))
                }
                placeholder="مثلاً حسینی"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-600"
              />
              {addErrors.lastName && (
                <p className="mt-1 text-xs text-rose-600">{addErrors.lastName}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="add-gender"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                جنسیت
              </label>
              <select
                id="add-gender"
                disabled={!canManageEmployees}
                value={addForm.gender ?? 'male'}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    gender: e.target.value as Gender,
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                <option value="male">مرد</option>
                <option value="female">زن</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="add-birth-date"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تاریخ تولد
              </label>
              <input
                id="add-birth-date"
                type="text"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.birthDate ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, birthDate: e.target.value }))
                }
                placeholder="1368/04/15"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-birth-place"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                محل تولد
              </label>
              <input
                id="add-birth-place"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.birthPlace ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, birthPlace: e.target.value }))
                }
                placeholder="مثلاً تهران"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label
                htmlFor="add-mobile"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تلفن همراه
              </label>
              <input
                id="add-mobile"
                type="tel"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.mobileNumber}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, mobileNumber: e.target.value }))
                }
                placeholder="09123456789"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-bank-account"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                شماره حساب / شبا
              </label>
              <input
                id="add-bank-account"
                type="text"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.bankAccount}
                onChange={(e) => {
                  const val = e.target.value;
                  const detected = detectBankFromSheba(val);
                  setAddForm((s) => ({
                    ...s,
                    bankAccount: val,
                    bankName: detected ?? s.bankName,
                  }));
                }}
                placeholder="IR000000000000000000000000"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-work-location"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                محل خدمت
              </label>
              <input
                id="add-work-location"
                type="text"
                list="emp-work-location-options"
                disabled={!canManageEmployees}
                value={addForm.workLocation}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, workLocation: e.target.value }))
                }
                placeholder="تولید صدا، خبر، ..."
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label
                htmlFor="add-service-province"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                مرکز محل خدمت (استان)
              </label>
              <select
                id="add-service-province"
                disabled={!canManageEmployees}
                value={addForm.serviceProvince ?? 'تهران'}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    serviceProvince: e.target.value,
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                {IRANIAN_PROVINCES.map((prov) => (
                  <option key={prov} value={prov}>
                    {prov}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="add-employment-type"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نوع قرارداد *
              </label>
              <select
                id="add-employment-type"
                disabled={!canManageEmployees}
                value={addForm.employmentType}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    employmentType: e.target.value as EmploymentType,
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                {(
                  Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]
                ).map((key) => (
                  <option key={key} value={key}>
                    {EMPLOYMENT_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            {addForm.employmentType === 'custom' && (
              <div className="md:col-span-2">
                <label
                  htmlFor="add-custom-contract"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  عنوان قرارداد سفارشی
                </label>
                <input
                  id="add-custom-contract"
                  type="text"
                  disabled={!canManageEmployees}
                  value={addForm.customContractTitle ?? ''}
                  onChange={(e) =>
                    setAddForm((s) => ({
                      ...s,
                      customContractTitle: e.target.value,
                    }))
                  }
                  placeholder="مثلاً قرارداد پروژه‌ای تولید صدا"
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="add-national-id"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                کد ملی (۱۰ رقمی · اختیاری)
              </label>
              <input
                id="add-national-id"
                type="text"
                inputMode="numeric"
                maxLength={10}
                disabled={!canManageEmployees}
                value={addForm.nationalId}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, nationalId: e.target.value }))
                }
                placeholder="0012345678"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-600"
              />
              {addErrors.nationalId && (
                <p className="mt-1 text-xs text-rose-600">
                  {addErrors.nationalId}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="add-father-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نام پدر
              </label>
              <input
                id="add-father-name"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.fatherName ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, fatherName: e.target.value }))
                }
                placeholder="مثلاً احمد"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label
                htmlFor="add-birth-cert"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                شماره شناسنامه
              </label>
              <input
                id="add-birth-cert"
                type="text"
                inputMode="numeric"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.birthCertificateNumber ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    birthCertificateNumber: e.target.value,
                  }))
                }
                placeholder="1234"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-hire-date"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تاریخ استخدام
              </label>
              <input
                id="add-hire-date"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.hireDate}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, hireDate: e.target.value }))
                }
                placeholder="1405/01/01"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="add-department"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                دپارتمان / واحد خدمتی *
              </label>
              <DepartmentUnitSelect
                id="add-department"
                disabled={!canManageEmployees}
                value={addForm.department}
                onChange={(dept) =>
                  setAddForm((s) => ({
                    ...s,
                    department: dept,
                    workLocation:
                      (SALARY_TIER_LABELS as ReadonlyArray<string>).includes(
                        s.workLocation
                      ) || !s.workLocation.trim()
                        ? dept
                        : s.workLocation,
                  }))
                }
              />
              {addErrors.department && (
                <p className="mt-1 text-xs text-rose-600">
                  {addErrors.department}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="add-job"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                عنوان شغلی (اختیاری)
              </label>
              <input
                id="add-job"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.jobTitle}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, jobTitle: e.target.value }))
                }
                placeholder="مثلاً کارشناس تولید"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md"
              />
              {addErrors.jobTitle && (
                <p className="mt-1 text-xs text-rose-600">{addErrors.jobTitle}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="add-salary-mode"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                روش محاسبه حقوق
              </label>
              <select
                id="add-salary-mode"
                disabled={!canManageEmployees}
                value={addForm.salaryCalculationMode ?? 'daily-divided'}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    salaryCalculationMode: e.target.value as SalaryCalculationMode,
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                {(
                  Object.keys(
                    SALARY_CALCULATION_MODE_LABELS
                  ) as SalaryCalculationMode[]
                ).map((modeKey) => (
                  <option key={modeKey} value={modeKey}>
                    {SALARY_CALCULATION_MODE_LABELS[modeKey]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="add-base-salary"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                حقوق پایه ماهانه ({currency} · ۰ مجاز)
              </label>
              <input
                id="add-base-salary"
                type="text"
                inputMode="numeric"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addSalaryText}
                onChange={(e) => setAddSalaryText(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
              {addErrors.baseMonthlySalary && (
                <p className="mt-1 text-xs text-rose-600">
                  {addErrors.baseMonthlySalary}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="add-seniority"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                پایه سنوات ({currency} · ۰ در صورت نداشتن)
              </label>
              <input
                id="add-seniority"
                type="text"
                inputMode="numeric"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addSeniorityText}
                onChange={(e) => setAddSeniorityText(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-overtime-base"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                مبنای محاسبه اضافه‌کار
              </label>
              <select
                id="add-overtime-base"
                disabled={!canManageEmployees}
                value={addForm.overtimeCalculationBase ?? 'base-plus-seniority'}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    overtimeCalculationBase: e.target.value as OvertimeBaseMode,
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                {(
                  Object.keys(OVERTIME_BASE_MODE_LABELS) as OvertimeBaseMode[]
                ).map((modeKey) => (
                  <option key={modeKey} value={modeKey}>
                    {OVERTIME_BASE_MODE_LABELS[modeKey]}
                  </option>
                ))}
              </select>
            </div>

            {addForm.overtimeCalculationBase === 'custom' && (
              <div>
                <label
                  htmlFor="add-custom-overtime"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  مبنای جایگزین اضافه‌کار ({currency})
                </label>
                <input
                  id="add-custom-overtime"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  disabled={!canManageEmployees}
                  value={addCustomOvertimeText}
                  onChange={(e) => setAddCustomOvertimeText(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="add-bank-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نام بانک
              </label>
              <select
                id="add-bank-name"
                disabled={!canManageEmployees}
                value={addForm.bankName}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, bankName: e.target.value }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                {IRANIAN_BANKS.map((bank) => (
                  <option key={bank} value={bank}>
                    {bank}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="add-home-phone"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تلفن منزل
              </label>
              <input
                id="add-home-phone"
                type="tel"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.homePhone ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, homePhone: e.target.value }))
                }
                placeholder="021-44201020"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-work-phone"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تلفن محل کار
              </label>
              <input
                id="add-work-phone"
                type="tel"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.workPhone}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, workPhone: e.target.value }))
                }
                placeholder="021-88401210"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num text-left"
              />
            </div>

            <div>
              <label
                htmlFor="add-postal-code"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                کد پستی (۱۰ رقمی)
              </label>
              <input
                id="add-postal-code"
                type="text"
                inputMode="numeric"
                maxLength={10}
                dir="ltr"
                disabled={!canManageEmployees}
                value={addForm.postalCode ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, postalCode: e.target.value }))
                }
                placeholder="1415512345"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
              {addErrors.postalCode && (
                <p className="mt-1 text-xs text-rose-600">{addErrors.postalCode}</p>
              )}
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="add-address"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                آدرس محل سکونت
              </label>
              <input
                id="add-address"
                type="text"
                disabled={!canManageEmployees}
                value={addForm.address ?? ''}
                onChange={(e) =>
                  setAddForm((s) => ({ ...s, address: e.target.value }))
                }
                placeholder="استان، شهر، خیابان، پلاک، واحد"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label
                htmlFor="add-marital"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                وضعیت تاهل
              </label>
              <select
                id="add-marital"
                disabled={!canManageEmployees}
                value={addForm.maritalStatus}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    maritalStatus: e.target.value as MaritalStatus,
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white"
              >
                <option value="single">مجرد</option>
                <option value="married">متاهل</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="add-children"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تعداد فرزندان
              </label>
              <input
                id="add-children"
                type="number"
                min={0}
                max={15}
                disabled={!canManageEmployees}
                value={addForm.childrenCount}
                onChange={(e) =>
                  setAddForm((s) => ({
                    ...s,
                    childrenCount: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="add-insurance-cap"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                سقف بیمه فرد ({currency} · ۰ = کل مشمول)
              </label>
              <input
                id="add-insurance-cap"
                type="text"
                inputMode="numeric"
                dir="ltr"
                disabled={!canManageEmployees}
                value={addInsuranceCapText}
                onChange={(e) => setAddInsuranceCapText(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManageEmployees}
                  checked={addForm.isActive}
                  onChange={(e) =>
                    setAddForm((s) => ({ ...s, isActive: e.target.checked }))
                  }
                  className="w-4 h-4 accent-amber-600 rounded"
                />
                <span>کارمند فعال باشد</span>
              </label>
              <span className="font-mono-num tabular-nums text-indigo-800">
                مبنای اضافه‌کار انتخابی: {formatMoney(addOvertimeBase)} {currency}
              </span>
            </div>

            <button
              type="submit"
              disabled={!canManageEmployees}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>ثبت کارمند جدید</span>
            </button>
          </div>
        </form>
      </CollapsibleCard>

      {/* Full Edit Employee Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="employee-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-lg">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2
                id="employee-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                {editingEmployee
                  ? `ویرایش مشخصات ${editingEmployee.fullName}`
                  : 'ثبت کارمند جدید'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="بستن پنجره"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitModal}
              className="p-5 space-y-4"
              noValidate
            >
              <CollapsibleCard
                title="۱. مشخصات هویتی و شغلی"
                defaultOpen={true}
                resizable={false}
                bodyClassName="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4"
              >
                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="emp-first-name"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      نام *
                    </label>
                    <input
                      id="emp-first-name"
                      type="text"
                      value={formState.firstName ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, firstName: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      placeholder="مثلاً سارا"
                    />
                    {errors.firstName && (
                      <p className="mt-1 text-xs text-rose-600">
                        {errors.firstName}
                      </p>
                    )}
                  </div>
                  <div>
                    <label
                      htmlFor="emp-last-name"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      نام خانوادگی *
                    </label>
                    <input
                      id="emp-last-name"
                      type="text"
                      value={formState.lastName ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, lastName: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      placeholder="مثلاً محمدی"
                    />
                    {errors.lastName && (
                      <p className="mt-1 text-xs text-rose-600">
                        {errors.lastName}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="emp-code"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    شماره کارمندی (اختیاری)
                  </label>
                  <input
                    id="emp-code"
                    type="text"
                    value={formState.personnelCode}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        personnelCode: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="در صورت نداشتن خالی بگذارید"
                  />
                  {errors.personnelCode && (
                    <p className="mt-1 text-xs text-rose-600">
                      {errors.personnelCode}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="emp-national-id"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    کد ملی (۱۰ رقمی · اختیاری)
                  </label>
                  <input
                    id="emp-national-id"
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    value={formState.nationalId}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, nationalId: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="0012345678"
                  />
                  {errors.nationalId && (
                    <p className="mt-1 text-xs text-rose-600">
                      {errors.nationalId}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="emp-hire-date"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    تاریخ استخدام
                  </label>
                  <input
                    id="emp-hire-date"
                    type="text"
                    value={formState.hireDate}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, hireDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="1405/01/01"
                  />
                </div>

                <div>
                  <label
                    htmlFor="emp-birth-place"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    محل تولد
                  </label>
                  <input
                    id="emp-birth-place"
                    type="text"
                    value={formState.birthPlace ?? ''}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, birthPlace: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="مثلاً تهران"
                  />
                </div>

                <div>
                  <label
                    htmlFor="emp-birth-cert"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    شماره شناسنامه
                  </label>
                  <input
                    id="emp-birth-cert"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={formState.birthCertificateNumber ?? ''}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        birthCertificateNumber: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="1234"
                  />
                </div>

                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="emp-father-name"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      نام پدر
                    </label>
                    <input
                      id="emp-father-name"
                      type="text"
                      value={formState.fatherName ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, fatherName: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      placeholder="مثلاً محمد"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="emp-gender"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      جنسیت
                    </label>
                    <select
                      id="emp-gender"
                      value={formState.gender ?? 'male'}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          gender: e.target.value as Gender,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    >
                      <option value="male">مرد</option>
                      <option value="female">زن</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="emp-birth-date"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      تاریخ تولد
                    </label>
                    <input
                      id="emp-birth-date"
                      type="text"
                      dir="ltr"
                      value={formState.birthDate ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, birthDate: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      placeholder="1368/04/15"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="emp-dept"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    دپارتمان / واحد خدمتی *
                  </label>
                  <DepartmentUnitSelect
                    id="emp-dept"
                    value={formState.department}
                    onChange={(dept) =>
                      setFormState((s) => ({ ...s, department: dept }))
                    }
                  />
                  {errors.department && (
                    <p className="mt-1 text-xs text-rose-600">
                      {errors.department}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="emp-job"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    عنوان شغلی (اختیاری)
                  </label>
                  <input
                    id="emp-job"
                    type="text"
                    value={formState.jobTitle}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, jobTitle: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="مثلاً کارشناس مالی"
                  />
                  {errors.jobTitle && (
                    <p className="mt-1 text-xs text-rose-600">
                      {errors.jobTitle}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="emp-employment-type"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    نوع قرارداد *
                  </label>
                  <select
                    id="emp-employment-type"
                    value={formState.employmentType}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        employmentType: e.target.value as EmploymentType,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    {(
                      Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]
                    ).map((key) => (
                      <option key={key} value={key}>
                        {EMPLOYMENT_TYPE_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>

                {formState.employmentType === 'custom' && (
                  <div>
                    <label
                      htmlFor="emp-custom-contract"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      عنوان قرارداد سفارشی
                    </label>
                    <input
                      id="emp-custom-contract"
                      type="text"
                      value={formState.customContractTitle ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          customContractTitle: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      placeholder="مثلاً قرارداد پروژه‌ای تولید صدا"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="emp-work-location"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    محل خدمت
                  </label>
                  <input
                    id="emp-work-location"
                    type="text"
                    list="emp-work-location-options"
                    value={formState.workLocation}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        workLocation: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    placeholder="مثلاً تولید صدا، خبر، ستاد مرکزی..."
                  />
                </div>

                <div>
                  <label
                    htmlFor="emp-service-province"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    محل خدمت مرکز (استان)
                  </label>
                  <select
                    id="emp-service-province"
                    value={formState.serviceProvince ?? 'تهران'}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        serviceProvince: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    {IRANIAN_PROVINCES.map((prov) => (
                      <option key={prov} value={prov}>
                        {prov}
                      </option>
                    ))}
                    {!IRANIAN_PROVINCES.includes(formState.serviceProvince ?? '') &&
                      formState.serviceProvince && (
                        <option value={formState.serviceProvince}>
                          {formState.serviceProvince}
                        </option>
                      )}
                  </select>
                </div>

                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="emp-mobile"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      تلفن همراه (موبایل)
                    </label>
                    <input
                      id="emp-mobile"
                      type="tel"
                      dir="ltr"
                      value={formState.mobileNumber}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          mobileNumber: e.target.value,
                        }))
                      }
                      className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-md font-mono-num text-left"
                      placeholder="09123456789"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="emp-home-phone"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      تلفن منزل
                    </label>
                    <input
                      id="emp-home-phone"
                      type="tel"
                      dir="ltr"
                      value={formState.homePhone ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          homePhone: e.target.value,
                        }))
                      }
                      className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-md font-mono-num text-left"
                      placeholder="021-44201020"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="emp-work-phone"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      تلفن محل کار
                    </label>
                    <input
                      id="emp-work-phone"
                      type="tel"
                      dir="ltr"
                      value={formState.workPhone}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          workPhone: e.target.value,
                        }))
                      }
                      className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-md font-mono-num text-left"
                      placeholder="021-88401210"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="emp-postal-code"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      کد پستی (۱۰ رقمی)
                    </label>
                    <input
                      id="emp-postal-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      dir="ltr"
                      value={formState.postalCode ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          postalCode: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
                      placeholder="1415512345"
                    />
                    {errors.postalCode && (
                      <p className="mt-1 text-xs text-rose-600">
                        {errors.postalCode}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="emp-address"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      آدرس محل سکونت
                    </label>
                    <input
                      id="emp-address"
                      type="text"
                      value={formState.address ?? ''}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          address: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                      placeholder="استان، شهر، خیابان، پلاک، واحد"
                    />
                  </div>
                </div>
              </CollapsibleCard>

              <CollapsibleCard
                title="۲. تاهل، فرزندان و حساب بانکی"
                defaultOpen={true}
                resizable={false}
                bodyClassName="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4"
              >
                <div>
                  <label
                    htmlFor="emp-marital"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    وضعیت تاهل
                  </label>
                  <select
                    id="emp-marital"
                    value={formState.maritalStatus}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        maritalStatus: e.target.value as MaritalStatus,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
                  >
                    <option value="single">مجرد</option>
                    <option value="married">متاهل</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="emp-children"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    تعداد فرزندان مشمول حق اولاد
                  </label>
                  <input
                    id="emp-children"
                    type="number"
                    min={0}
                    max={15}
                    value={formState.childrenCount}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        childrenCount: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums"
                  />
                  {errors.childrenCount && (
                    <p className="mt-1 text-xs text-rose-600">
                      {errors.childrenCount}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="emp-bank-name"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    نوع بانک
                  </label>
                  <select
                    id="emp-bank-name"
                    value={formState.bankName}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, bankName: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
                  >
                    {IRANIAN_BANKS.map((bank) => (
                      <option key={bank} value={bank}>
                        {bank}
                      </option>
                    ))}
                    {!IRANIAN_BANKS.includes(formState.bankName) &&
                      formState.bankName && (
                        <option value={formState.bankName}>
                          {formState.bankName}
                        </option>
                      )}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="emp-bank"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    شماره حساب / شبا
                  </label>
                  <input
                    id="emp-bank"
                    type="text"
                    dir="ltr"
                    value={formState.bankAccount}
                    onChange={(e) =>
                      handleModalBankAccountChange(e.target.value)
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md font-mono-num tabular-nums text-left"
                    placeholder="IR000000000000000000000000"
                  />
                </div>
              </CollapsibleCard>

              <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formState.isActive}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, isActive: e.target.checked }))
                    }
                    className="w-4 h-4 accent-teal-700 rounded"
                  />
                  <span>کارمند در لیست محاسبه حقوق فعال باشد</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    انصراف
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    {editingEmployee ? 'ذخیره تغییرات' : 'ثبت کارمند'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteToast && (
        <div
          role="status"
          className="fixed bottom-4 left-4 z-40 px-4 py-2.5 text-xs font-medium bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-md shadow-md"
        >
          {deleteToast}
        </div>
      )}

      {pendingDeleteEmployee && isAdmin && onDeleteEmployee && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-emp-dialog-title"
        >
          <div className="bg-white border border-rose-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-900">
                <AlertTriangle
                  className="w-4 h-4 text-rose-700 shrink-0"
                  aria-hidden="true"
                />
                <h3 id="delete-emp-dialog-title" className="text-sm font-bold">
                  تایید حذف کارمند (مدیر سیستم)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingDeleteEmployee(null)}
                aria-label="بستن پنجره تایید حذف کارمند"
                className="p-1 text-rose-700 hover:text-rose-950 rounded"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-6">
              <p>
                آیا از حذف کامل پرونده کارمند{' '}
                <strong className="text-slate-900">
                  «{pendingDeleteEmployee.fullName}»
                </strong>{' '}
                (
                {pendingDeleteEmployee.personnelCode.trim()
                  ? `شماره کارمندی ${toPersianDigits(pendingDeleteEmployee.personnelCode)}`
                  : 'بدون شماره کارمندی'}
                ) اطمینان دارید؟
              </p>
              <p className="text-rose-800 bg-rose-50/70 border border-rose-200 rounded px-3 py-2">
                با تایید حذف، اطلاعات پرونده، کارکردهای ثبت‌شده، وام‌ها و ردیف‌های پرداخت دستی این کارمند نیز حذف خواهند شد و قابل بازگشت نیست.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteEmployee(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingDeleteEmployee;
                  onDeleteEmployee(target.id);
                  setPendingDeleteEmployee(null);
                  if (editingEmployee?.id === target.id) {
                    setIsModalOpen(false);
                  }
                  setDeleteToast(
                    `کارمند «${target.fullName}» توسط مدیر سیستم حذف شد.`
                  );
                  window.setTimeout(() => setDeleteToast(null), 3200);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>تایید و حذف کارمند</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteAll && isAdmin && onDeleteAllEmployees && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-all-dialog-title"
        >
          <div className="bg-white border border-rose-300 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-900">
                <AlertTriangle
                  className="w-4 h-4 text-rose-700 shrink-0"
                  aria-hidden="true"
                />
                <h3 id="delete-all-dialog-title" className="text-sm font-bold">
                  تایید حذف کلی همه پرسنل (مدیر سیستم)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingDeleteAll(false)}
                aria-label="بستن پنجره تایید حذف کلی"
                className="p-1 text-rose-700 hover:text-rose-950 rounded"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-6">
              <p>
                آیا از حذف{' '}
                <strong className="text-slate-900">
                  همه {toPersianDigits(employees.length)} پرسنل
                </strong>{' '}
                و تمام سوابق مرتبط اطمینان دارید؟
              </p>
              <p className="text-rose-800 bg-rose-50/70 border border-rose-200 rounded px-3 py-2">
                با تایید، پرونده همه کارمندان، کارکردهای ثبت‌شده، وام‌ها و
                ردیف‌های پرداخت دستی برای همه دوره‌ها حذف خواهند شد و قابل
                بازگشت نیستند. (در صورت نیاز، قبل از حذف از داده‌ها خروجی
                بگیرید.)
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteAll(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  const count = employees.length;
                  onDeleteAllEmployees();
                  setPendingDeleteAll(false);
                  setIsModalOpen(false);
                  setDeleteToast(
                    `همه پرسنل (${toPersianDigits(
                      count
                    )} نفر) توسط مدیر سیستم حذف شدند.`
                  );
                  window.setTimeout(() => setDeleteToast(null), 4000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>تایید و حذف همه پرسنل</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
