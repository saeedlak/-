import type {
  Employee,
  EmploymentType,
  Gender,
  ManualSalaryMode,
  ManualSalaryPayment,
  MaritalStatus,
  MonthlyTimesheet,
  OvertimeBaseMode,
  SalaryCalculationMode,
} from '../types/payroll';
import {
  DEFAULT_ALLOWANCE_FLAGS,
  JALALI_MONTHS,
  SALARY_TIER_LABELS,
  type SalaryTierTuple,
  composeEmployeeFullName,
  createEmptyTimesheet,
  detectBankFromSheba,
  formatPeriodKey,
  normalizeCustomTierAmounts,
  normalizeManualSalaries,
  resolveEmployeeContractBaseSalary,
  resolveEmployeeDecreeWorkDayRate,
  resolveEmployeeNameParts,
  resolveEmployeeSeniority,
  splitPersianFullName,
  sumCustomTierAmounts,
  sumManualSalaries,
  toEnglishDigits,
} from './payroll';

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function excelColLettersToIndex(colRef: string): number {
  let idx = 0;
  for (let i = 0; i < colRef.length; i += 1) {
    const code = colRef.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    }
  }
  return Math.max(0, idx - 1);
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const stream = new Blob([copy.buffer])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  }
  // Fallback for Node.js environments lacking DecompressionStream
  const nodeZlib = await import('node:zlib');
  const out = nodeZlib.inflateRawSync(compressed);
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/**
 * Parses an OOXML .xlsx ZIP archive supporting both STORE (method 0) and DEFLATE (method 8)
 * entries via Central Directory headers (works even when Excel uses data descriptors).
 */
async function extractZipXmlEntries(
  zipBytes: Uint8Array
): Promise<Map<string, string>> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const files = new Map<string, string>();

  // Locate End of Central Directory (0x06054b50) from the end
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = view.getUint16(eocdOffset + 10, true);
    let cdOffset = view.getUint32(eocdOffset + 16, true);

    for (let i = 0; i < totalEntries && cdOffset + 46 <= zipBytes.length; i += 1) {
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
      const compMethod = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localHeaderOffset = view.getUint32(cdOffset + 42, true);

      const entryName = decoder.decode(
        zipBytes.slice(cdOffset + 46, cdOffset + 46 + nameLen)
      );
      cdOffset += 46 + nameLen + extraLen + commentLen;

      if (
        !entryName.endsWith('.xml') &&
        !entryName.endsWith('.rels')
      ) {
        continue;
      }

      if (localHeaderOffset + 30 <= zipBytes.length) {
        const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        const compressed = zipBytes.slice(dataStart, dataStart + compSize);
        if (compMethod === 0) {
          files.set(entryName, decoder.decode(compressed));
        } else if (compMethod === 8) {
          const inflated = await inflateRawBytes(compressed);
          files.set(entryName, decoder.decode(inflated));
        }
      }
    }
    return files;
  }

  // Fallback linear local header scan if EOCD not found
  let offset = 0;
  while (offset + 30 <= zipBytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const compMethod = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zipBytes.slice(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const compressed = zipBytes.slice(dataStart, dataStart + compSize);
    if (compMethod === 0) {
      files.set(name, decoder.decode(compressed));
    } else if (compMethod === 8) {
      const inflated = await inflateRawBytes(compressed);
      files.set(name, decoder.decode(inflated));
    }
    offset = dataStart + compSize;
  }
  return files;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let match: RegExpExecArray | null;
  while ((match = siRegex.exec(xml)) !== null) {
    const inner = match[1];
    const tParts: string[] = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      tParts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(tParts.join(''));
  }
  return strings;
}

export async function parseXlsxWorkbookRows(
  bytes: Uint8Array
): Promise<string[][]> {
  const files = await extractZipXmlEntries(bytes);
  const sharedStrings = parseSharedStrings(files.get('xl/sharedStrings.xml'));
  const sheetXml =
    files.get('xl/worksheets/sheet1.xml') ??
    Array.from(files.entries()).find(([k]) =>
      k.startsWith('xl/worksheets/sheet')
    )?.[1];

  if (!sheetXml) {
    throw new Error('فایل اکسل فاقد کاربرگ معتبر است.');
  }

  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  let fallbackColIdx = 0;

  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowBody = rowMatch[1];
    const rowCells: string[] = [];
    fallbackColIdx = 0;

    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cellMatch[1];
      const inner = cellMatch[2] ?? '';
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch
        ? excelColLettersToIndex(refMatch[1].toUpperCase())
        : fallbackColIdx;
      fallbackColIdx = colIdx + 1;

      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch ? typeMatch[1] : '';

      let valueText = '';
      if (cellType === 'inlineStr') {
        const tMatches = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
        valueText = tMatches
          .map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, '')))
          .join('');
      } else if (cellType === 's') {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        const sIdx = vMatch ? Number(vMatch[1]) : -1;
        valueText = Number.isInteger(sIdx) ? sharedStrings[sIdx] ?? '' : '';
      } else if (cellType === 'str') {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        valueText = vMatch ? decodeXmlEntities(vMatch[1]) : '';
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        valueText = vMatch ? decodeXmlEntities(vMatch[1]) : '';
      }

      while (rowCells.length <= colIdx) {
        rowCells.push('');
      }
      rowCells[colIdx] = valueText.trim();
    }

    if (rowCells.some((c) => c !== '')) {
      rows.push(rowCells);
    }
  }

  return rows;
}

export function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? '';
  const delimiter =
    firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(current.trim());
      current = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i += 1;
      }
      row.push(current.trim());
      if (row.some((c) => c !== '')) {
        rows.push(row);
      }
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current.trim());
    if (row.some((c) => c !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

export async function parseSpreadsheetFile(file: File): Promise<string[][]> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt')) {
    const text = await file.text();
    return parseCsvRows(text);
  }
  const buffer = await file.arrayBuffer();
  return parseXlsxWorkbookRows(new Uint8Array(buffer));
}

function parseExcelNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const eng = toEnglishDigits(raw.trim()).replace(/,/g, '').replace(/\s+/g, '');
  if (!eng) return 0;
  const parsed = Number(eng);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function normalizeHeaderText(raw: string): string {
  return toEnglishDigits(raw)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseSalaryModeText(raw: string | undefined): SalaryCalculationMode | null {
  if (!raw) return null;
  const text = normalizeHeaderText(raw);
  if (text.includes('دستی') || text.includes('توافقی')) return 'manual';
  if (text.includes('ثابت')) return 'fixed';
  if (text.includes('تقسیم') || text.includes('روزانه') || text.includes('پایه')) {
    return 'daily-divided';
  }
  return null;
}

export interface TierImportResult {
  updatedEmployees: Employee[];
  matchedEmployeeCount: number;
  skippedRowsCount: number;
  formatDetected: 'table-8-tiers' | 'three-column';
}

/**
 * Imports manual 8-tier salary data from parsed spreadsheet rows back into employees.
 * Supports:
 * 1. Table-format .xlsx / .csv exported by buildSalaryTiersTableXlsx (matching header names or exact column positions)
 * 2. 3-column accounting format (کد / کد-۱ | نام - عنوان ردیف | مبلغ)
 */
export function importManualTiersFromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  employees: ReadonlyArray<Employee>
): TierImportResult {
  if (rows.length === 0) {
    return {
      updatedEmployees: [...employees],
      matchedEmployeeCount: 0,
      skippedRowsCount: 0,
      formatDetected: 'table-8-tiers',
    };
  }

  const byCode = new Map<string, Employee>();
  const byName = new Map<string, Employee>();
  for (const emp of employees) {
    byCode.set(toEnglishDigits(emp.personnelCode.trim()).toLowerCase(), emp);
    byName.set(normalizeHeaderText(emp.fullName), emp);
  }

  const TIER_HEADER_ALIASES: ReadonlyArray<ReadonlyArray<string>> = [
    ['تولید صدا', 'تولید سیما'],
    ['تامین پخش صدا', 'تامین و پخش صدا'],
    ['تعمیر و پخش سیما', 'تامین و پخش سیما', 'تعمیر پخش سیما'],
    ['تولید سیما جیم'],
    ['متمرکز و پاداش', 'متمرکز پاداش'],
    ['تولید سیمادار', 'تولید سیما دال'],
    ['خبر'],
    ['فضای مجازی'],
  ];
  const normalizedTierLabels = SALARY_TIER_LABELS.map((l) => normalizeHeaderText(l));
  const normalizedTierAliasGroups = TIER_HEADER_ALIASES.map((group) =>
    group.map((l) => normalizeHeaderText(l))
  );
  const firstRowNorm = rows[0].map((c) => normalizeHeaderText(c));
  const tierColIndices = normalizedTierAliasGroups.map((aliases) =>
    firstRowNorm.findIndex((h) =>
      aliases.some((lbl) => h === lbl || h.includes(lbl))
    )
  );
  const codeColIdx = firstRowNorm.findIndex(
    (h) => h === 'کد پرسنلی' || h === 'کد' || h.includes('کد پرسنلی')
  );
  const nameColIdx = firstRowNorm.findIndex(
    (h) => h.includes('نام و نام خانوادگی') || h === 'نام' || h.includes('نام کارمند')
  );
  const modeColIdx = firstRowNorm.findIndex((h) => h.includes('روش محاسبه'));

  const totalColIdx = firstRowNorm.findIndex(
    (h) => h.includes('جمع کل') || h === 'مجموع' || h === 'جمع'
  );
  const contractColIdx = firstRowNorm.findIndex(
    (h) => h.includes('قرارداد')
  );

  // Any extra columns not matching metadata/standard tiers/total are custom معاونت/واحد columns
  const knownMetaCols = new Set<number>(
    [
      codeColIdx,
      nameColIdx,
      modeColIdx,
      contractColIdx,
      totalColIdx,
      ...tierColIndices,
    ].filter((idx) => idx >= 0)
  );
  const customColEntries: Array<{ colIdx: number; label: string }> = [];
  if (tierColIndices.filter((idx) => idx >= 0).length >= 3) {
    rows[0].forEach((rawHeader, idx) => {
      const trimmed = rawHeader.replace(/\s+/g, ' ').trim();
      if (!trimmed || knownMetaCols.has(idx)) return;
      customColEntries.push({ colIdx: idx, label: trimmed });
    });
  }

  const matchedTierCount = tierColIndices.filter((idx) => idx >= 0).length;
  const matchedAnyTierHeader = matchedTierCount > 0;
  const isTableFormat =
    matchedTierCount >= 3 ||
    (rows[0].length >= 4 &&
      (matchedAnyTierHeader || contractColIdx >= 0) &&
      (codeColIdx >= 0 || nameColIdx >= 0)) ||
    (rows[0].length >= 10 && (codeColIdx >= 0 || nameColIdx >= 0));

  const tierUpdates = new Map<
    string,
    {
      tiers: SalaryTierTuple;
      customTierAmounts: Record<string, number>;
      mode?: SalaryCalculationMode;
      contract?: { employmentType: EmploymentType; customContractTitle?: string };
    }
  >();
  let skippedRowsCount = 0;

  if (isTableFormat) {
    const startIdx =
      codeColIdx >= 0 || nameColIdx >= 0 || matchedAnyTierHeader
        ? 1
        : 0;

    for (let r = startIdx; r < rows.length; r += 1) {
      const row = rows[r];
      const rawCode = toEnglishDigits(
        (row[codeColIdx >= 0 ? codeColIdx : 0] ?? '').trim()
      ).toLowerCase();
      const rawName = normalizeHeaderText(
        row[nameColIdx >= 0 ? nameColIdx : 1] ?? ''
      );

      // Skip totals / summary footer rows
      if (rawCode.startsWith('جمع') || rawName.startsWith('جمع کل')) {
        continue;
      }

      const emp = byCode.get(rawCode) ?? byName.get(rawName);
      if (!emp) {
        skippedRowsCount += 1;
        continue;
      }

      const tiers: SalaryTierTuple = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let t = 0; t < SALARY_TIER_LABELS.length; t += 1) {
        const colIdx =
          tierColIndices[t] >= 0
            ? tierColIndices[t]
            : matchedAnyTierHeader
              ? -1
              : 4 + t;
        tiers[t] = colIdx >= 0 ? parseExcelNumber(row[colIdx]) : 0;
      }

      const customTierAmounts: Record<string, number> = {};
      for (const customCol of customColEntries) {
        const val = parseExcelNumber(row[customCol.colIdx]);
        if (val > 0) {
          customTierAmounts[customCol.label] = val;
        }
      }

      const parsedMode =
        modeColIdx >= 0 ? parseSalaryModeText(row[modeColIdx]) : null;
      const parsedContract =
        contractColIdx >= 0 && (row[contractColIdx] ?? '').trim()
          ? parseEmploymentTypeText(row[contractColIdx])
          : null;
      const total = sumManualSalaries(tiers) + sumCustomTierAmounts(customTierAmounts);
      if (total > 0 || parsedMode || parsedContract) {
        tierUpdates.set(emp.id, {
          tiers:
            total > 0
              ? tiers
              : normalizeManualSalaries(
                  emp.manualSalaries,
                  emp.baseMonthlySalary,
                  emp.customTierAmounts
                ),
          customTierAmounts:
            total > 0
              ? customTierAmounts
              : normalizeCustomTierAmounts(emp.customTierAmounts),
          mode: parsedMode ?? undefined,
          contract: parsedContract ?? undefined,
        });
      }
    }

    const updatedEmployees = employees.map((emp) => {
      const upd = tierUpdates.get(emp.id);
      if (!upd) return emp;
      const total =
        sumManualSalaries(upd.tiers) + sumCustomTierAmounts(upd.customTierAmounts);
      return {
        ...emp,
        baseMonthlySalary: total > 0 ? total : emp.baseMonthlySalary,
        manualSalaries: upd.tiers,
        customTierAmounts: upd.customTierAmounts,
        salaryCalculationMode: upd.mode ?? emp.salaryCalculationMode,
        employmentType: upd.contract?.employmentType ?? emp.employmentType,
        customContractTitle:
          upd.contract?.employmentType === 'custom'
            ? upd.contract.customContractTitle ?? emp.customContractTitle
            : upd.contract
              ? ''
              : emp.customContractTitle,
      };
    });

    return {
      updatedEmployees,
      matchedEmployeeCount: tierUpdates.size,
      skippedRowsCount,
      formatDetected: 'table-8-tiers',
    };
  }

  // Otherwise handle 3-column format (کد / کد-۱ | نام - عنوان ردیف | مبلغ)
  const hasHeader =
    firstRowNorm[0]?.includes('کد') ||
    firstRowNorm[1]?.includes('نام') ||
    firstRowNorm[2]?.includes('مبلغ');
  const startRow = hasHeader ? 1 : 0;

  for (let r = startRow; r < rows.length; r += 1) {
    const row = rows[r];
    if (row.length < 3) {
      skippedRowsCount += 1;
      continue;
    }
    const rawCode = toEnglishDigits((row[0] ?? '').trim());
    const baseCode = rawCode.replace(/-\d+$/, '').toLowerCase();
    const rawTitle = row[1] ?? '';
    const amount = parseExcelNumber(row[2]);

    const namePart = rawTitle.split('-')[0]?.trim() ?? '';
    const emp =
      byCode.get(baseCode) ?? byName.get(normalizeHeaderText(namePart));
    if (!emp || amount <= 0) {
      skippedRowsCount += 1;
      continue;
    }

    const existing = tierUpdates.get(emp.id)?.tiers ?? [0, 0, 0, 0, 0, 0, 0, 0];
    const normTitle = normalizeHeaderText(rawTitle);
    let tierIdx = normalizedTierLabels.findIndex((lbl) => normTitle.includes(lbl));
    if (tierIdx < 0) {
      tierIdx = normalizedTierAliasGroups.findIndex((aliases) =>
        aliases.some((lbl) => normTitle.includes(lbl))
      );
    }
    if (tierIdx < 0) {
      // Fall back to sub-code index if present, or first empty slot
      const subMatch = rawCode.match(/-(\d+)$/);
      const subIdx = subMatch ? Number(subMatch[1]) : 0;
      tierIdx = subIdx >= 0 && subIdx < 8 ? subIdx : existing.findIndex((v) => v === 0);
      if (tierIdx < 0) tierIdx = 0;
    }
    existing[tierIdx] += amount;
    tierUpdates.set(emp.id, { tiers: existing, customTierAmounts: {} });
  }

  const updatedEmployees = employees.map((emp) => {
    const upd = tierUpdates.get(emp.id);
    if (!upd) return emp;
    const total = sumManualSalaries(upd.tiers);
    return {
      ...emp,
      baseMonthlySalary: total > 0 ? total : emp.baseMonthlySalary,
      manualSalaries: upd.tiers,
    };
  });

  return {
    updatedEmployees,
    matchedEmployeeCount: tierUpdates.size,
    skippedRowsCount,
    formatDetected: 'three-column',
  };
}

function buildEmployeeLookup(employees: ReadonlyArray<Employee>) {
  const byCode = new Map<string, Employee>();
  const byNationalId = new Map<string, Employee>();
  const byName = new Map<string, Employee>();
  const lastNameCounts = new Map<string, number>();
  const byLastNameRaw = new Map<string, Employee>();

  for (const emp of employees) {
    const codeKey = toEnglishDigits(emp.personnelCode.trim()).toLowerCase();
    if (codeKey) {
      byCode.set(codeKey, emp);
    }
    if (emp.nationalId?.trim()) {
      byNationalId.set(toEnglishDigits(emp.nationalId.trim()).toLowerCase(), emp);
    }
    const fullNorm = normalizeHeaderText(emp.fullName);
    if (fullNorm) {
      byName.set(fullNorm, emp);
    }
    const { lastName } = resolveEmployeeNameParts(emp);
    const normLast = normalizeHeaderText(lastName || splitPersianFullName(emp.fullName).lastName);
    if (normLast) {
      lastNameCounts.set(normLast, (lastNameCounts.get(normLast) ?? 0) + 1);
      byLastNameRaw.set(normLast, emp);
    }
  }

  const byLastNameUnique = new Map<string, Employee>();
  for (const [normLast, count] of lastNameCounts.entries()) {
    if (count === 1) {
      const emp = byLastNameRaw.get(normLast);
      if (emp) byLastNameUnique.set(normLast, emp);
    }
  }

  return { byCode, byNationalId, byName, byLastNameUnique };
}

function findMatchedEmployee(
  lookup: ReturnType<typeof buildEmployeeLookup>,
  rawCode: string,
  rawNationalId: string,
  rawName: string,
  rawLastName = ''
): Employee | undefined {
  const titleNamePart = rawName.split('-')[0]?.trim() ?? '';
  const normCombined = normalizeHeaderText(rawName);
  const normTitlePart = normalizeHeaderText(titleNamePart);
  const normLast = normalizeHeaderText(rawLastName || titleNamePart || rawName);

  return (
    (rawCode ? lookup.byCode.get(rawCode) : undefined) ??
    (rawNationalId ? lookup.byNationalId.get(rawNationalId) : undefined) ??
    lookup.byName.get(normTitlePart) ??
    lookup.byName.get(normCombined) ??
    lookup.byLastNameUnique.get(normLast)
  );
}

export interface EmployeeContractUpdate {
  employeeId: string;
  employmentType: EmploymentType;
  customContractTitle?: string;
}

export interface PayrollExcelImportResult {
  timesheetsToUpsert: MonthlyTimesheet[];
  manualPaymentsToAdd: Array<Omit<ManualSalaryPayment, 'id' | 'createdAt'>>;
  employeeContractUpdates?: EmployeeContractUpdate[];
  matchedCount: number;
  skippedCount: number;
}

/**
 * Imports monthly salary payments or worked days/entered salary from Excel (.xlsx / .csv) rows.
 * Supports:
 * - «ردیف | نام و نام خانوادگی (یا نام خانوادگی) | مبلغ | محل خدمت» (with or without headers)
 * - Separate «نام» + «نام خانوادگی» columns (including 14-column detailed export)
 * - 3-column accounting format (کد پرسنلی | نام - شرح | مبلغ)
 */
export function importPayrollAmountsFromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  employees: ReadonlyArray<Employee>,
  existingTimesheets: ReadonlyArray<MonthlyTimesheet>,
  periodKey: string,
  targetMode: 'manual-payments' | 'timesheet-entered-salary'
): PayrollExcelImportResult {
  if (rows.length === 0) {
    return {
      timesheetsToUpsert: [],
      manualPaymentsToAdd: [],
      matchedCount: 0,
      skippedCount: 0,
    };
  }

  const lookup = buildEmployeeLookup(employees);

  const tsMap = new Map<string, MonthlyTimesheet>();
  for (const ts of existingTimesheets) {
    if (ts.periodKey === periodKey) {
      tsMap.set(ts.employeeId, ts);
    }
  }

  const firstNorm = rows[0].map((c) => normalizeHeaderText(c));
  const rowIndexCol = firstNorm.findIndex((h) => h === 'ردیف' || h === 'شماره ردیف');
  const codeCol = firstNorm.findIndex(
    (h) => h === 'کد پرسنلی' || h === 'کد' || h.includes('کد پرسنلی')
  );
  const nationalIdCol = firstNorm.findIndex(
    (h) => h.includes('کد ملی') || h.includes('پاسپورت')
  );
  const firstNameCol = firstNorm.findIndex((h) => h === 'نام' || h === 'نام کوچک');
  const lastNameCol = firstNorm.findIndex(
    (h) => h === 'نام خانوادگی' || h === 'فامیلی'
  );
  const fullNameCol = firstNorm.findIndex(
    (h) =>
      h.includes('نام و نام خانوادگی') ||
      h.includes('نام کارمند') ||
      (firstNameCol < 0 && lastNameCol < 0 && h.includes('نام'))
  );
  const amountCol = firstNorm.findIndex(
    (h) =>
      h.includes('مجموع پرداختی') ||
      h.includes('مبلغ') ||
      h.includes('پرداختی') ||
      h.includes('خالص') ||
      h.includes('جمع کل') ||
      (h.includes('حقوق') && !h.includes('حقوق دوم'))
  );
  const unitCol = firstNorm.findIndex(
    (h) =>
      h.includes('محل خدمت') ||
      h.includes('نوع استخدام') ||
      h === 'بخش' ||
      h === 'واحد'
  );
  const descCol = firstNorm.findIndex(
    (h) => h.includes('توضیحات') || h.includes('شرح') || h.includes('بابت')
  );
  const hazardCol = firstNorm.findIndex((h) => h.includes('زیان'));
  const nonCalloutCol = firstNorm.findIndex((h) => h.includes('آفیش'));
  const termDateCol = firstNorm.findIndex((h) => h.includes('تاریخ ترک'));
  const secondBonusCol = firstNorm.findIndex(
    (h) => h.includes('حقوق دوم') || h.includes('پاداش غیر مستمر')
  );
  const deduction1Col = firstNorm.findIndex((h) => h.includes('کسورات'));
  const commuteCol = firstNorm.findIndex((h) => h.includes('ایاب'));
  const daysCol = firstNorm.findIndex((h) => h.includes('کارکرد'));
  const contractCol = firstNorm.findIndex((h) => h.includes('قرارداد'));

  const firstRowHasNumericMoney = rows[0].some((c) => {
    const cleaned = toEnglishDigits(c.trim()).replace(/,/g, '');
    return /^\d{4,}$/.test(cleaned);
  });

  const hasHeader =
    !firstRowHasNumericMoney &&
    (rowIndexCol >= 0 ||
      codeCol >= 0 ||
      nationalIdCol >= 0 ||
      firstNameCol >= 0 ||
      lastNameCol >= 0 ||
      fullNameCol >= 0 ||
      amountCol >= 0 ||
      unitCol >= 0 ||
      daysCol >= 0 ||
      contractCol >= 0);
  const startRow = hasHeader ? 1 : 0;

  const [y, m] = periodKey.split('-');
  const defaultPayDate = `${y}/${m}/25`;

  const manualPaymentsToAdd: Array<Omit<ManualSalaryPayment, 'id' | 'createdAt'>> = [];
  const upsertedMap = new Map<string, MonthlyTimesheet>();
  const contractUpdateMap = new Map<string, EmployeeContractUpdate>();
  let matchedCount = 0;
  let skippedCount = 0;

  for (let r = startRow; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    let rawCode = '';
    if (codeCol >= 0) {
      rawCode = toEnglishDigits((row[codeCol] ?? '').trim())
        .replace(/-\d+$/, '')
        .toLowerCase();
    } else if (!hasHeader && rowIndexCol < 0) {
      const col0 = toEnglishDigits((row[0] ?? '').trim())
        .replace(/-\d+$/, '')
        .toLowerCase();
      if (lookup.byCode.has(col0)) {
        rawCode = col0;
      }
    }

    const rawNationalId =
      nationalIdCol >= 0
        ? toEnglishDigits((row[nationalIdCol] ?? '').trim()).toLowerCase()
        : '';

    let rawName = '';
    let rawLastName = '';
    if (firstNameCol >= 0 && lastNameCol >= 0 && firstNameCol !== lastNameCol) {
      const fn = (row[firstNameCol] ?? '').trim();
      const ln = (row[lastNameCol] ?? '').trim();
      rawName = `${fn} ${ln}`.trim();
      rawLastName = ln;
    } else if (fullNameCol >= 0) {
      rawName = (row[fullNameCol] ?? '').trim();
      rawLastName = rawName;
    } else if (lastNameCol >= 0) {
      rawName = (row[lastNameCol] ?? '').trim();
      rawLastName = rawName;
    } else if (firstNameCol >= 0) {
      rawName = (row[firstNameCol] ?? '').trim();
    } else {
      rawName = (row[1] ?? '').trim();
      rawLastName = rawName;
    }

    if (
      rawCode.startsWith('جمع') ||
      normalizeHeaderText(rawName).startsWith('جمع کل') ||
      normalizeHeaderText(row[0] ?? '').startsWith('جمع کل')
    ) {
      continue;
    }

    const emp = findMatchedEmployee(
      lookup,
      rawCode,
      rawNationalId,
      rawName,
      rawLastName
    );

    if (!emp) {
      skippedCount += 1;
      continue;
    }

    const amountIdx =
      amountCol >= 0
        ? amountCol
        : !hasHeader && row.length >= 4
          ? 2
          : row.length >= 3
            ? row.length - 1
            : 2;
    const amount = parseExcelNumber(row[amountIdx]);
    const workedDays =
      daysCol >= 0 ? Number(toEnglishDigits(row[daysCol] ?? '')) || 0 : 0;

    const parsedContract =
      contractCol >= 0 && (row[contractCol] ?? '').trim()
        ? parseEmploymentTypeText(row[contractCol])
        : null;

    if (amount <= 0 && workedDays <= 0 && !parsedContract) {
      skippedCount += 1;
      continue;
    }

    matchedCount += 1;
    if (parsedContract) {
      contractUpdateMap.set(emp.id, {
        employeeId: emp.id,
        employmentType: parsedContract.employmentType,
        customContractTitle: parsedContract.customContractTitle,
      });
    }

    if (targetMode === 'manual-payments') {
      if (amount > 0) {
        const rawDesc = descCol >= 0 ? (row[descCol] ?? '').trim() : '';
        const descPart =
          rawDesc ||
          (rawName.includes('-')
            ? rawName.split('-').slice(1).join('-').trim()
            : 'ورود گروهی از فایل اکسل');
        const resolvedLocationCol =
          unitCol >= 0 ? unitCol : !hasHeader && row.length >= 4 ? 3 : -1;
        const rawLocation =
          resolvedLocationCol >= 0 ? (row[resolvedLocationCol] ?? '').trim() : '';

        manualPaymentsToAdd.push({
          employeeId: emp.id,
          periodKey,
          amount,
          mode: 'override',
          paymentDate: defaultPayDate,
          description: descPart || 'ورود گروهی از فایل اکسل',
          referenceCode: rawCode || emp.personnelCode,
          unitType: rawLocation || undefined,
          workLocation: rawLocation || undefined,
          hazardPay: hazardCol >= 0 ? parseExcelNumber(row[hazardCol]) : undefined,
          nonCalloutPay:
            nonCalloutCol >= 0 ? parseExcelNumber(row[nonCalloutCol]) : undefined,
          terminationDate:
            termDateCol >= 0 ? (row[termDateCol] ?? '').trim() || undefined : undefined,
          secondSalaryBonus:
            secondBonusCol >= 0 ? parseExcelNumber(row[secondBonusCol]) : undefined,
          deduction1:
            deduction1Col >= 0 ? parseExcelNumber(row[deduction1Col]) : undefined,
          commuteAllowance:
            commuteCol >= 0 ? parseExcelNumber(row[commuteCol]) : undefined,
        });
      }
    } else if (amount > 0 || workedDays > 0) {
      const baseTs =
        upsertedMap.get(emp.id) ??
        tsMap.get(emp.id) ??
        createEmptyTimesheet(emp.id, periodKey);
      upsertedMap.set(emp.id, {
        ...baseTs,
        enteredSalary: amount > 0 ? amount : baseTs.enteredSalary,
        workingDays: workedDays > 0 ? workedDays : baseTs.workingDays,
      });
    }
  }

  return {
    timesheetsToUpsert: Array.from(upsertedMap.values()),
    manualPaymentsToAdd,
    employeeContractUpdates: Array.from(contractUpdateMap.values()),
    matchedCount,
    skippedCount,
  };
}

export interface ManualSalary2ImportedRow {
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
  splitPayments?: Array<{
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
  }>;
}

export interface ManualSalary2ExcelImportResult {
  matchedRows: ManualSalary2ImportedRow[];
  employeeContractUpdates?: EmployeeContractUpdate[];
  matchedCount: number;
  skippedCount: number;
}

function parseManualPaymentModeText(
  raw: string | undefined,
  fallback: ManualSalaryMode
): ManualSalaryMode {
  if (!raw) return fallback;
  const text = normalizeHeaderText(raw);
  if (text.includes('مجزا') || text.includes('اضافه')) return 'additional';
  if (text.includes('جایگزین') || text.includes('توافقی')) return 'override';
  return fallback;
}

/**
 * Imports employee salaries for «پرداخت حقوق دستی ۲» from:
 * 1. Exported RTL table (.xlsx/.csv) or 14-column detailed export
 * 2. «ردیف | نام خانوادگی (یا نام و نام خانوادگی) | مبلغ | محل خدمت» (with or without header)
 * 3. 3-column accounting sheets (کد | نام | مبلغ)
 * 4. Simple 2-column sheets (نام یا کد | مبلغ حقوق)
 */
export function importManualSalary2FromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  employees: ReadonlyArray<Employee>,
  defaultMode: ManualSalaryMode = 'override'
): ManualSalary2ExcelImportResult {
  if (rows.length === 0) {
    return { matchedRows: [], matchedCount: 0, skippedCount: 0 };
  }

  const lookup = buildEmployeeLookup(employees);

  const firstNorm = rows[0].map((c) => normalizeHeaderText(c));
  const rowIndexCol = firstNorm.findIndex((h) => h === 'ردیف' || h === 'شماره ردیف');
  let codeCol = firstNorm.findIndex(
    (h) => h === 'کد پرسنلی' || h === 'کد' || h.includes('کد پرسنلی')
  );
  if (codeCol < 0) {
    codeCol = firstNorm.findIndex(
      (h) => h.includes('کد') && !h.includes('ملی')
    );
  }
  const nationalIdCol = firstNorm.findIndex(
    (h) => h.includes('کد ملی') || h.includes('پاسپورت')
  );
  const firstNameCol = firstNorm.findIndex((h) => h === 'نام' || h === 'نام کوچک');
  const lastNameCol = firstNorm.findIndex(
    (h) => h === 'نام خانوادگی' || h === 'فامیلی'
  );
  const fullNameCol = firstNorm.findIndex(
    (h) =>
      h.includes('نام و نام خانوادگی') ||
      h.includes('نام کارمند') ||
      (firstNameCol < 0 && lastNameCol < 0 && h.includes('نام'))
  );
  const modeCol = firstNorm.findIndex(
    (h) => h.includes('نحوه محاسبه') || h.includes('نوع پرداخت')
  );
  const unitCol = firstNorm.findIndex(
    (h) =>
      h.includes('محل خدمت') ||
      h.includes('نوع استخدام') ||
      h === 'بخش' ||
      h === 'واحد'
  );
  // Prefer explicit manual salary / مجموع پرداختی header over baseMonthlySalary
  let amountCol = firstNorm.findIndex(
    (h) =>
      h.includes('مبلغ حقوق دستی') ||
      h.includes('حقوق دستی') ||
      h.includes('مجموع پرداختی') ||
      h.includes('پرداختی') ||
      h.includes('خالص')
  );
  if (amountCol < 0) {
    amountCol = firstNorm.findIndex(
      (h) =>
        h.includes('مبلغ') ||
        (h.includes('حقوق') &&
          !h.includes('حقوق پایه') &&
          !h.includes('حقوق دوم'))
    );
  }
  if (amountCol < 0) {
    amountCol = firstNorm.findIndex(
      (h) => h.includes('حقوق') && !h.includes('حقوق دوم')
    );
  }
  const descCol = firstNorm.findIndex(
    (h) => h.includes('توضیحات') || h.includes('شرح') || h.includes('بابت')
  );
  const hazardCol = firstNorm.findIndex((h) => h.includes('زیان'));
  const nonCalloutCol = firstNorm.findIndex((h) => h.includes('آفیش'));
  const termDateCol = firstNorm.findIndex((h) => h.includes('تاریخ ترک'));
  const secondBonusCol = firstNorm.findIndex(
    (h) => h.includes('حقوق دوم') || h.includes('پاداش غیر مستمر')
  );
  const deduction1Col = firstNorm.findIndex((h) => h.includes('کسورات'));
  const commuteCol = firstNorm.findIndex((h) => h.includes('ایاب'));
  const contractCol = firstNorm.findIndex((h) => h.includes('قرارداد'));

  const firstRowHasNumericMoney = rows[0].some((c) => {
    const cleaned = toEnglishDigits(c.trim()).replace(/,/g, '');
    return /^\d{4,}$/.test(cleaned);
  });

  const hasHeader =
    !firstRowHasNumericMoney &&
    (rowIndexCol >= 0 ||
      codeCol >= 0 ||
      nationalIdCol >= 0 ||
      firstNameCol >= 0 ||
      lastNameCol >= 0 ||
      fullNameCol >= 0 ||
      amountCol >= 0 ||
      modeCol >= 0 ||
      unitCol >= 0 ||
      descCol >= 0 ||
      contractCol >= 0);
  const startRow = hasHeader ? 1 : 0;

  const aggregatedByEmployee = new Map<string, ManualSalary2ImportedRow>();
  const contractUpdateMap = new Map<string, EmployeeContractUpdate>();
  let skippedCount = 0;

  for (let r = startRow; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    let rawCode = '';
    let rawName = '';
    let rawLastName = '';

    const isHeaderlessFiveColDefault =
      !hasHeader &&
      row.length >= 5 &&
      /^\d+$/.test(toEnglishDigits((row[0] ?? '').trim())) &&
      Boolean((row[1] ?? '').trim()) &&
      Boolean((row[2] ?? '').trim()) &&
      /^\d[\d,]*$/.test(toEnglishDigits((row[3] ?? '').trim()));

    if (hasHeader) {
      if (codeCol >= 0) {
        rawCode = toEnglishDigits((row[codeCol] ?? '').trim())
          .replace(/-\d+$/, '')
          .toLowerCase();
      }
      if (firstNameCol >= 0 && lastNameCol >= 0 && firstNameCol !== lastNameCol) {
        const fn = (row[firstNameCol] ?? '').trim();
        const ln = (row[lastNameCol] ?? '').trim();
        rawName = `${fn} ${ln}`.trim();
        rawLastName = ln;
      } else if (fullNameCol >= 0) {
        rawName = (row[fullNameCol] ?? '').trim();
        rawLastName = rawName;
      } else if (lastNameCol >= 0) {
        rawName = (row[lastNameCol] ?? '').trim();
        rawLastName = rawName;
      } else if (firstNameCol >= 0) {
        rawName = (row[firstNameCol] ?? '').trim();
      }
    } else if (row.length === 2) {
      const col0 = row[0] ?? '';
      const maybeCode = toEnglishDigits(col0.trim()).replace(/-\d+$/, '').toLowerCase();
      if (lookup.byCode.has(maybeCode)) {
        rawCode = maybeCode;
      }
      rawName = col0.trim();
      rawLastName = rawName;
    } else if (isHeaderlessFiveColDefault) {
      const fn = (row[1] ?? '').trim();
      const ln = (row[2] ?? '').trim();
      rawName = `${fn} ${ln}`.trim();
      rawLastName = ln;
    } else {
      const col0Code = toEnglishDigits((row[0] ?? '').trim())
        .replace(/-\d+$/, '')
        .toLowerCase();
      if (lookup.byCode.has(col0Code)) {
        rawCode = col0Code;
      }
      rawName = (row[1] ?? '').trim();
      rawLastName = rawName;
    }

    const rawNationalId =
      nationalIdCol >= 0
        ? toEnglishDigits((row[nationalIdCol] ?? '').trim()).toLowerCase()
        : '';

    const normName = normalizeHeaderText(rawName);
    const col0Norm = normalizeHeaderText(row[0] ?? '');

    if (
      rawCode.startsWith('جمع') ||
      col0Norm.startsWith('جمع کل') ||
      normName.startsWith('جمع کل') ||
      normName.startsWith('مجموع')
    ) {
      continue;
    }

    const emp = findMatchedEmployee(
      lookup,
      rawCode,
      rawNationalId,
      rawName,
      rawLastName
    );

    if (!emp) {
      skippedCount += 1;
      continue;
    }

    const resolvedAmountCol =
      amountCol >= 0
        ? amountCol
        : isHeaderlessFiveColDefault
          ? 3
          : row.length === 2
            ? 1
            : row.length >= 4 && !hasHeader
              ? 2
              : row.length >= 3
                ? 2
                : 1;
    const amount = parseExcelNumber(row[resolvedAmountCol]);
    if (amount <= 0) {
      skippedCount += 1;
      continue;
    }

    const parsedContract =
      contractCol >= 0 && (row[contractCol] ?? '').trim()
        ? parseEmploymentTypeText(row[contractCol])
        : null;
    if (parsedContract) {
      contractUpdateMap.set(emp.id, {
        employeeId: emp.id,
        employmentType: parsedContract.employmentType,
        customContractTitle: parsedContract.customContractTitle,
      });
    }

    const parsedMode =
      modeCol >= 0
        ? parseManualPaymentModeText(row[modeCol], defaultMode)
        : defaultMode;
    const resolvedUnitCol =
      unitCol >= 0
        ? unitCol
        : isHeaderlessFiveColDefault
          ? 4
          : !hasHeader && row.length >= 4
            ? 3
            : -1;
    const rawUnitType =
      resolvedUnitCol >= 0 ? (row[resolvedUnitCol] ?? '').trim() : '';
    const rawDesc = descCol >= 0 ? (row[descCol] ?? '').trim() : '';
    const derivedDesc =
      rawDesc ||
      (rawName.includes('-') ? rawName.split('-').slice(1).join('-').trim() : '');

    const hazardPay = hazardCol >= 0 ? parseExcelNumber(row[hazardCol]) : undefined;
    const nonCalloutPay =
      nonCalloutCol >= 0 ? parseExcelNumber(row[nonCalloutCol]) : undefined;
    const terminationDate =
      termDateCol >= 0 ? (row[termDateCol] ?? '').trim() || undefined : undefined;
    const secondSalaryBonus =
      secondBonusCol >= 0 ? parseExcelNumber(row[secondBonusCol]) : undefined;
    const deduction1 =
      deduction1Col >= 0 ? parseExcelNumber(row[deduction1Col]) : undefined;
    const commuteAllowance =
      commuteCol >= 0 ? parseExcelNumber(row[commuteCol]) : undefined;

    const currentPart = {
      amount,
      mode: parsedMode,
      unitType: rawUnitType || undefined,
      description: derivedDesc,
      hazardPay,
      nonCalloutPay,
      terminationDate,
      secondSalaryBonus,
      deduction1,
      commuteAllowance,
    };

    const prev = aggregatedByEmployee.get(emp.id);
    if (prev) {
      const prevParts = prev.splitPayments ?? [
        {
          amount: prev.amount,
          mode: prev.mode,
          unitType: prev.unitType,
          description: prev.description,
          hazardPay: prev.hazardPay,
          nonCalloutPay: prev.nonCalloutPay,
          terminationDate: prev.terminationDate,
          secondSalaryBonus: prev.secondSalaryBonus,
          deduction1: prev.deduction1,
          commuteAllowance: prev.commuteAllowance,
        },
      ];
      aggregatedByEmployee.set(emp.id, {
        employeeId: emp.id,
        amount: prev.amount + amount,
        mode: parsedMode,
        unitType: rawUnitType || prev.unitType,
        description:
          prev.description && derivedDesc && prev.description !== derivedDesc
            ? `${prev.description} / ${derivedDesc}`
            : derivedDesc || prev.description,
        hazardPay:
          hazardPay !== undefined || prev.hazardPay !== undefined
            ? (prev.hazardPay ?? 0) + (hazardPay ?? 0)
            : undefined,
        nonCalloutPay:
          nonCalloutPay !== undefined || prev.nonCalloutPay !== undefined
            ? (prev.nonCalloutPay ?? 0) + (nonCalloutPay ?? 0)
            : undefined,
        terminationDate: terminationDate || prev.terminationDate,
        secondSalaryBonus:
          secondSalaryBonus !== undefined || prev.secondSalaryBonus !== undefined
            ? (prev.secondSalaryBonus ?? 0) + (secondSalaryBonus ?? 0)
            : undefined,
        deduction1:
          deduction1 !== undefined || prev.deduction1 !== undefined
            ? (prev.deduction1 ?? 0) + (deduction1 ?? 0)
            : undefined,
        commuteAllowance:
          commuteAllowance !== undefined || prev.commuteAllowance !== undefined
            ? (prev.commuteAllowance ?? 0) + (commuteAllowance ?? 0)
            : undefined,
        splitPayments: [...prevParts, currentPart],
      });
    } else {
      aggregatedByEmployee.set(emp.id, {
        employeeId: emp.id,
        amount,
        mode: parsedMode,
        unitType: rawUnitType || undefined,
        description: derivedDesc,
        hazardPay,
        nonCalloutPay,
        terminationDate,
        secondSalaryBonus,
        deduction1,
        commuteAllowance,
      });
    }
  }

  const matchedRows = Array.from(aggregatedByEmployee.values());
  return {
    matchedRows,
    employeeContractUpdates: Array.from(contractUpdateMap.values()),
    matchedCount: matchedRows.length,
    skippedCount,
  };
}

function parseEmploymentTypeText(raw: string | undefined): {
  employmentType: EmploymentType;
  customContractTitle?: string;
} {
  const trimmed = raw?.trim() ?? '';
  const norm = normalizeHeaderText(trimmed);
  if (!norm) return { employmentType: 'employed' };
  if (norm.includes('28') || norm.includes('۲۸')) return { employmentType: 'article-28' };
  if (norm.includes('38') || norm.includes('۳۸')) return { employmentType: 'article-38' };
  if (norm.includes('سروش') || norm.includes('شرکتی')) {
    return { employmentType: 'sherkati-soroush' };
  }
  if (norm.includes('بازنشسته')) return { employmentType: 'retired' };
  if (norm.includes('رسمی') || norm.includes('شاغل')) {
    return { employmentType: 'employed' };
  }
  if (norm === 'سایر' || norm === 'سایر (دستی)') {
    return { employmentType: 'custom', customContractTitle: '' };
  }
  return { employmentType: 'custom', customContractTitle: trimmed };
}

function parseMaritalText(raw: string | undefined): MaritalStatus | null {
  const norm = normalizeHeaderText(raw ?? '');
  if (!norm) return null;
  if (norm.includes('متاهل') || norm.includes('متأهل')) return 'married';
  if (norm.includes('مجرد')) return 'single';
  return null;
}

function parseGenderText(raw: string | undefined): Gender | null {
  const norm = normalizeHeaderText(raw ?? '');
  if (!norm) return null;
  if (
    norm === 'زن' ||
    norm.includes('خانم') ||
    norm.includes('مونث') ||
    norm === 'female' ||
    norm === 'f'
  ) {
    return 'female';
  }
  if (
    norm === 'مرد' ||
    norm.includes('آقا') ||
    norm.includes('مذکر') ||
    norm === 'male' ||
    norm === 'm'
  ) {
    return 'male';
  }
  return null;
}

function parseActiveStatusText(raw: string | undefined): boolean | null {
  const norm = normalizeHeaderText(raw ?? '');
  if (!norm) return null;
  if (norm.includes('غیرفعال') || norm.includes('غیر فعال') || norm === '0' || norm === 'no') {
    return false;
  }
  if (norm.includes('فعال') || norm === '1' || norm === 'yes') {
    return true;
  }
  return null;
}

export type DuplicateMatchField = 'کد پرسنلی' | 'کد ملی' | 'شماره حساب';

export interface DuplicateEmployeeImportConflict {
  rowNumber: number;
  fullName: string;
  personnelCode: string;
  nationalId: string;
  bankAccount: string;
  matchedFields: DuplicateMatchField[];
  existingEmployeeName: string;
  existingPersonnelCode: string;
}

export interface EmployeeImportOptions {
  duplicateHandling?: 'block' | 'allow';
}

export interface EmployeeExcelImportResult {
  updatedEmployees: Employee[];
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  removedDuplicatesCount: number;
  conflicts: DuplicateEmployeeImportConflict[];
}

function normalizeIdentityKey(raw: string | undefined): string {
  return toEnglishDigits((raw ?? '').trim())
    .replace(/[\s\-_]+/g, '')
    .toUpperCase();
}

function parseOvertimeBaseModeText(raw: string | undefined): OvertimeBaseMode | null {
  if (!raw) return null;
  const norm = normalizeHeaderText(raw);
  if (!norm) return null;
  if (norm.includes('جایگزین') || norm.includes('دستی')) return 'custom';
  if (norm.includes('فقط') || norm.includes('بدون سنوات')) return 'base-only';
  if (norm.includes('سنوات') || norm.includes('پایه')) return 'base-plus-seniority';
  return null;
}

/**
 * Imports employee master profiles from Excel/CSV rows exported by buildEmployeesXlsx
 * or custom spreadsheets.
 * By default (`duplicateHandling: 'block'`), rows sharing کد پرسنلی, کد ملی, or شماره حساب
 * with existing employees or earlier rows are blocked & removed unless the user confirms override (`'allow'`).
 */
export function importEmployeesFromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  existingEmployees: ReadonlyArray<Employee>,
  options: EmployeeImportOptions = {}
): EmployeeExcelImportResult {
  const duplicateHandling = options.duplicateHandling ?? 'block';

  if (rows.length === 0) {
    return {
      updatedEmployees: [...existingEmployees],
      createdCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      removedDuplicatesCount: 0,
      conflicts: [],
    };
  }

  const headers = rows[0].map((c) => normalizeHeaderText(c));
  const codeCol = headers.findIndex(
    (h) =>
      h === 'شماره کارمندی' ||
      h === 'کد کارمندی' ||
      h === 'کد پرسنلی' ||
      h === 'کد' ||
      h.includes('شماره کارمندی') ||
      h.includes('کد پرسنلی')
  );
  const firstNameCol = headers.findIndex((h) => h === 'نام' || h === 'نام کوچک');
  const lastNameCol = headers.findIndex(
    (h) => h === 'نام خانوادگی' || h === 'فامیلی'
  );
  const fullNameCol = headers.findIndex(
    (h) =>
      h.includes('نام و نام خانوادگی') ||
      h.includes('نام کارمند') ||
      (firstNameCol < 0 && lastNameCol < 0 && h.includes('نام') && !h.includes('پدر') && !h.includes('بانک'))
  );
  const fatherNameCol = headers.findIndex((h) => h.includes('نام پدر'));
  const birthCertificateNumberCol = headers.findIndex(
    (h) => h.includes('شماره شناسنامه') || h === 'شناسنامه'
  );
  const genderCol = headers.findIndex((h) => h.includes('جنسیت'));
  const birthDateCol = headers.findIndex((h) => h.includes('تاریخ تولد') || h === 'تولد');
  const birthPlaceCol = headers.findIndex((h) => h.includes('محل تولد'));
  const nationalIdCol = headers.findIndex((h) => h.includes('کد ملی'));
  const deptCol = headers.findIndex(
    (h) => h.includes('دپارتمان') || h === 'واحد' || h.includes('معاونت')
  );
  const jobCol = headers.findIndex(
    (h) => h.includes('عنوان شغلی') || h.includes('سمت') || h.includes('شغل')
  );
  const provinceCol = headers.findIndex(
    (h) =>
      h.includes('مرکز محل خدمت') ||
      h.includes('محل خدمت مرکز') ||
      h.includes('استان')
  );
  const locCol = headers.findIndex(
    (h) => h.includes('محل خدمت') && !h.includes('مرکز') && !h.includes('استان')
  );
  const mobileCol = headers.findIndex(
    (h) => h.includes('موبایل') || h.includes('همراه')
  );
  const homePhoneCol = headers.findIndex(
    (h) => h.includes('تلفن منزل') || h === 'منزل'
  );
  const phoneCol = headers.findIndex(
    (h) =>
      h.includes('تلفن محل کار') ||
      (h.includes('تلفن') &&
        !h.includes('منزل') &&
        !h.includes('همراه') &&
        !h.includes('موبایل'))
  );
  const postalCol = headers.findIndex(
    (h) => h.includes('کد پستی') || h === 'پستی'
  );
  const addressCol = headers.findIndex(
    (h) => h === 'آدرس' || h.includes('آدرس') || h.includes('نشانی')
  );
  const contractCol = headers.findIndex((h) => h.includes('قرارداد'));
  const modeCol = headers.findIndex((h) => h.includes('روش محاسبه'));
  const salaryCol = headers.findIndex(
    (h) => h.includes('حقوق پایه') || h === 'حقوق' || h.includes('مبلغ حقوق')
  );
  const seniorityCol = headers.findIndex((h) => h.includes('سنوات'));
  const overtimeEligibleCol = headers.findIndex(
    (h) =>
      h.includes('شامل اضافه کار') ||
      h.includes('شامل اضافه‌کار') ||
      h.includes('مشمول اضافه کار')
  );
  const overtimeModeCol = headers.findIndex(
    (h) => h.includes('مبنای اضافه کار') || h.includes('مبنای اضافه‌کار')
  );
  const customOvertimeCol = headers.findIndex(
    (h) => h.includes('جایگزین اضافه کار') || h.includes('جایگزین اضافه‌کار')
  );
  const insCapCol = headers.findIndex((h) => h.includes('سقف بیمه'));
  const maritalCol = headers.findIndex((h) => h.includes('تاهل'));
  const childrenCol = headers.findIndex((h) => h.includes('فرزند') || h.includes('اولاد'));
  const bankNameCol = headers.findIndex((h) => h.includes('نام بانک') || h === 'بانک');
  const bankAccCol = headers.findIndex((h) => h.includes('حساب') || h.includes('شبا'));
  const hireDateCol = headers.findIndex((h) => h.includes('تاریخ استخدام') || h.includes('تاریخ آغاز'));
  const statusCol = headers.findIndex((h) => h === 'وضعیت');

  const hasHeader =
    codeCol >= 0 ||
    fullNameCol >= 0 ||
    firstNameCol >= 0 ||
    lastNameCol >= 0 ||
    fatherNameCol >= 0 ||
    birthCertificateNumberCol >= 0 ||
    genderCol >= 0 ||
    maritalCol >= 0 ||
    childrenCol >= 0 ||
    birthDateCol >= 0 ||
    birthPlaceCol >= 0 ||
    nationalIdCol >= 0 ||
    deptCol >= 0 ||
    jobCol >= 0 ||
    contractCol >= 0 ||
    locCol >= 0 ||
    provinceCol >= 0 ||
    mobileCol >= 0 ||
    bankAccCol >= 0 ||
    salaryCol >= 0;
  const startRow = hasHeader ? 1 : 0;

  const workingList = existingEmployees.map((emp) => ({ ...emp }));
  const lookup = buildEmployeeLookup(workingList);
  const byBankAccount = new Map<string, Employee>();
  for (const emp of workingList) {
    const accKey = normalizeIdentityKey(emp.bankAccount);
    if (accKey) byBankAccount.set(accKey, emp);
  }

  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let removedDuplicatesCount = 0;
  const conflicts: DuplicateEmployeeImportConflict[] = [];
  const nowSeed = Date.now();

  for (let r = startRow; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    const rawCode =
      codeCol >= 0
        ? toEnglishDigits((row[codeCol] ?? '').trim())
        : !hasHeader
          ? toEnglishDigits((row[0] ?? '').trim())
          : '';
    const rawNationalId =
      nationalIdCol >= 0
        ? toEnglishDigits((row[nationalIdCol] ?? '').trim())
        : '';

    const rawFirstCell =
      firstNameCol >= 0 ? (row[firstNameCol] ?? '').replace(/\s+/g, ' ').trim() : '';
    const rawLastCell =
      lastNameCol >= 0 ? (row[lastNameCol] ?? '').replace(/\s+/g, ' ').trim() : '';
    const rawFullCell =
      fullNameCol >= 0 ? (row[fullNameCol] ?? '').replace(/\s+/g, ' ').trim() : '';

    let rawFullName = '';
    if (firstNameCol >= 0 || lastNameCol >= 0) {
      rawFullName = composeEmployeeFullName(rawFirstCell, rawLastCell, rawFullCell);
    } else if (fullNameCol >= 0) {
      rawFullName = rawFullCell;
    } else if (!hasHeader) {
      rawFullName = (row[1] ?? '').trim();
    }

    const normFirst = normalizeHeaderText(row[0] ?? '');
    const normFull = normalizeHeaderText(rawFullName);
    if (
      normFirst.startsWith('جمع کل') ||
      normFull.startsWith('جمع کل') ||
      normFull.startsWith('مجموع')
    ) {
      continue;
    }

    if (!rawFullName && !rawCode) {
      skippedCount += 1;
      continue;
    }

    const resolvedNames =
      firstNameCol >= 0 || lastNameCol >= 0
        ? { firstName: rawFirstCell, lastName: rawLastCell }
        : resolveEmployeeNameParts({ fullName: rawFullName });

    const rawBankAcc =
      bankAccCol >= 0 ? toEnglishDigits((row[bankAccCol] ?? '').trim()) : '';

    // Explicit identity conflict check across personnelCode, nationalId, bankAccount
    const codeKey = rawCode.trim().toLowerCase();
    const natKey = rawNationalId.trim().toLowerCase();
    const accKey = normalizeIdentityKey(rawBankAcc);

    const codeMatch = codeKey ? lookup.byCode.get(codeKey) : undefined;
    const natMatch = natKey ? lookup.byNationalId.get(natKey) : undefined;
    const accMatch = accKey ? byBankAccount.get(accKey) : undefined;

    const matchedFields: DuplicateMatchField[] = [];
    if (codeMatch) matchedFields.push('کد پرسنلی');
    if (natMatch) matchedFields.push('کد ملی');
    if (accMatch) matchedFields.push('شماره حساب');

    if (matchedFields.length > 0 && duplicateHandling === 'block') {
      const conflictTarget = codeMatch ?? natMatch ?? accMatch!;
      conflicts.push({
        rowNumber: r + 1,
        fullName: rawFullName || conflictTarget.fullName,
        personnelCode: rawCode,
        nationalId: rawNationalId,
        bankAccount: rawBankAcc,
        matchedFields,
        existingEmployeeName: conflictTarget.fullName,
        existingPersonnelCode: conflictTarget.personnelCode,
      });
      removedDuplicatesCount += 1;
      continue;
    }

    const matched =
      codeMatch ??
      natMatch ??
      accMatch ??
      findMatchedEmployee(
        lookup,
        codeKey,
        natKey,
        rawFullName,
        resolvedNames.lastName
      );

    const hasExplicitSalaryCell =
      salaryCol >= 0 && (row[salaryCol] ?? '').trim() !== '';
    const parsedSalary = salaryCol >= 0 ? parseExcelNumber(row[salaryCol]) : 0;
    const parsedSeniority =
      seniorityCol >= 0 && (row[seniorityCol] ?? '').trim() !== ''
        ? parseExcelNumber(row[seniorityCol])
        : undefined;
    const parsedOvertimeMode =
      overtimeModeCol >= 0 ? parseOvertimeBaseModeText(row[overtimeModeCol]) : null;
    const parsedCustomOvertime =
      customOvertimeCol >= 0 && (row[customOvertimeCol] ?? '').trim() !== ''
        ? parseExcelNumber(row[customOvertimeCol])
        : undefined;
    const parsedInsCap =
      insCapCol >= 0 ? parseExcelNumber(row[insCapCol]) : undefined;
    const parsedChildren =
      childrenCol >= 0 ? parseExcelNumber(row[childrenCol]) : undefined;
    const parsedMarital =
      maritalCol >= 0 ? parseMaritalText(row[maritalCol]) : null;
    const parsedActive =
      statusCol >= 0 ? parseActiveStatusText(row[statusCol]) : null;
    const parsedMode =
      modeCol >= 0 ? parseSalaryModeText(row[modeCol]) : null;
    const parsedContract =
      contractCol >= 0 && (row[contractCol] ?? '').trim()
        ? parseEmploymentTypeText(row[contractCol])
        : null;
    const rawBankName = bankNameCol >= 0 ? (row[bankNameCol] ?? '').trim() : '';
    const detectedBank = rawBankAcc ? detectBankFromSheba(rawBankAcc) : null;

    const parsedGender =
      genderCol >= 0 ? parseGenderText(row[genderCol]) : null;
    const rawFatherName =
      fatherNameCol >= 0 ? (row[fatherNameCol] ?? '').trim() : '';
    const rawBirthCertNo =
      birthCertificateNumberCol >= 0
        ? toEnglishDigits((row[birthCertificateNumberCol] ?? '').trim())
        : '';
    const rawBirthDate =
      birthDateCol >= 0 ? toEnglishDigits((row[birthDateCol] ?? '').trim()) : '';
    const rawBirthPlace =
      birthPlaceCol >= 0 ? (row[birthPlaceCol] ?? '').trim() : '';
    const rawProvince =
      provinceCol >= 0 ? (row[provinceCol] ?? '').trim() : '';
    const rawHomePhone =
      homePhoneCol >= 0 ? toEnglishDigits((row[homePhoneCol] ?? '').trim()) : '';
    const rawPostalCode =
      postalCol >= 0
        ? toEnglishDigits((row[postalCol] ?? '').replace(/[\s-]/g, '').trim())
        : '';
    const rawAddress =
      addressCol >= 0 ? (row[addressCol] ?? '').trim() : '';
    const rawOtEligNorm =
      overtimeEligibleCol >= 0
        ? normalizeHeaderText(row[overtimeEligibleCol] ?? '')
        : '';
    const parsedOvertimeEligible =
      rawOtEligNorm === 'خیر' ||
      rawOtEligNorm === 'ندارد' ||
      rawOtEligNorm === '0' ||
      rawOtEligNorm === 'no' ||
      rawOtEligNorm.includes('عدم') ||
      rawOtEligNorm.includes('غیرمشمول')
        ? false
        : rawOtEligNorm === 'بله' ||
            rawOtEligNorm === 'دارد' ||
            rawOtEligNorm === '1' ||
            rawOtEligNorm === 'yes' ||
            rawOtEligNorm.includes('شامل')
          ? true
          : null;

    if (matched) {
      const idx = workingList.findIndex((e) => e.id === matched.id);
      if (idx < 0) continue;
      const cur = workingList[idx];
      const nextSalary = hasExplicitSalaryCell ? parsedSalary : cur.baseMonthlySalary;
      const nextCustom = normalizeCustomTierAmounts(cur.customTierAmounts);
      const nextTiers =
        hasExplicitSalaryCell && nextSalary !== cur.baseMonthlySalary
          ? ([nextSalary, 0, 0, 0, 0, 0, 0, 0] as SalaryTierTuple)
          : normalizeManualSalaries(
              cur.manualSalaries,
              nextSalary,
              nextCustom
            );

      const curNames = resolveEmployeeNameParts(cur);
      const nextFirstName = resolvedNames.firstName || curNames.firstName;
      const nextLastName = resolvedNames.lastName || curNames.lastName;
      const nextFullName =
        composeEmployeeFullName(nextFirstName, nextLastName, rawFullName || cur.fullName) ||
        cur.fullName;

      const importedLoc = locCol >= 0 ? row[locCol]?.trim() || '' : '';
      const importedDept = deptCol >= 0 ? row[deptCol]?.trim() || '' : '';
      const nextWorkLocation = importedLoc || cur.workLocation;
      const nextDepartment =
        importedDept ||
        (deptCol < 0 && importedLoc && (!cur.department || cur.department === cur.workLocation)
          ? importedLoc
          : cur.department);

      const nextMarital = parsedMarital ?? cur.maritalStatus;
      const nextChildren =
        parsedChildren !== undefined
          ? Math.max(0, Math.round(parsedChildren))
          : cur.childrenCount;
      const curFlags = cur.allowanceFlags ?? DEFAULT_ALLOWANCE_FLAGS;

      const updatedEmp: Employee = {
        ...cur,
        personnelCode: rawCode || cur.personnelCode,
        firstName: nextFirstName,
        lastName: nextLastName,
        fullName: nextFullName,
        fatherName: rawFatherName || cur.fatherName || '',
        gender: parsedGender ?? cur.gender ?? 'male',
        birthDate: rawBirthDate || cur.birthDate || '',
        birthPlace: rawBirthPlace || cur.birthPlace || '',
        birthCertificateNumber: rawBirthCertNo || cur.birthCertificateNumber || '',
        nationalId: rawNationalId || cur.nationalId,
        department: nextDepartment,
        jobTitle: (jobCol >= 0 ? row[jobCol]?.trim() : '') || cur.jobTitle,
        workLocation: nextWorkLocation,
        serviceProvince: rawProvince || cur.serviceProvince || 'تهران',
        address: rawAddress || cur.address || '',
        postalCode: rawPostalCode || cur.postalCode || '',
        homePhone: rawHomePhone || cur.homePhone || '',
        mobileNumber:
          mobileCol >= 0 && row[mobileCol]?.trim()
            ? toEnglishDigits(row[mobileCol].trim())
            : cur.mobileNumber,
        workPhone:
          phoneCol >= 0 && row[phoneCol]?.trim()
            ? toEnglishDigits(row[phoneCol].trim())
            : cur.workPhone,
        employmentType: parsedContract?.employmentType ?? cur.employmentType,
        customContractTitle:
          parsedContract?.employmentType === 'custom'
            ? parsedContract.customContractTitle ?? cur.customContractTitle
            : parsedContract
              ? ''
              : cur.customContractTitle,
        salaryCalculationMode: parsedMode ?? cur.salaryCalculationMode,
        allowanceFlags: {
          ...DEFAULT_ALLOWANCE_FLAGS,
          ...curFlags,
          marital:
            maritalCol >= 0 && parsedMarital !== null
              ? nextMarital === 'married'
              : curFlags.marital,
          child:
            childrenCol >= 0 && parsedChildren !== undefined
              ? nextChildren > 0
              : curFlags.child,
        },
        baseMonthlySalary: nextSalary,
        contractBaseSalary: hasExplicitSalaryCell
          ? nextSalary
          : typeof cur.contractBaseSalary === 'number' &&
              Number.isFinite(cur.contractBaseSalary)
            ? cur.contractBaseSalary
            : cur.baseMonthlySalary,
        seniorityAllowance:
          parsedSeniority !== undefined ? parsedSeniority : (cur.seniorityAllowance ?? 0),
        overtimeEligible:
          parsedOvertimeEligible !== null
            ? parsedOvertimeEligible
            : cur.overtimeEligible !== false,
        overtimeCalculationBase: parsedOvertimeMode ?? cur.overtimeCalculationBase,
        customOvertimeBase:
          parsedCustomOvertime !== undefined
            ? parsedCustomOvertime
            : cur.customOvertimeBase,
        insuranceBaseCap:
          parsedInsCap !== undefined ? parsedInsCap : cur.insuranceBaseCap,
        manualSalaries: nextTiers,
        customTierAmounts:
          hasExplicitSalaryCell && nextSalary !== cur.baseMonthlySalary ? {} : nextCustom,
        maritalStatus: nextMarital,
        childrenCount: nextChildren,
        bankName: rawBankName || detectedBank || cur.bankName,
        bankAccount: rawBankAcc || cur.bankAccount,
        hireDate:
          hireDateCol >= 0 && row[hireDateCol]?.trim()
            ? toEnglishDigits(row[hireDateCol].trim())
            : cur.hireDate,
        isActive: parsedActive ?? cur.isActive,
      };
      workingList[idx] = updatedEmp;
      const oldCodeKey = cur.personnelCode.trim().toLowerCase();
      const newCodeKey = updatedEmp.personnelCode.trim().toLowerCase();
      if (oldCodeKey && oldCodeKey !== newCodeKey) lookup.byCode.delete(oldCodeKey);
      if (newCodeKey) {
        lookup.byCode.set(newCodeKey, updatedEmp);
      }

      const oldNatKey = cur.nationalId.trim().toLowerCase();
      const newNatKey = updatedEmp.nationalId.trim().toLowerCase();
      if (oldNatKey && oldNatKey !== newNatKey) lookup.byNationalId.delete(oldNatKey);
      if (newNatKey) {
        lookup.byNationalId.set(newNatKey, updatedEmp);
      }

      const oldNameKey = normalizeHeaderText(cur.fullName);
      const newNameKey = normalizeHeaderText(updatedEmp.fullName);
      if (oldNameKey && oldNameKey !== newNameKey) lookup.byName.delete(oldNameKey);
      if (newNameKey) {
        lookup.byName.set(newNameKey, updatedEmp);
      }

      const oldAccKey = normalizeIdentityKey(cur.bankAccount);
      const nextAccKey = normalizeIdentityKey(updatedEmp.bankAccount);
      if (oldAccKey && oldAccKey !== nextAccKey) byBankAccount.delete(oldAccKey);
      if (nextAccKey) byBankAccount.set(nextAccKey, updatedEmp);
      updatedCount += 1;
    } else {
      if (!rawFullName) {
        skippedCount += 1;
        continue;
      }
      // Do NOT auto-generate personnelCode or nationalId when absent — keep blank so user can edit later
      const codeToUse = rawCode;
      const workLocInput = locCol >= 0 ? row[locCol]?.trim() || '' : '';
      const dept =
        (deptCol >= 0 ? row[deptCol]?.trim() : '') ||
        workLocInput ||
        SALARY_TIER_LABELS[0];
      const workLoc = workLocInput || dept || 'ستاد مرکزی';
      // Preserve explicit or empty 0 base salary as 0
      const baseSalary = salaryCol >= 0 ? parsedSalary : 0;
      const newEmp: Employee = {
        id: `emp-imp-${nowSeed}-${r}`,
        personnelCode: codeToUse,
        firstName: resolvedNames.firstName,
        lastName: resolvedNames.lastName,
        fullName: rawFullName,
        fatherName: rawFatherName,
        gender: parsedGender ?? 'male',
        birthDate: rawBirthDate,
        birthPlace: rawBirthPlace,
        birthCertificateNumber: rawBirthCertNo,
        nationalId: rawNationalId,
        department: dept,
        jobTitle: jobCol >= 0 ? row[jobCol]?.trim() || '' : '',
        workLocation: workLoc,
        serviceProvince: rawProvince || 'تهران',
        address: rawAddress,
        postalCode: rawPostalCode,
        homePhone: rawHomePhone,
        mobileNumber:
          mobileCol >= 0 ? toEnglishDigits((row[mobileCol] ?? '').trim()) : '',
        workPhone:
          phoneCol >= 0 ? toEnglishDigits((row[phoneCol] ?? '').trim()) : '',
        employmentType: parsedContract?.employmentType ?? 'employed',
        customContractTitle: parsedContract?.customContractTitle ?? '',
        salaryCalculationMode: parsedMode ?? 'daily-divided',
        allowanceFlags: { ...DEFAULT_ALLOWANCE_FLAGS },
        baseMonthlySalary: baseSalary,
        contractBaseSalary: baseSalary,
        seniorityAllowance: parsedSeniority ?? 0,
        overtimeEligible: parsedOvertimeEligible ?? true,
        overtimeCalculationBase: parsedOvertimeMode ?? 'base-plus-seniority',
        customOvertimeBase: parsedCustomOvertime ?? 0,
        insuranceBaseCap: parsedInsCap ?? 0,
        manualSalaries: [baseSalary, 0, 0, 0, 0, 0, 0, 0],
        customTierAmounts: {},
        changeHistory: [],
        maritalStatus: parsedMarital ?? 'single',
        childrenCount: Math.max(0, Math.round(parsedChildren ?? 0)),
        bankName: rawBankName || detectedBank || 'بانک ملی ایران',
        bankAccount: rawBankAcc,
        hireDate:
          hireDateCol >= 0 && row[hireDateCol]?.trim()
            ? toEnglishDigits(row[hireDateCol].trim())
            : '1405/01/01',
        isActive: parsedActive ?? true,
      };
      workingList.push(newEmp);
      if (codeToUse.trim()) {
        lookup.byCode.set(codeToUse.trim().toLowerCase(), newEmp);
      }
      if (newEmp.nationalId.trim()) {
        lookup.byNationalId.set(newEmp.nationalId.trim().toLowerCase(), newEmp);
      }
      if (accKey) {
        byBankAccount.set(accKey, newEmp);
      }
      const normFullNameKey = normalizeHeaderText(rawFullName);
      if (normFullNameKey) {
        lookup.byName.set(normFullNameKey, newEmp);
      }
      createdCount += 1;
    }
  }

  return {
    updatedEmployees: workingList,
    createdCount,
    updatedCount,
    skippedCount,
    removedDuplicatesCount,
    conflicts,
  };
}

export interface PayrollReportImportResult {
  updatedEmployees: Employee[];
  timesheetsToUpsert: MonthlyTimesheet[];
  matchedCount: number;
  contractUpdatedCount: number;
  timesheetUpdatedCount: number;
  skippedCount: number;
}

/**
 * Imports a Payroll Report Excel/CSV file exported from ReportsPage (`buildPayrollReportXlsx`,
 * `generatePayrollCsv`, or `ParametricReportBuilder`) back into the ledger, applying
 * نوع قرارداد (`employmentType`), optional `حقوق پایه قرارداد`, and period attendance/variable columns.
 */
export function importPayrollReportFromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  employees: ReadonlyArray<Employee>,
  existingTimesheets: ReadonlyArray<MonthlyTimesheet>,
  periodKey: string
): PayrollReportImportResult {
  if (rows.length === 0) {
    return {
      updatedEmployees: [...employees],
      timesheetsToUpsert: [],
      matchedCount: 0,
      contractUpdatedCount: 0,
      timesheetUpdatedCount: 0,
      skippedCount: 0,
    };
  }

  const lookup = buildEmployeeLookup(employees);
  const tsMap = new Map<string, MonthlyTimesheet>();
  for (const ts of existingTimesheets) {
    if (ts.periodKey === periodKey) {
      tsMap.set(ts.employeeId, ts);
    }
  }

  const headers = rows[0].map((c) => normalizeHeaderText(c));
  const codeCol = headers.findIndex(
    (h) =>
      h === 'کد پرسنلی' ||
      h === 'شماره کارمندی' ||
      h === 'کد' ||
      h.includes('کد پرسنلی') ||
      h.includes('شماره کارمندی')
  );
  const nationalIdCol = headers.findIndex((h) => h.includes('کد ملی'));
  const firstNameCol = headers.findIndex((h) => h === 'نام' || h === 'نام کوچک');
  const lastNameCol = headers.findIndex(
    (h) => h === 'نام خانوادگی' || h === 'فامیلی'
  );
  const fullNameCol = headers.findIndex(
    (h) =>
      h.includes('نام و نام خانوادگی') ||
      h.includes('نام کارمند') ||
      (firstNameCol < 0 &&
        lastNameCol < 0 &&
        h.includes('نام') &&
        !h.includes('بانک') &&
        !h.includes('دپارتمان'))
  );

  const contractCol = headers.findIndex((h) => h.includes('قرارداد'));
  const deptCol = headers.findIndex((h) => h.includes('دپارتمان') || h === 'واحد');
  const jobCol = headers.findIndex((h) => h.includes('عنوان شغلی') || h === 'سمت');
  const workLocCol = headers.findIndex(
    (h) => h.includes('محل خدمت') && !h.includes('مرکز') && !h.includes('استان')
  );
  const contractBaseCol = headers.findIndex((h) => h.includes('حقوق پایه قرارداد'));

  const daysCol = headers.findIndex(
    (h) => h.includes('کارکرد موثر') || h === 'کارکرد' || h.includes('کارکرد (روز)')
  );
  const soroushCol = headers.findIndex(
    (h) =>
      (h.includes('حقوق واردشده') || h.includes('سروش')) &&
      !h.includes('قرارداد')
  );
  const overtimeHoursCol = headers.findIndex(
    (h) =>
      (h.includes('اضافه کار') || h.includes('اضافه‌کار')) &&
      !h.includes('مبلغ') &&
      !h.includes('شیفت') &&
      !h.includes('مبنای') &&
      !h.includes('شامل')
  );
  const holidayHoursCol = headers.findIndex(
    (h) => h.includes('تعطیل') && !h.includes('مبلغ')
  );
  const nightHoursCol = headers.findIndex(
    (h) => h.includes('شب') && !h.includes('مبلغ')
  );
  const missionCol = headers.findIndex(
    (h) => h.includes('ماموریت') && !h.includes('پاداش و ماموریت') && !h.includes('ساعت')
  );
  const bonusCol = headers.findIndex(
    (h) => h === 'پاداش' || (h.startsWith('پاداش') && !h.includes('ماموریت'))
  );
  const otherAllowCol = headers.findIndex((h) => h.includes('سایر مزایا'));
  const advanceCol = headers.findIndex(
    (h) => (h === 'مساعده' || h.startsWith('مساعده (')) && !h.includes('سایر کسورات')
  );
  const otherDedCol = headers.findIndex(
    (h) => h.includes('سایر کسورات') && !h.includes('مساعده')
  );

  const hasHeader =
    codeCol >= 0 ||
    nationalIdCol >= 0 ||
    fullNameCol >= 0 ||
    firstNameCol >= 0 ||
    lastNameCol >= 0 ||
    contractCol >= 0;

  if (!hasHeader) {
    return {
      updatedEmployees: [...employees],
      timesheetsToUpsert: [],
      matchedCount: 0,
      contractUpdatedCount: 0,
      timesheetUpdatedCount: 0,
      skippedCount: rows.length,
    };
  }

  const workingEmployees = employees.map((e) => ({ ...e }));
  const empIndexById = new Map<string, number>();
  workingEmployees.forEach((e, idx) => empIndexById.set(e.id, idx));

  const upsertedTimesheets = new Map<string, MonthlyTimesheet>();
  let matchedCount = 0;
  let contractUpdatedCount = 0;
  let timesheetUpdatedCount = 0;
  let skippedCount = 0;

  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    const rawCode =
      codeCol >= 0 ? toEnglishDigits((row[codeCol] ?? '').trim()).toLowerCase() : '';
    const rawNationalId =
      nationalIdCol >= 0
        ? toEnglishDigits((row[nationalIdCol] ?? '').trim()).toLowerCase()
        : '';

    let rawName = '';
    let rawLastName = '';
    if (firstNameCol >= 0 && lastNameCol >= 0 && firstNameCol !== lastNameCol) {
      const fn = (row[firstNameCol] ?? '').trim();
      const ln = (row[lastNameCol] ?? '').trim();
      rawName = `${fn} ${ln}`.trim();
      rawLastName = ln;
    } else if (fullNameCol >= 0) {
      rawName = (row[fullNameCol] ?? '').trim();
      rawLastName = rawName;
    }

    const col0Norm = normalizeHeaderText(row[0] ?? '');
    const nameNorm = normalizeHeaderText(rawName);
    if (
      col0Norm.startsWith('جمع کل') ||
      col0Norm === 'جمع' ||
      nameNorm.startsWith('جمع کل') ||
      nameNorm.startsWith('مجموع')
    ) {
      continue;
    }

    const emp = findMatchedEmployee(
      lookup,
      rawCode,
      rawNationalId,
      rawName,
      rawLastName
    );
    if (!emp) {
      skippedCount += 1;
      continue;
    }

    const empIdx = empIndexById.get(emp.id);
    if (empIdx === undefined) {
      skippedCount += 1;
      continue;
    }

    matchedCount += 1;
    const curEmp = workingEmployees[empIdx];
    let nextEmp: Employee = { ...curEmp };

    const rawContract = contractCol >= 0 ? (row[contractCol] ?? '').trim() : '';
    if (rawContract) {
      const parsedContract = parseEmploymentTypeText(rawContract);
      const nextCustomTitle =
        parsedContract.employmentType === 'custom'
          ? parsedContract.customContractTitle ?? curEmp.customContractTitle ?? ''
          : '';
      if (
        nextEmp.employmentType !== parsedContract.employmentType ||
        (parsedContract.employmentType === 'custom' &&
          (nextEmp.customContractTitle ?? '') !== nextCustomTitle)
      ) {
        contractUpdatedCount += 1;
      }
      nextEmp = {
        ...nextEmp,
        employmentType: parsedContract.employmentType,
        customContractTitle: nextCustomTitle,
      };
    }

    if (deptCol >= 0 && (row[deptCol] ?? '').trim()) {
      nextEmp.department = row[deptCol].trim();
    }
    if (jobCol >= 0 && (row[jobCol] ?? '').trim()) {
      nextEmp.jobTitle = row[jobCol].trim();
    }
    if (workLocCol >= 0 && (row[workLocCol] ?? '').trim()) {
      nextEmp.workLocation = row[workLocCol].trim();
    }
    if (contractBaseCol >= 0 && (row[contractBaseCol] ?? '').trim() !== '') {
      const parsedBase = parseExcelNumber(row[contractBaseCol]);
      nextEmp.contractBaseSalary = parsedBase;
      nextEmp.baseMonthlySalary = parsedBase;
    }

    workingEmployees[empIdx] = nextEmp;

    const hasTimesheetCol =
      daysCol >= 0 ||
      soroushCol >= 0 ||
      overtimeHoursCol >= 0 ||
      holidayHoursCol >= 0 ||
      nightHoursCol >= 0 ||
      missionCol >= 0 ||
      bonusCol >= 0 ||
      otherAllowCol >= 0 ||
      advanceCol >= 0 ||
      otherDedCol >= 0;

    if (hasTimesheetCol) {
      const baseTs =
        upsertedTimesheets.get(emp.id) ??
        tsMap.get(emp.id) ??
        createEmptyTimesheet(emp.id, periodKey);
      const updatedTs: MonthlyTimesheet = {
        ...baseTs,
        workingDays:
          daysCol >= 0 && (row[daysCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[daysCol])
            : baseTs.workingDays,
        enteredSalary:
          soroushCol >= 0 && (row[soroushCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[soroushCol])
            : baseTs.enteredSalary,
        overtimeHours:
          overtimeHoursCol >= 0 && (row[overtimeHoursCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[overtimeHoursCol])
            : baseTs.overtimeHours,
        holidayHours:
          holidayHoursCol >= 0 && (row[holidayHoursCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[holidayHoursCol])
            : baseTs.holidayHours,
        nightShiftHours:
          nightHoursCol >= 0 && (row[nightHoursCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[nightHoursCol])
            : baseTs.nightShiftHours,
        missionAllowance:
          missionCol >= 0 && (row[missionCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[missionCol])
            : baseTs.missionAllowance,
        bonus:
          bonusCol >= 0 && (row[bonusCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[bonusCol])
            : baseTs.bonus,
        otherAllowances:
          otherAllowCol >= 0 && (row[otherAllowCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[otherAllowCol])
            : baseTs.otherAllowances,
        advancePayment:
          advanceCol >= 0 && (row[advanceCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[advanceCol])
            : baseTs.advancePayment,
        otherDeductions:
          otherDedCol >= 0 && (row[otherDedCol] ?? '').trim() !== ''
            ? parseExcelNumber(row[otherDedCol])
            : baseTs.otherDeductions,
      };
      upsertedTimesheets.set(emp.id, updatedTs);
      timesheetUpdatedCount += 1;
    }
  }

  return {
    updatedEmployees: workingEmployees,
    timesheetsToUpsert: Array.from(upsertedTimesheets.values()),
    matchedCount,
    contractUpdatedCount,
    timesheetUpdatedCount,
    skippedCount,
  };
}

function parsePeriodKeyText(raw: string, fallbackPeriodKey: string): string {
  const cleaned = toEnglishDigits(raw.trim());
  if (!cleaned) return fallbackPeriodKey;

  const isoMatch = cleaned.match(/(\d{4})\s*[-/]\s*(\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    if (year >= 1350 && year <= 1500 && month >= 1 && month <= 12) {
      return formatPeriodKey({ year, month });
    }
  }

  for (const jm of JALALI_MONTHS) {
    if (cleaned.includes(jm.label)) {
      const yearMatch = cleaned.match(/1[34]\d{2}/);
      const fallbackYear = Number(fallbackPeriodKey.split('-')[0]) || 1405;
      const year = yearMatch ? Number(yearMatch[0]) : fallbackYear;
      return formatPeriodKey({ year, month: jm.value });
    }
  }

  return fallbackPeriodKey;
}

function extractHoursFromPayslipLabel(label: string): number | null {
  const normalized = toEnglishDigits(label);
  const parenMatch = normalized.match(/\(([\d.]+)\s*(?:ساعت|روز)?\)/);
  if (parenMatch) {
    const num = Number(parenMatch[1]);
    return Number.isFinite(num) ? num : null;
  }
  const numMatch = normalized.match(/([\d.]+)\s*(?:ساعت|روز)/);
  if (numMatch) {
    const num = Number(numMatch[1]);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Imports payslip Excel files back into employee/timesheet records:
 * 1. Formal single-employee payslip exported via `buildEmployeePayslipXlsx`
 * 2. Batch payslips / multi-month or single-month report sheets (`buildBatchPayslipsXlsx`, `buildPayrollReportXlsx`)
 */
export function importPayslipsFromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  employees: ReadonlyArray<Employee>,
  existingTimesheets: ReadonlyArray<MonthlyTimesheet>,
  fallbackPeriodKey: string
): PayrollReportImportResult {
  if (rows.length === 0) {
    return {
      updatedEmployees: [...employees],
      timesheetsToUpsert: [],
      matchedCount: 0,
      contractUpdatedCount: 0,
      timesheetUpdatedCount: 0,
      skippedCount: 0,
    };
  }

  const lookup = buildEmployeeLookup(employees);

  // Detect formal single-employee payslip layout (`buildEmployeePayslipXlsx`)
  const row0Norm = normalizeHeaderText(rows[0]?.[0] ?? '');
  const row1LabelNorm = normalizeHeaderText(rows[1]?.[0] ?? '');
  const isSingleFormalPayslip =
    row0Norm.includes('فیش حقوق') ||
    (row1LabelNorm.includes('نام و نام خانوادگی') && rows.length >= 6);

  if (isSingleFormalPayslip) {
    const bannerPeriod = parsePeriodKeyText(rows[0]?.[0] ?? '', fallbackPeriodKey);
    const fullName = (rows[1]?.[1] ?? '').trim();
    const codesRaw = toEnglishDigits((rows[1]?.[3] ?? '').trim());
    const [rawCodePart = '', rawNatPart = ''] = codesRaw.split('/').map((s) => s.trim());

    const matchedEmp = findMatchedEmployee(
      lookup,
      rawCodePart.toLowerCase(),
      rawNatPart.toLowerCase(),
      fullName,
      splitPersianFullName(fullName).lastName
    );
    if (!matchedEmp) {
      return {
        updatedEmployees: [...employees],
        timesheetsToUpsert: [],
        matchedCount: 0,
        contractUpdatedCount: 0,
        timesheetUpdatedCount: 0,
        skippedCount: 1,
      };
    }

    const existingTs =
      existingTimesheets.find(
        (t) => t.employeeId === matchedEmp.id && t.periodKey === bannerPeriod
      ) ?? createEmptyTimesheet(matchedEmp.id, bannerPeriod);

    let nextTs: MonthlyTimesheet = { ...existingTs };
    let nextEmp: Employee = { ...matchedEmp };
    let contractUpdatedCount = 0;

    // Row 3 (index 2): contract label
    const contractCell = (rows[2]?.[3] ?? '').split('—')[0]?.trim() ?? '';
    if (contractCell) {
      const parsedContract = parseEmploymentTypeText(contractCell);
      if (nextEmp.employmentType !== parsedContract.employmentType) {
        contractUpdatedCount = 1;
      }
      nextEmp = {
        ...nextEmp,
        employmentType: parsedContract.employmentType,
        customContractTitle:
          parsedContract.employmentType === 'custom'
            ? parsedContract.customContractTitle ?? nextEmp.customContractTitle ?? ''
            : '',
      };
    }

    // Row 4 (index 3): کارکرد مؤثر دوره
    const daysCell = rows[3]?.[1] ?? '';
    const parsedEffectiveDays = extractHoursFromPayslipLabel(daysCell);
    if (parsedEffectiveDays !== null && parsedEffectiveDays > 0) {
      nextTs.workingDays = parsedEffectiveDays;
    }

    // Ledger & Summary rows starting from index 6
    for (let r = 6; r < rows.length; r += 1) {
      const row = rows[r];
      if (!row) continue;
      const earnLabel = normalizeHeaderText(row[0] ?? '');
      const earnVal = parseExcelNumber(row[1] ?? '');
      const dedLabel = normalizeHeaderText(row[2] ?? '');
      const dedVal = parseExcelNumber(row[3] ?? '');

      if (earnLabel.includes('اضافه کار') || earnLabel.includes('اضافه‌کار')) {
        const hrs = extractHoursFromPayslipLabel(row[0] ?? '');
        if (hrs !== null) nextTs.overtimeHours = hrs;
      } else if (earnLabel.includes('تعطیل')) {
        const hrs = extractHoursFromPayslipLabel(row[0] ?? '');
        if (hrs !== null) nextTs.holidayHours = hrs;
      } else if (earnLabel.includes('شب کاری') || earnLabel.includes('شب‌کاری')) {
        const hrs = extractHoursFromPayslipLabel(row[0] ?? '');
        if (hrs !== null) nextTs.nightShiftHours = hrs;
      } else if (earnLabel.includes('شیفت روز') || earnLabel.includes('نوبت کاری')) {
        const hrs = extractHoursFromPayslipLabel(row[0] ?? '');
        if (hrs !== null) nextTs.dayShiftHours = hrs;
      } else if (earnLabel.includes('ماموریت')) {
        nextTs.missionAllowance = earnVal;
      } else if (earnLabel.includes('پاداش') || earnLabel.includes('کارانه')) {
        nextTs.bonus = earnVal;
      } else if (earnLabel.includes('سایر مزایا')) {
        nextTs.otherAllowances = earnVal;
      } else if (earnLabel.includes('توضیحات فیش') && (row[1] ?? '').trim()) {
        nextTs.note = (row[1] ?? '').trim();
      }

      if (dedLabel.includes('مساعده')) {
        nextTs.advancePayment = dedVal;
      } else if (dedLabel.includes('سایر کسورات')) {
        nextTs.otherDeductions = dedVal;
      }
    }

    const updatedEmployees = employees.map((e) =>
      e.id === matchedEmp.id ? nextEmp : e
    );

    return {
      updatedEmployees,
      timesheetsToUpsert: [nextTs],
      matchedCount: 1,
      contractUpdatedCount,
      timesheetUpdatedCount: 1,
      skippedCount: 0,
    };
  }

  // Batch table mode (supports multi-period files via optional `دوره` column)
  const headers = rows[0].map((c) => normalizeHeaderText(c));
  const periodCol = headers.findIndex(
    (h) => h === 'دوره' || h === 'کد دوره' || h.includes('دوره مالی')
  );

  if (periodCol < 0) {
    return importPayrollReportFromRows(
      rows,
      employees,
      existingTimesheets,
      fallbackPeriodKey
    );
  }

  // Group rows by periodKey and delegate each group while preserving row header
  const grouped = new Map<string, string[][]>();
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;
    const col0Norm = normalizeHeaderText(row[0] ?? '');
    if (col0Norm.startsWith('جمع کل') || col0Norm === 'جمع') continue;
    const pKey = parsePeriodKeyText(row[periodCol] ?? '', fallbackPeriodKey);
    const list = grouped.get(pKey) ?? [];
    list.push([...row]);
    grouped.set(pKey, list);
  }

  let workingEmployees = [...employees];
  const mergedTsMap = new Map<string, MonthlyTimesheet>();
  let totalMatched = 0;
  let totalContracts = 0;
  let totalTsUpdated = 0;
  let totalSkipped = 0;

  for (const [pKey, pRows] of grouped.entries()) {
    const res = importPayrollReportFromRows(
      [rows[0], ...pRows],
      workingEmployees,
      existingTimesheets,
      pKey
    );
    workingEmployees = res.updatedEmployees;
    for (const ts of res.timesheetsToUpsert) {
      mergedTsMap.set(ts.id, ts);
    }
    totalMatched += res.matchedCount;
    totalContracts += res.contractUpdatedCount;
    totalTsUpdated += res.timesheetUpdatedCount;
    totalSkipped += res.skippedCount;
  }

  return {
    updatedEmployees: workingEmployees,
    timesheetsToUpsert: Array.from(mergedTsMap.values()),
    matchedCount: totalMatched,
    contractUpdatedCount: totalContracts,
    timesheetUpdatedCount: totalTsUpdated,
    skippedCount: totalSkipped,
  };
}

export interface DecreeImportUpdate {
  employeeId: string;
  baseMonthlySalary: number;
  dailySeniority: number;
  seniorityAllowance: number;
  dailyFee: number;
  manualOneDayPay: number;
}

export interface DecreeExcelImportResult {
  updates: DecreeImportUpdate[];
  matchedCount: number;
  skippedRowCount: number;
  notFoundNames: string[];
}

/**
 * ورود اطلاعات احکام استخدامی (احکام دستی) از فایل اکسل با ساختار خروجی:
 * شماره کارمندی | نام و نام خانوادگی | مبلغ | محاسبه حقوق روزانه | سنوات | محاسبه مبنای کارکرد
 *
 * منطق:
 * - تطبیق با شماره کارمندی و در نبود آن با نام و نام خانوادگی (فقط پرسنل فعال).
 * - «مبلغ» (حقوق پایه ماهانه) در صورت عدد بزرگ‌تر از صفر اعمال می‌شود.
 * - سلول خالی = حفظ مقدار فعلی کارمند.
 * - اگر «محاسبه حقوق روزانه» یا «محاسبه مبنای کارکرد» برابر مقدار خودکار محاسبه‌شده باشد،
 *   حالت دستی پاک می‌شود تا رَوند ورود/خروجی بدون تغییر معنا حفظ شود.
 */
export function importDecreesFromRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  employees: ReadonlyArray<Employee>,
  periodDays = 30
): DecreeExcelImportResult {
  const safeDays = Math.max(1, Math.round(Number(periodDays) || 30));
  const activeEmployees = employees.filter((emp) => emp.isActive);

  const normalizeName = (raw: string | undefined): string =>
    normalizeHeaderText(raw ?? '').replace(/\s+/g, ' ').trim();

  const byCode = new Map<string, Employee>();
  const byName = new Map<string, Employee>();
  for (const emp of activeEmployees) {
    const codeKey = normalizeIdentityKey(emp.personnelCode);
    if (codeKey && !byCode.has(codeKey)) byCode.set(codeKey, emp);
    const nameKey = normalizeName(emp.fullName);
    if (nameKey && !byName.has(nameKey)) byName.set(nameKey, emp);
  }

  const headerRow = (rows[0] ?? []).map((cell) => normalizeHeaderText(cell));
  const findCol = (predicate: (header: string) => boolean): number =>
    headerRow.findIndex(predicate);
  const codeCol = findCol(
    (h) => h.includes('شماره کارمندی') || h.includes('کد پرسنلی') || h === 'کد'
  );
  const nameCol = findCol(
    (h) =>
      h.includes('نام و نام خانوادگی') || h.includes('نام خانوادگی') || h === 'نام'
  );
  const amountCol = findCol(
    (h) =>
      h.includes('مبلغ') &&
      !h.includes('روزانه') &&
      !h.includes('سنوات') &&
      !h.includes('کارکرد')
  );
  const dailyPayCol = findCol((h) => h.includes('روزانه') && h.includes('حقوق'));
  const seniorityCol = findCol((h) => h.includes('سنوات'));
  const workBasisCol = findCol((h) => h.includes('کارکرد') && !h.includes('اضافه'));

  const result: DecreeExcelImportResult = {
    updates: [],
    matchedCount: 0,
    skippedRowCount: 0,
    notFoundNames: [],
  };

  const anyHeaderFound =
    codeCol >= 0 ||
    nameCol >= 0 ||
    amountCol >= 0 ||
    dailyPayCol >= 0 ||
    seniorityCol >= 0 ||
    workBasisCol >= 0;
  if (!anyHeaderFound) {
    return result;
  }

  // سلول خالی = -1 یعنی مقدار فعلی کارمند حفظ شود.
  const readOptionalNumber = (row: ReadonlyArray<string>, idx: number): number => {
    if (idx < 0) return -1;
    const text = (row[idx] ?? '').trim();
    if (!text) return -1;
    return parseExcelNumber(text);
  };

  const updatesById = new Map<string, DecreeImportUpdate>();

  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((cell) => !(cell ?? '').trim())) continue;

    const codeVal = codeCol >= 0 ? normalizeIdentityKey(row[codeCol]) : '';
    const nameVal = nameCol >= 0 ? normalizeName(row[nameCol]) : '';
    let matched: Employee | undefined;
    if (codeVal) matched = byCode.get(codeVal);
    if (!matched && nameVal) matched = byName.get(nameVal);
    if (!matched) {
      result.skippedRowCount += 1;
      const label = nameVal || codeVal || toEnglishDigits((row[0] ?? '').trim());
      if (label) result.notFoundNames.push(label);
      continue;
    }

    const amountVal = readOptionalNumber(row, amountCol);
    const seniorityRaw = readOptionalNumber(row, seniorityCol);
    const feeRaw = readOptionalNumber(row, workBasisCol);
    const payRaw = readOptionalNumber(row, dailyPayCol);

    const currentSeniority = Math.max(
      0,
      Math.round(
        resolveEmployeeSeniority(
          { ...matched, decreeRegistered: true },
          safeDays
        ).dailySeniority
      )
    );
    const seniority =
      seniorityRaw >= 0 ? Math.round(seniorityRaw) : currentSeniority;
    const base =
      amountVal > 0
        ? Math.round(amountVal)
        : Math.max(0, Math.round(resolveEmployeeContractBaseSalary(matched)));

    // مرجع خودکار (بدون مبلغ دستی و بدون مبنای کارکرد دستی) برای تشخیص دستی/خودکار.
    const autoInfo = resolveEmployeeDecreeWorkDayRate(
      {
        baseMonthlySalary: base,
        contractBaseSalary: base,
        dailySeniority: seniority,
        seniorityAllowance: seniority * safeDays,
        dailyFee: 0,
        manualOneDayPay: 0,
        employmentType: matched.employmentType,
        decreeRegistered: true,
      },
      safeDays
    );
    const autoDailyFee = Math.round(autoInfo.autoDailyFee);

    let dailyFee: number;
    if (feeRaw < 0) {
      dailyFee = Math.max(0, Math.round(Number(matched.dailyFee) || 0));
    } else if (Math.round(feeRaw) === autoDailyFee) {
      dailyFee = 0;
    } else {
      dailyFee = Math.round(feeRaw);
    }

    const payBaseline = resolveEmployeeDecreeWorkDayRate(
      {
        baseMonthlySalary: base,
        contractBaseSalary: base,
        dailySeniority: seniority,
        seniorityAllowance: seniority * safeDays,
        dailyFee,
        manualOneDayPay: 0,
        employmentType: matched.employmentType,
        decreeRegistered: true,
      },
      safeDays
    );
    const baselineDailyPay = Math.round(payBaseline.calculatedOneDayRate);

    let manualOneDayPay: number;
    if (payRaw < 0) {
      manualOneDayPay = Math.max(
        0,
        Math.round(Number(matched.manualOneDayPay) || 0)
      );
    } else if (Math.round(payRaw) === baselineDailyPay) {
      manualOneDayPay = 0;
    } else {
      manualOneDayPay = Math.round(payRaw);
    }

    updatesById.set(matched.id, {
      employeeId: matched.id,
      baseMonthlySalary: base,
      dailySeniority: seniority,
      seniorityAllowance: seniority * safeDays,
      dailyFee,
      manualOneDayPay,
    });
  }

  result.updates = Array.from(updatesById.values());
  result.matchedCount = result.updates.length;
  return result;
}

