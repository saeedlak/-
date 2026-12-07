import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_SEED_STATE } from '../data/seedData';
import {
  buildDecreesXlsx,
  buildManualSalaryDetailedXlsx,
  buildRtlThreeColumnXlsx,
  buildSalaryTiersTableXlsx,
  resolveDecreeExportFigures,
} from './xlsxExport';
import { resolveEmployeeDecreeWorkDayRate } from './payroll';
import {
  importDecreesFromRows,
  importManualSalary2FromRows,
  importManualTiersFromRows,
  importPayrollAmountsFromRows,
  parseCsvRows,
  parseXlsxWorkbookRows,
} from './xlsxImport';

test('table-format 8-tier XLSX exports and imports back round-trip accurately', async () => {
  const bytes = buildSalaryTiersTableXlsx(INITIAL_SEED_STATE.employees, {
    [INITIAL_SEED_STATE.employees[0].id]: [
      12_000_000,
      3_000_000,
      1_500_000,
      500_000,
      0,
      0,
      0,
      1_000_000,
    ],
  });

  const rows = await parseXlsxWorkbookRows(bytes);
  assert.ok(rows.length >= INITIAL_SEED_STATE.employees.length + 1);
  assert.equal(rows[0][0], 'کد پرسنلی');

  const result = importManualTiersFromRows(rows, INITIAL_SEED_STATE.employees);
  assert.equal(result.formatDetected, 'table-8-tiers');
  assert.equal(result.matchedEmployeeCount, INITIAL_SEED_STATE.employees.length);
  assert.equal(result.updatedEmployees[0].baseMonthlySalary, 18_000_000);
  assert.deepEqual(result.updatedEmployees[0].manualSalaries, [
    12_000_000,
    3_000_000,
    1_500_000,
    500_000,
    0,
    0,
    0,
    1_000_000,
  ]);
});

test('three-column XLSX and CSV import maps tiers and monthly payroll amounts', async () => {
  const bytes = buildRtlThreeColumnXlsx(
    [
      { code: '1001', title: 'امیرحسین رضایی - تولید سیما', amount: 15_000_000 },
      { code: '1001-1', title: 'امیرحسین رضایی - فضای مجازی', amount: 5_000_000 },
    ],
    { includeHeaderRow: false }
  );

  const rows = await parseXlsxWorkbookRows(bytes);
  const tierRes = importManualTiersFromRows(rows, INITIAL_SEED_STATE.employees);
  assert.equal(tierRes.formatDetected, 'three-column');
  assert.equal(tierRes.matchedEmployeeCount, 1);
  assert.equal(tierRes.updatedEmployees[0].baseMonthlySalary, 20_000_000);
  assert.equal(tierRes.updatedEmployees[0].manualSalaries?.[0], 15_000_000);
  assert.equal(tierRes.updatedEmployees[0].manualSalaries?.[7], 5_000_000);

  const csvRows = parseCsvRows(
    '\uFEFFکد پرسنلی,نام کارمند,مبلغ پرداختی,کارکرد\n1002,محمدمهدی کریمی,22500000,25'
  );
  const manualRes = importPayrollAmountsFromRows(
    csvRows,
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    '1405-08',
    'manual-payments'
  );
  assert.equal(manualRes.matchedCount, 1);
  assert.equal(manualRes.manualPaymentsToAdd[0].employeeId, 'emp-2');
  assert.equal(manualRes.manualPaymentsToAdd[0].amount, 22_500_000);

  const tsRes = importPayrollAmountsFromRows(
    csvRows,
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    '1405-08',
    'timesheet-entered-salary'
  );
  assert.equal(tsRes.matchedCount, 1);
  assert.equal(tsRes.timesheetsToUpsert[0].enteredSalary, 22_500_000);
  assert.equal(tsRes.timesheetsToUpsert[0].workingDays, 25);
});

test('imports manual payments and ManualSalary2 rows by ردیف | نام خانوادگی | مبلغ | محل خدمت (headered & headerless)', () => {
  const headeredCsv = parseCsvRows(
    'ردیف,نام خانوادگی,مبلغ,محل خدمت\n1,کریمی,16500000,سیما\n2,شریفی,12000000,خبر'
  );
  const headeredRes = importPayrollAmountsFromRows(
    headeredCsv,
    INITIAL_SEED_STATE.employees,
    [],
    '1405-08',
    'manual-payments'
  );
  assert.equal(headeredRes.matchedCount, 2);
  assert.equal(headeredRes.manualPaymentsToAdd[0].employeeId, 'emp-2');
  assert.equal(headeredRes.manualPaymentsToAdd[0].amount, 16_500_000);
  assert.equal(headeredRes.manualPaymentsToAdd[0].workLocation, 'سیما');
  assert.equal(headeredRes.manualPaymentsToAdd[0].unitType, 'سیما');
  assert.equal(headeredRes.manualPaymentsToAdd[1].employeeId, 'emp-3');
  assert.equal(headeredRes.manualPaymentsToAdd[1].workLocation, 'خبر');

  const headerlessRows = [
    ['1', 'رضایی', '19000000', 'معاونت'],
    ['2', 'شریفی', '11000000', 'رادیو'],
  ];
  const ms2Res = importManualSalary2FromRows(
    headerlessRows,
    INITIAL_SEED_STATE.employees,
    'override'
  );
  assert.equal(ms2Res.matchedCount, 2);
  assert.equal(ms2Res.matchedRows[0].employeeId, 'emp-1');
  assert.equal(ms2Res.matchedRows[0].amount, 19_000_000);
  assert.equal(ms2Res.matchedRows[0].unitType, 'معاونت');
  assert.equal(ms2Res.matchedRows[1].employeeId, 'emp-3');
  assert.equal(ms2Res.matchedRows[1].unitType, 'رادیو');
});

test('14-column detailed Excel export round-trips cleanly back through importManualSalary2FromRows', async () => {
  const bytes = buildManualSalaryDetailedXlsx([
    {
      firstName: 'محمدمهدی',
      lastName: 'کریمی',
      contractClause: 'ماده ۲۸',
      nationalIdOrPassport: '0023456789',
      jobTitle: 'کارشناس تامین و پخش صدا',
      hazardPay: 900_000,
      nonCalloutPay: 400_000,
      totalPaid: 21_000_000,
      hireDate: '1400/02/01',
      terminationDate: '',
      description: 'شرح آزمایشی',
      secondSalaryBonus: 1_500_000,
      deduction1: 250_000,
      commuteAllowance: 850_000,
    },
  ]);

  const rows = await parseXlsxWorkbookRows(bytes);
  const res = importManualSalary2FromRows(
    rows,
    INITIAL_SEED_STATE.employees,
    'additional'
  );
  assert.equal(res.matchedCount, 1);
  assert.equal(res.matchedRows[0].employeeId, 'emp-2');
  assert.equal(res.matchedRows[0].amount, 21_000_000);
  assert.equal(res.matchedRows[0].hazardPay, 900_000);
  assert.equal(res.matchedRows[0].nonCalloutPay, 400_000);
  assert.equal(res.matchedRows[0].secondSalaryBonus, 1_500_000);
  assert.equal(res.matchedRows[0].deduction1, 250_000);
  assert.equal(res.matchedRows[0].commuteAllowance, 850_000);
});

test('buildEmployeesXlsx and importEmployeesFromRows round-trip exact 22 columns (updating existing and creating new employees)', async () => {
  const { buildEmployeesXlsx } = await import('./xlsxExport');
  const { importEmployeesFromRows } = await import('./xlsxImport');

  const bytes = buildEmployeesXlsx(INITIAL_SEED_STATE.employees);
  const parsed = await parseXlsxWorkbookRows(bytes);
  assert.deepEqual(parsed[0], [
    'ردیف',
    'شماره کارمندی',
    'نام',
    'نام خانوادگی',
    'نام پدر',
    'شماره شناسنامه',
    'کد ملی',
    'جنسیت',
    'وضعیت تاهل',
    'تعداد فرزند',
    'تاریخ تولد',
    'محل تولد',
    'آدرس',
    'کد پستی',
    'تلفن منزل',
    'تلفن همراه',
    'نام بانک',
    'شماره حساب',
    'محل خدمت',
    'مرکز محل خدمت',
    'عنوان شغلی',
    'نوع قرارداد',
  ]);
  assert.equal(parsed.length, INITIAL_SEED_STATE.employees.length + 1);

  // Modify row 1 jobTitle and childrenCount, and append a brand-new article-38 employee row
  const modifiedRows = parsed.map((r) => [...r]);
  modifiedRows[1][modifiedRows[0].indexOf('عنوان شغلی')] = 'کارشناس ارشد صوت';
  modifiedRows[1][modifiedRows[0].indexOf('تعداد فرزند')] = '3';

  const newRow = [...modifiedRows[1]];
  newRow[modifiedRows[0].indexOf('ردیف')] = '4';
  newRow[modifiedRows[0].indexOf('شماره کارمندی')] = '1099';
  newRow[modifiedRows[0].indexOf('نام')] = 'سارا';
  newRow[modifiedRows[0].indexOf('نام خانوادگی')] = 'محمدی';
  newRow[modifiedRows[0].indexOf('نام پدر')] = 'بهرام';
  newRow[modifiedRows[0].indexOf('شماره شناسنامه')] = '7741';
  newRow[modifiedRows[0].indexOf('کد ملی')] = '0099887766';
  newRow[modifiedRows[0].indexOf('جنسیت')] = 'زن';
  newRow[modifiedRows[0].indexOf('وضعیت تاهل')] = 'متاهل';
  newRow[modifiedRows[0].indexOf('تعداد فرزند')] = '2';
  newRow[modifiedRows[0].indexOf('تاریخ تولد')] = '1371/06/22';
  newRow[modifiedRows[0].indexOf('محل تولد')] = 'اصفهان';
  newRow[modifiedRows[0].indexOf('آدرس')] = 'اصفهان، خیابان چهارباغ بالا، پلاک ۲۵';
  newRow[modifiedRows[0].indexOf('کد پستی')] = '8164712345';
  newRow[modifiedRows[0].indexOf('تلفن منزل')] = '031-36241100';
  newRow[modifiedRows[0].indexOf('تلفن همراه')] = '09131112233';
  newRow[modifiedRows[0].indexOf('نام بانک')] = 'بانک ملت';
  newRow[modifiedRows[0].indexOf('شماره حساب')] = 'IR990000109900001099';
  newRow[modifiedRows[0].indexOf('محل خدمت')] = 'تولید صدا';
  newRow[modifiedRows[0].indexOf('مرکز محل خدمت')] = 'اصفهان';
  newRow[modifiedRows[0].indexOf('عنوان شغلی')] = 'تهیه‌کننده';
  newRow[modifiedRows[0].indexOf('نوع قرارداد')] = 'ماده ۳۸';
  modifiedRows.push(newRow);

  const res = importEmployeesFromRows(modifiedRows, INITIAL_SEED_STATE.employees, {
    duplicateHandling: 'allow',
  });
  assert.equal(res.updatedCount, INITIAL_SEED_STATE.employees.length);
  assert.equal(res.createdCount, 1);

  const updatedFirst = res.updatedEmployees.find((e) => e.personnelCode === '1001')!;
  assert.equal(updatedFirst.jobTitle, 'کارشناس ارشد صوت');
  assert.equal(updatedFirst.childrenCount, 3);
  assert.equal(updatedFirst.baseMonthlySalary, INITIAL_SEED_STATE.employees[0].baseMonthlySalary);

  const created = res.updatedEmployees.find((e) => e.personnelCode === '1099')!;
  assert.equal(created.firstName, 'سارا');
  assert.equal(created.lastName, 'محمدی');
  assert.equal(created.fullName, 'سارا محمدی');
  assert.equal(created.fatherName, 'بهرام');
  assert.equal(created.birthCertificateNumber, '7741');
  assert.equal(created.gender, 'female');
  assert.equal(created.maritalStatus, 'married');
  assert.equal(created.childrenCount, 2);
  assert.equal(created.birthDate, '1371/06/22');
  assert.equal(created.birthPlace, 'اصفهان');
  assert.equal(created.address, 'اصفهان، خیابان چهارباغ بالا، پلاک ۲۵');
  assert.equal(created.postalCode, '8164712345');
  assert.equal(created.homePhone, '031-36241100');
  assert.equal(created.mobileNumber, '09131112233');
  assert.equal(created.bankName, 'بانک ملت');
  assert.equal(created.bankAccount, 'IR990000109900001099');
  assert.equal(created.workLocation, 'تولید صدا');
  assert.equal(created.serviceProvince, 'اصفهان');
  assert.equal(created.jobTitle, 'تهیه‌کننده');
  assert.equal(created.employmentType, 'article-38');
});

test('importEmployeesFromRows supports 10-column input sheet and keeps missing personnelCode & nationalId blank without auto-numbering', async () => {
  const { importEmployeesFromRows } = await import('./xlsxImport');
  const rows: string[][] = [
    [
      'شماره کارمندی',
      'نام',
      'نام خانوادگی',
      'جنسیت',
      'تاریخ تولد',
      'محل تولد',
      'تلفن همراه',
      'شماره حساب',
      'محل خدمت',
      'مرکز محل خدمت',
    ],
    [
      '',
      'زهرا',
      'احمدی',
      'زن',
      '1374/05/12',
      'شیراز',
      '09171112233',
      'IR2201700000005566778899',
      'تولید سیما',
      'فارس',
    ],
    [
      '3045',
      'امیر',
      'فرهادی',
      'مرد',
      '1369/02/03',
      'تبریز',
      '09141112233',
      'IR3301700000009988776655',
      'خبر',
      'آذربایجان شرقی',
    ],
  ];

  const res = importEmployeesFromRows(rows, INITIAL_SEED_STATE.employees, {
    duplicateHandling: 'block',
  });
  assert.equal(res.conflicts.length, 0);
  assert.equal(res.createdCount, 2);

  const noCode = res.updatedEmployees.find((e) => e.fullName === 'زهرا احمدی')!;
  assert.ok(noCode);
  assert.equal(noCode.personnelCode, '');
  assert.equal(noCode.nationalId, '');
  assert.equal(noCode.firstName, 'زهرا');
  assert.equal(noCode.lastName, 'احمدی');
  assert.equal(noCode.birthPlace, 'شیراز');
  assert.equal(noCode.serviceProvince, 'فارس');

  const withCode = res.updatedEmployees.find((e) => e.personnelCode === '3045')!;
  assert.ok(withCode);
  assert.equal(withCode.firstName, 'امیر');
  assert.equal(withCode.lastName, 'فرهادی');
  assert.equal(withCode.birthPlace, 'تبریز');
  assert.equal(withCode.serviceProvince, 'آذربایجان شرقی');
});

test('importEmployeesFromRows blocks duplicate personnelCode, nationalId, and bankAccount unless allowed, and preserves 0 base salary', async () => {
  const { importEmployeesFromRows } = await import('./xlsxImport');
  const existing = INITIAL_SEED_STATE.employees;
  const rows: string[][] = [
    [
      'کد پرسنلی',
      'نام و نام خانوادگی',
      'کد ملی',
      'دپارتمان / واحد',
      'شماره حساب / شبا',
      'حقوق پایه',
      'پایه سنوات',
      'مبنای اضافه‌کار',
      'مبنای جایگزین اضافه‌کار',
    ],
    // Duplicate personnelCode with existing emp-1 (1001)
    ['1001', 'کارمند تکراری کد پرسنلی', '9999999901', 'خبر', 'IR111111', '0', '0', 'جایگزین دستی', '11000000'],
    // Duplicate nationalId with existing emp-2 (0023456789)
    ['2091', 'کارمند تکراری کد ملی', existing[1].nationalId, 'خبر', 'IR222222', '0', '0', '', '0'],
    // Duplicate bankAccount with existing emp-3
    ['2092', 'کارمند تکراری حساب', '9999999903', 'سیما', existing[2].bankAccount, '12000000', '0', '', '0'],
    // Clean new employee with 0 base salary and custom overtime base
    ['2093', 'کارمند جدید بدون پایه', '9999999904', 'تولید سیما', 'IR99001122', '0', '0', 'مبنای جایگزین دستی', '22000000'],
    // Intra-file duplicate personnelCode (2093)
    ['2093', 'تکراری داخل فایل', '9999999905', 'تولید سیما', 'IR99001199', '15000000', '0', '', '0'],
  ];

  const blockedRes = importEmployeesFromRows(rows, existing, {
    duplicateHandling: 'block',
  });
  assert.equal(blockedRes.conflicts.length, 4);
  assert.equal(blockedRes.removedDuplicatesCount, 4);
  assert.equal(blockedRes.createdCount, 1);
  assert.equal(blockedRes.updatedCount, 0);

  const newlyCreated = blockedRes.updatedEmployees.find((e) => e.personnelCode === '2093')!;
  assert.ok(newlyCreated);
  assert.equal(newlyCreated.baseMonthlySalary, 0);
  assert.equal(newlyCreated.seniorityAllowance, 0);
  assert.equal(newlyCreated.overtimeCalculationBase, 'custom');
  assert.equal(newlyCreated.customOvertimeBase, 22_000_000);

  // Confirming override allows matching existing records to update
  const allowedRes = importEmployeesFromRows(rows, existing, {
    duplicateHandling: 'allow',
  });
  assert.equal(allowedRes.conflicts.length, 0);
  assert.ok(allowedRes.updatedCount >= 1);
  const zeroUpdated = allowedRes.updatedEmployees.find((e) => e.personnelCode === '1001')!;
  assert.equal(zeroUpdated.baseMonthlySalary, 0);
  assert.equal(zeroUpdated.seniorityAllowance, 0);
  assert.equal(zeroUpdated.overtimeCalculationBase, 'custom');
  assert.equal(zeroUpdated.customOvertimeBase, 11_000_000);
});

test('custom معاونت tier columns round-trip through buildSalaryTiersTableXlsx and importManualTiersFromRows', async () => {
  const empWithCustom = {
    ...INITIAL_SEED_STATE.employees[0],
    manualSalaries: [10_000_000, 0, 0, 0, 0, 0, 0, 0] as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ],
    customTierAmounts: { 'معاونت مالی': 14_000_000 },
    baseMonthlySalary: 24_000_000,
  };

  const bytes = buildSalaryTiersTableXlsx(
    [empWithCustom],
    undefined,
    ['معاونت مالی']
  );
  const rows = await parseXlsxWorkbookRows(bytes);
  assert.ok(rows[0].includes('معاونت مالی'));

  const imported = importManualTiersFromRows(rows, [
    { ...empWithCustom, baseMonthlySalary: 0, customTierAmounts: {} },
  ]);
  assert.equal(imported.formatDetected, 'table-8-tiers');
  assert.equal(imported.matchedEmployeeCount, 1);
  assert.equal(imported.updatedEmployees[0].manualSalaries?.[0], 10_000_000);
  assert.deepEqual(imported.updatedEmployees[0].customTierAmounts, {
    'معاونت مالی': 14_000_000,
  });
  assert.equal(imported.updatedEmployees[0].baseMonthlySalary, 24_000_000);
});

test('12-column input sheet round-trips نوع قرارداد alongside core employee input fields', async () => {
  const {
    buildCustomEmployeesXlsx,
    EMPLOYEE_INPUT_EXPORT_FIELD_KEYS,
  } = await import('./xlsxExport');
  const { importEmployeesFromRows } = await import('./xlsxImport');

  const seed = [
    {
      ...INITIAL_SEED_STATE.employees[0],
      personnelCode: '7711',
      firstName: 'رضا',
      lastName: 'اکبری',
      fullName: 'رضا اکبری',
      employmentType: 'article-38' as const,
      bankAccount: 'IR7711000000000000007711',
      nationalId: '0077112233',
    },
  ];
  const bytes = buildCustomEmployeesXlsx(seed, EMPLOYEE_INPUT_EXPORT_FIELD_KEYS, {
    includeRowIndex: false,
    includeTotalsRow: false,
  });
  const rows = await parseXlsxWorkbookRows(bytes);
  assert.equal(rows[0][rows[0].length - 1], 'نوع قرارداد');
  assert.equal(rows[1][rows[0].length - 1], 'ماده ۳۸');

  const res = importEmployeesFromRows(rows, INITIAL_SEED_STATE.employees, {
    duplicateHandling: 'block',
  });
  assert.equal(res.createdCount, 1);
  const created = res.updatedEmployees.find((e) => e.personnelCode === '7711')!;
  assert.equal(created.employmentType, 'article-38');
});

test('buildPayrollReportXlsx and importPayrollReportFromRows round-trip نوع قرارداد and timesheet edits without corrupting base salary', async () => {
  const { calculatePayrollReport } = await import('./payroll');
  const { buildPayrollReportXlsx } = await import('./xlsxExport');
  const {
    importPayrollReportFromRows,
    importManualTiersFromRows,
    importManualSalary2FromRows,
  } = await import('./xlsxImport');

  const periodKey = '1405-08';
  const report = calculatePayrollReport(
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    INITIAL_SEED_STATE.loans,
    INITIAL_SEED_STATE.settings,
    periodKey,
    false,
    INITIAL_SEED_STATE.manualPayments ?? []
  );

  const bytes = buildPayrollReportXlsx(report, INITIAL_SEED_STATE.settings);
  const rows = await parseXlsxWorkbookRows(bytes);

  const contractCol = rows[0].indexOf('نوع قرارداد');
  const overtimeCol = rows[0].indexOf('ساعت اضافه‌کاری');
  assert.ok(contractCol >= 0);
  assert.ok(overtimeCol >= 0);

  // Change emp-1 (row 1) contract from employed -> article-28 and overtimeHours -> 18
  rows[1][contractCol] = 'ماده ۲۸';
  rows[1][overtimeCol] = '18';

  const imported = importPayrollReportFromRows(
    rows,
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    periodKey
  );
  assert.equal(imported.matchedCount, report.payslips.length);
  assert.equal(imported.contractUpdatedCount, 1);

  const updatedEmp1 = imported.updatedEmployees.find(
    (e) => e.personnelCode === INITIAL_SEED_STATE.employees[0].personnelCode
  )!;
  assert.equal(updatedEmp1.employmentType, 'article-28');
  assert.equal(
    updatedEmp1.baseMonthlySalary,
    INITIAL_SEED_STATE.employees[0].baseMonthlySalary
  );

  const tsEmp1 = imported.timesheetsToUpsert.find(
    (t) => t.employeeId === updatedEmp1.id
  )!;
  assert.equal(tsEmp1.overtimeHours, 18);

  // Also verify importManualTiersFromRows and importManualSalary2FromRows capture contract edits
  const tierRes = importManualTiersFromRows(
    [
      ['کد پرسنلی', 'نام و نام خانوادگی', 'قرارداد', 'تولید صدا'],
      [INITIAL_SEED_STATE.employees[0].personnelCode, INITIAL_SEED_STATE.employees[0].fullName, 'شرکتی سروش', '25000000'],
    ],
    INITIAL_SEED_STATE.employees
  );
  assert.equal(tierRes.updatedEmployees[0].employmentType, 'sherkati-soroush');

  const ms2Res = importManualSalary2FromRows(
    [
      ['کد پرسنلی', 'نام و نام خانوادگی', 'ماده قرارداد', 'مبلغ'],
      [INITIAL_SEED_STATE.employees[0].personnelCode, INITIAL_SEED_STATE.employees[0].fullName, 'ماده ۳۸', '19000000'],
    ],
    INITIAL_SEED_STATE.employees
  );
  assert.equal(ms2Res.employeeContractUpdates?.length, 1);
  assert.equal(ms2Res.employeeContractUpdates?.[0].employmentType, 'article-38');
});

test('importManualSalary2FromRows handles headerless 5-column (ردیف | نام | نام خانوادگی | مبلغ | محل خدمت)', async () => {
  const { importManualSalary2FromRows } = await import('./xlsxImport');
  const { resolveEmployeeNameParts } = await import('./payroll');

  const emp1 = INITIAL_SEED_STATE.employees[0];
  const parts1 = resolveEmployeeNameParts(emp1);

  const res = importManualSalary2FromRows(
    [
      ['1', parts1.firstName, parts1.lastName, '27,500,000', 'خبر و فضای مجازی'],
    ],
    INITIAL_SEED_STATE.employees,
    'override'
  );

  assert.equal(res.matchedCount, 1);
  assert.equal(res.matchedRows[0].employeeId, emp1.id);
  assert.equal(res.matchedRows[0].amount, 27_500_000);
  assert.equal(res.matchedRows[0].unitType, 'خبر و فضای مجازی');
});

test('importPayslipsFromRows round-trips both single formal payslip and multi-period batch payslip workbooks', async () => {
  const { calculatePayrollReport } = await import('./payroll');
  const { buildEmployeePayslipXlsx, buildBatchPayslipsXlsx } = await import('./xlsxExport');
  const { importPayslipsFromRows } = await import('./xlsxImport');

  const report8 = calculatePayrollReport(
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    INITIAL_SEED_STATE.loans,
    INITIAL_SEED_STATE.settings,
    '1405-08',
    false,
    INITIAL_SEED_STATE.manualPayments ?? []
  );

  // 1. Formal single-employee payslip round-trip
  const singleSlip = report8.payslips[0];
  const singleBytes = buildEmployeePayslipXlsx(singleSlip, INITIAL_SEED_STATE.settings);
  const singleRows = await parseXlsxWorkbookRows(singleBytes);
  const singleRes = importPayslipsFromRows(
    singleRows,
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    '1405-08'
  );
  assert.equal(singleRes.matchedCount, 1);
  assert.equal(singleRes.timesheetsToUpsert[0].employeeId, singleSlip.employee.id);
  assert.equal(singleRes.timesheetsToUpsert[0].periodKey, '1405-08');

  // 2. Multi-period batch payslips round-trip (edit overtime in period 1405-08 and 1405-09)
  const report9 = calculatePayrollReport(
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    INITIAL_SEED_STATE.loans,
    INITIAL_SEED_STATE.settings,
    '1405-09',
    false,
    INITIAL_SEED_STATE.manualPayments ?? []
  );
  const batchBytes = buildBatchPayslipsXlsx([
    { payslip: report8.payslips[0], settings: INITIAL_SEED_STATE.settings },
    { payslip: report9.payslips[0], settings: INITIAL_SEED_STATE.settings },
  ]);
  const batchRows = await parseXlsxWorkbookRows(batchBytes);
  const otCol = batchRows[0].indexOf('ساعت اضافه‌کاری');
  assert.ok(otCol >= 0);
  batchRows[1][otCol] = '12';
  batchRows[2][otCol] = '19';

  const batchRes = importPayslipsFromRows(
    batchRows,
    INITIAL_SEED_STATE.employees,
    INITIAL_SEED_STATE.timesheets,
    '1405-08'
  );
  assert.equal(batchRes.matchedCount, 2);
  const ts8 = batchRes.timesheetsToUpsert.find((t) => t.periodKey === '1405-08');
  const ts9 = batchRes.timesheetsToUpsert.find((t) => t.periodKey === '1405-09');
  assert.equal(ts8?.overtimeHours, 12);
  assert.equal(ts9?.overtimeHours, 19);
});

test('decree XLSX export/import round-trip preserves effective values and applies edits', async () => {
  const periodDays = 30;
  const activeEmployees = INITIAL_SEED_STATE.employees.filter((e) => e.isActive);
  assert.ok(activeEmployees.length >= 2);

  const bytes = buildDecreesXlsx(INITIAL_SEED_STATE.employees, periodDays, {
    includeRowIndex: true,
  });
  const rows = await parseXlsxWorkbookRows(bytes);
  assert.deepEqual(rows[0].slice(1, 7), [
    'شماره کارمندی',
    'نام و نام خانوادگی',
    'مبلغ',
    'محاسبه حقوق روزانه',
    'سنوات',
    'محاسبه مبنای کارکرد',
  ]);

  // 1) رَوند کامل بدون تغییر: مقادیر مؤثر (دستی/خودکار) بعد از ورود حفظ می‌شوند.
  const roundTrip = importDecreesFromRows(
    rows,
    INITIAL_SEED_STATE.employees,
    periodDays
  );
  assert.equal(roundTrip.matchedCount, activeEmployees.length);
  for (const emp of activeEmployees) {
    const update = roundTrip.updates.find((u) => u.employeeId === emp.id);
    assert.ok(update, `update missing for ${emp.fullName}`);
    const after = resolveEmployeeDecreeWorkDayRate(
      {
        baseMonthlySalary: update.baseMonthlySalary,
        contractBaseSalary: update.baseMonthlySalary,
        dailySeniority: update.dailySeniority,
        seniorityAllowance: update.seniorityAllowance,
        dailyFee: update.dailyFee,
        manualOneDayPay: update.manualOneDayPay,
        employmentType: emp.employmentType,
        decreeRegistered: true,
      },
      periodDays
    );
    const before = resolveDecreeExportFigures(emp, periodDays);
    assert.equal(update.baseMonthlySalary, before.base);
    assert.equal(update.dailySeniority, before.dailySeniority);
    assert.equal(Math.round(after.oneDayRate), before.dailyPay);
    assert.equal(Math.round(after.calculatedOneDayRate), before.workBasis);
  }

  // 2) ویرایش مبلغ، حقوق روزانه، سنوات و مبنای کارکرد از داخل اکسل اعمال می‌شود.
  const editRows = rows.map((r) => [...r]);
  const target = activeEmployees[0];
  const targetRowIdx = editRows.findIndex(
    (r, i) => i > 0 && (r[1] ?? '').trim() === String(target.personnelCode).trim()
  );
  assert.ok(targetRowIdx > 0, 'target row not found by personnel code');
  editRows[targetRowIdx][3] = '20000000';
  editRows[targetRowIdx][4] = '900000';
  editRows[targetRowIdx][5] = '40000';
  editRows[targetRowIdx][6] = '700000';

  const editRes = importDecreesFromRows(
    editRows,
    INITIAL_SEED_STATE.employees,
    periodDays
  );
  const edited = editRes.updates.find((u) => u.employeeId === target.id);
  assert.ok(edited);
  assert.equal(edited.baseMonthlySalary, 20_000_000);
  assert.equal(edited.dailySeniority, 40_000);
  assert.equal(edited.seniorityAllowance, 40_000 * periodDays);
  assert.equal(edited.dailyFee, 700_000);
  assert.equal(edited.manualOneDayPay, 900_000);

  // 3) ردیف بدون تطبیق گزارش می‌شود.
  editRows.push([
    '',
    '999999',
    'کارمند ناشناس تستی',
    '1000000',
    '500000',
    '1000',
    '400000',
  ]);
  const res3 = importDecreesFromRows(
    editRows,
    INITIAL_SEED_STATE.employees,
    periodDays
  );
  assert.ok(res3.notFoundNames.includes('کارمند ناشناس تستی'));
  assert.ok(res3.skippedRowCount >= 1);
});




