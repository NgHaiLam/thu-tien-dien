import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { DatabaseSync } from 'node:sqlite';
import { BillListItem, BillType, ExcelBillRowInput } from '../types.js';
import { removeVietnameseAccents } from '../utils/vietnamese.js';
import { listPeriodBillItems } from './debtEngine.js';

export interface ParsedExcelPreview {
  detectedHeaderRow: number;
  totalRawRows: number;
  validRows: ExcelBillRowInput[];
  warnings: { rowNumber: number; message: string }[];
  errors: { rowNumber: number; message: string }[];
  duplicateInFile: string[];
  summary: {
    totalConsumption: number;
    totalBaseAmount: number;
    totalTaxAmount: number;
    totalAmountDue: number;
  };
}

function parseVietnameseNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : NaN;
  }
  if (val === null || val === undefined) return 0;
  let str = String(val).trim();
  if (!str) return 0;
  // Remove currency symbols and spaces
  str = str.replace(/[đ₫VNĐ\s]/gi, '');
  // Handle Vietnamese formatting like 1.250.000 or 1,250,000
  const dotCount = (str.match(/\./g) || []).length;
  const commaCount = (str.match(/,/g) || []).length;
  if (dotCount > 1 && commaCount === 0) {
    str = str.replace(/\./g, '');
  } else if (commaCount > 1 && dotCount === 0) {
    str = str.replace(/,/g, '');
  } else if (dotCount === 1 && commaCount === 0) {
    // Check if looks like thousands separator (e.g., 120.000 -> 3 digits after dot)
    const parts = str.split('.');
    if (parts[1] && parts[1].length === 3) {
      str = str.replace(/\./g, '');
    }
  } else if (commaCount === 1 && dotCount === 0) {
    const parts = str.split(',');
    if (parts[1] && parts[1].length === 3) {
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(',', '.');
    }
  } else if (dotCount >= 1 && commaCount >= 1) {
    // Determine whichever appears last as decimal separator
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  }
  const n = Number(str);
  return Number.isFinite(n) ? n : NaN;
}

function normalizeHeader(cell: unknown): string {
  return removeVietnameseAccents(String(cell ?? ''))
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses the standard 10-column accounting Excel sheet:
 * 1. STT | 2. Mã KH | 3. Tên Khách Hàng | 4. Địa Chỉ | 5. Chỉ số đầu |
 * 6. Chỉ số cuối | 7. Điện TT | 8. Tiền | 9. Tiền thuế | 10. PT (Phải thu)
 */
export function parseAccountingExcel(buffer: Buffer): ParsedExcelPreview {
  const workbook = XLSX.read(buffer, { type: 'buffer', raw: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('File Excel không có trang tính (sheet) nào');
  }
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  if (matrix.length === 0) {
    throw new Error('File Excel trống');
  }

  // Auto-detect header row (look within first 20 rows for "ma kh" or "ten khach hang")
  let headerRowIdx = -1;
  let colMap: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const normCells = row.map(normalizeHeader);
    const maKhIdx = normCells.findIndex(
      (c) => c === 'ma kh' || c === 'makh' || c.includes('ma khach hang') || c.includes('ma kh')
    );
    const tenKhIdx = normCells.findIndex(
      (c) => c.includes('ten khach') || c === 'ten kh' || c.includes('ho ten')
    );

    if (maKhIdx !== -1 && tenKhIdx !== -1) {
      headerRowIdx = i;
      const findCol = (preds: ((s: string) => boolean)[], fallback: number): number => {
        for (const p of preds) {
          const idx = normCells.findIndex(p);
          if (idx !== -1) return idx;
        }
        return fallback;
      };
      const sttIdx = findCol([(s) => s === 'stt' || s === 'tt'], Math.max(0, maKhIdx - 1));
      const addrIdx = findCol([(s) => s.includes('dia chi') || s === 'dc'], tenKhIdx + 1);
      const oldIdx = findCol(
        [(s) => s.includes('chi so dau') || s.includes('chi so cu') || s === 'cs dau' || s === 'cs cu'],
        addrIdx + 1
      );
      const newIdx = findCol(
        [(s) => s.includes('chi so cuoi') || s.includes('chi so moi') || s === 'cs cuoi' || s === 'cs moi'],
        oldIdx + 1
      );
      const consIdx = findCol(
        [(s) => s.includes('dien tt') || s.includes('tieu thu') || s === 'kwh' || s === 'sl'],
        newIdx + 1
      );
      const baseIdx = findCol(
        [(s) => s === 'tien' || s === 'tien dien' || (s.includes('tien') && !s.includes('thue') && !s.includes('phai'))],
        consIdx + 1
      );
      const taxIdx = findCol([(s) => s.includes('thue') || s.includes('vat')], baseIdx + 1);
      const ptIdx = findCol(
        [(s) => s === 'pt' || s.includes('phai thu') || s.includes('tong tien') || s.includes('thanh tien')],
        taxIdx + 1
      );
      colMap = [sttIdx, maKhIdx, tenKhIdx, addrIdx, oldIdx, newIdx, consIdx, baseIdx, taxIdx, ptIdx];
      break;
    }
  }

  // Fallback: assume row 0 is header and exact 10 columns 0..9
  if (headerRowIdx === -1) {
    headerRowIdx = 0;
  }

  const validRows: ExcelBillRowInput[] = [];
  const warnings: { rowNumber: number; message: string }[] = [];
  const errors: { rowNumber: number; message: string }[] = [];
  const seenCodes = new Set<string>();
  const duplicateInFile: string[] = [];

  let totalConsumption = 0;
  let totalBaseAmount = 0;
  let totalTaxAmount = 0;
  let totalAmountDue = 0;

  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const excelRowNum = i + 1;

    // Skip completely empty rows
    const nonEmpty = row.some((c) => String(c ?? '').trim() !== '');
    if (!nonEmpty) continue;

    const rawCode = String(row[colMap[1]] ?? '').trim();
    const rawName = String(row[colMap[2]] ?? '').trim();
    const rawStt = String(row[colMap[0]] ?? '').trim();

    // Skip footer summary rows ("Tổng cộng", "Cộng", "Tổng", etc.)
    const rowHeaderCheck = normalizeHeader(`${rawStt} ${rawCode} ${rawName}`);
    if (
      rowHeaderCheck.includes('tong cong') ||
      rowHeaderCheck === 'cong' ||
      rowHeaderCheck === 'tong' ||
      rowHeaderCheck.startsWith('tong ') ||
      rowHeaderCheck.includes('nguoi lap') ||
      rowHeaderCheck.includes('ke toan')
    ) {
      continue;
    }

    if (!rawCode) {
      if (rawName) {
        errors.push({ rowNumber: excelRowNum, message: `Thiếu Mã KH ở dòng có tên "${rawName}"` });
      }
      continue;
    }

    if (!rawName) {
      errors.push({ rowNumber: excelRowNum, message: `Thiếu Tên Khách Hàng cho Mã KH "${rawCode}"` });
      continue;
    }

    const stt = parseVietnameseNumber(row[colMap[0]]) || validRows.length + 1;
    const address = String(row[colMap[3]] ?? '').trim();
    const oldIndex = parseVietnameseNumber(row[colMap[4]]);
    const newIndex = parseVietnameseNumber(row[colMap[5]]);
    let consumption = parseVietnameseNumber(row[colMap[6]]);
    const baseAmount = parseVietnameseNumber(row[colMap[7]]);
    const taxAmount = parseVietnameseNumber(row[colMap[8]]);
    const amountDue = parseVietnameseNumber(row[colMap[9]]);

    if (
      Number.isNaN(oldIndex) ||
      Number.isNaN(newIndex) ||
      Number.isNaN(baseAmount) ||
      Number.isNaN(taxAmount) ||
      Number.isNaN(amountDue)
    ) {
      errors.push({
        rowNumber: excelRowNum,
        message: `Dữ liệu số không hợp lệ tại Mã KH "${rawCode}" (${rawName})`,
      });
      continue;
    }

    if (Number.isNaN(consumption)) {
      consumption = Math.max(0, newIndex - oldIndex);
      warnings.push({
        rowNumber: excelRowNum,
        message: `Tự động tính Điện TT = ${consumption} cho Mã KH ${rawCode}`,
      });
    }

    if (seenCodes.has(rawCode)) {
      duplicateInFile.push(rawCode);
      warnings.push({
        rowNumber: excelRowNum,
        message: `Trùng Mã KH "${rawCode}" trong cùng file Excel (dòng sau sẽ ghi đè dòng trước)`,
      });
    }
    seenCodes.add(rawCode);

    const roundedBase = Math.round(baseAmount);
    const roundedTax = Math.round(taxAmount);
    const roundedDue = Math.round(amountDue);

    validRows.push({
      stt: Math.round(stt),
      customer_code: rawCode,
      customer_name: rawName,
      address,
      old_index: oldIndex,
      new_index: newIndex,
      consumption,
      base_amount: roundedBase,
      tax_amount: roundedTax,
      amount_due: roundedDue,
    });

    totalConsumption += consumption;
    totalBaseAmount += roundedBase;
    totalTaxAmount += roundedTax;
    totalAmountDue += roundedDue;
  }

  return {
    detectedHeaderRow: headerRowIdx + 1,
    totalRawRows: Math.max(0, matrix.length - headerRowIdx - 1),
    validRows,
    warnings,
    errors,
    duplicateInFile: Array.from(new Set(duplicateInFile)),
    summary: {
      totalConsumption,
      totalBaseAmount,
      totalTaxAmount,
      totalAmountDue,
    },
  };
}

/**
 * Generates a standard 10-column sample Excel workbook for Sinh hoạt or Kinh doanh
 * so accountants can test importing immediately.
 */
export async function generateSampleExcelBuffer(billType: BillType): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(billType === 'SINH_HOAT' ? 'HoaDon_SinhHoat' : 'HoaDon_KinhDoanh');

  ws.addRow([
    billType === 'SINH_HOAT'
      ? 'BẢNG KÊ TIỀN ĐIỆN SINH HOẠT (MẪU 10 CỘT CHUẨN)'
      : 'BẢNG KÊ TIỀN ĐIỆN KINH DOANH (MẪU 10 CỘT CHUẨN)',
  ]);
  ws.mergeCells('A1:J1');
  ws.getCell('A1').font = { bold: true, size: 13 };
  ws.addRow([]);

  const headers = [
    'STT',
    'Mã KH',
    'Tên Khách Hàng',
    'Địa Chỉ',
    'Chỉ số đầu',
    'Chỉ số cuối',
    'Điện TT',
    'Tiền',
    'Tiền thuế',
    'PT',
  ];
  const headerRow = ws.addRow(headers);
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });

  const sampleData =
    billType === 'SINH_HOAT'
      ? [
          [1, '00101', 'Nguyễn Văn An', 'Số 12 Đường Lê Lợi, Tổ 1', 1200, 1385, 185, 420000, 33600, 453600],
          [2, '00102', 'Trần Thị Bình', 'Số 25 Đường Lê Lợi, Tổ 1', 850, 1010, 160, 350000, 28000, 378000],
          [3, '00103', 'Lê Hoàng Cường', 'Số 08 Ngõ 3 Trần Hưng Đạo', 2400, 2650, 250, 610000, 48800, 658800],
          [4, '00104', 'Phạm Thị Dung', 'Số 44 Đường Nguyễn Trãi', 510, 630, 120, 250000, 20000, 270000],
          [5, '00105', 'Hoàng Minh Đức', 'Số 19 Khu phố 2', 3100, 3420, 320, 820000, 65600, 885600],
        ]
      : [
          [1, '00101', 'Nguyễn Văn An', 'Số 12 Đường Lê Lợi, Tổ 1 (Tạp hóa)', 5100, 5450, 350, 1150000, 92000, 1242000],
          [2, '00201', 'Cửa hàng Quỳnh Hương', 'Số 88 Mặt tiền Quốc lộ 1A', 10200, 10850, 650, 2200000, 176000, 2376000],
          [3, '00202', 'Xưởng Mộc Thành Đạt', 'Lô B3 Khu tiểu thủ công nghiệp', 8400, 9200, 800, 2750000, 220000, 2970000],
        ];

  for (const row of sampleData) {
    const r = ws.addRow(row);
    // Keep Mã KH as string
    r.getCell(2).numFmt = '@';
    for (const colIdx of [8, 9, 10]) {
      r.getCell(colIdx).numFmt = '#,##0';
    }
  }

  ws.columns = [
    { width: 6 },
    { width: 12 },
    { width: 26 },
    { width: 32 },
    { width: 12 },
    { width: 12 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 15 },
  ];

  const arrayBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuf);
}

/**
 * Exports comprehensive accounting Excel (.xlsx) report for a Month or Quarter (Q1-Q4).
 * Includes all 10 original columns + management columns + Collector Reconciliation sheet.
 */
export async function exportReportExcel(
  db: DatabaseSync,
  params: {
    mode: 'MONTH' | 'QUARTER';
    periodCode?: string; // YYYY-MM when mode = MONTH
    year?: number;
    quarter?: number; // 1..4 when mode = QUARTER
  }
): Promise<{ buffer: Buffer; filename: string }> {
  let periodCodes: string[] = [];
  let titleLabel = '';
  let filename = '';

  if (params.mode === 'MONTH' && params.periodCode) {
    periodCodes = [params.periodCode];
    titleLabel = `KỲ THÁNG ${params.periodCode}`;
    filename = `BaoCao_ThuTienDien_${params.periodCode}.xlsx`;
  } else if (params.mode === 'QUARTER' && params.year && params.quarter) {
    const startMonth = (params.quarter - 1) * 3 + 1;
    periodCodes = [0, 1, 2].map(
      (offset) => `${params.year}-${String(startMonth + offset).padStart(2, '0')}`
    );
    titleLabel = `QUÝ ${params.quarter}/${params.year} (${periodCodes.join(', ')})`;
    filename = `BaoCao_ThuTienDien_Q${params.quarter}_${params.year}.xlsx`;
  } else {
    throw new Error('Tham số xuất báo cáo không hợp lệ');
  }

  const allItems: BillListItem[] = [];
  for (const code of periodCodes) {
    const items = listPeriodBillItems(db, code);
    allItems.push(...items);
  }

  // Payment breakdown by Cash/Transfer per item
  const placeholders = periodCodes.map(() => '?').join(',');
  const payRows = db
    .prepare(
      `SELECT p.period_code, p.customer_code, p.bill_id, p.method, p.total_received, u.full_name as collector_name
       FROM payments p
       JOIN users u ON u.id = p.collected_by
       WHERE p.period_code IN (${placeholders}) AND p.is_voided = 0`
    )
    .all(...periodCodes) as any[];

  const cashTransferByKey = new Map<string, { cash: number; transfer: number }>();
  const collectorMap = new Map<
    string,
    { collectorName: string; count: number; cash: number; transfer: number; total: number }
  >();

  for (const p of payRows) {
    const itemKey = `${p.period_code}|${p.bill_id !== null ? `bill:${p.bill_id}` : `debt:${p.customer_code}`}`;
    const entry = cashTransferByKey.get(itemKey) || { cash: 0, transfer: 0 };
    if (p.method === 'CASH') entry.cash += p.total_received;
    else entry.transfer += p.total_received;
    cashTransferByKey.set(itemKey, entry);

    const col = collectorMap.get(p.collector_name) || {
      collectorName: p.collector_name,
      count: 0,
      cash: 0,
      transfer: 0,
      total: 0,
    };
    col.count += 1;
    if (p.method === 'CASH') col.cash += p.total_received;
    else col.transfer += p.total_received;
    col.total += p.total_received;
    collectorMap.set(p.collector_name, col);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ứng dụng Thu Tiền Điện Nội Bộ';
  wb.created = new Date();

  // Sheet 1: Chi tiết hóa đơn (10 cột gốc + cột quản lý)
  const ws = wb.addWorksheet('ChiTiet_ThuTienDien');
  ws.addRow([`BÁO CÁO TỔNG HỢP THU TIỀN ĐIỆN - ${titleLabel}`]);
  ws.mergeCells('A1:V1');
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF0F4C81' } };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;
  ws.addRow([]);

  const headers = [
    // 10 cột chuẩn gốc kế toán
    'STT',
    'Mã KH',
    'Tên Khách Hàng',
    'Địa Chỉ',
    'Chỉ số đầu',
    'Chỉ số cuối',
    'Điện TT',
    'Tiền',
    'Tiền thuế',
    'PT',
    // Cột quản lý của ứng dụng
    'Kỳ thu',
    'Loại hóa đơn',
    'Nợ kỳ trước',
    'Khấu trừ trả thừa',
    'Tổng phải thu',
    'Thực thu Tiền mặt',
    'Thực thu Chuyển khoản',
    'Tổng thực thu',
    'Dư nợ chuyển kỳ sau',
    'Trạng thái thu',
    'Người thu / Thời gian',
    'Ghi chú sai số',
  ];

  const hRow = ws.addRow(headers);
  hRow.height = 24;
  hRow.eachCell((cell, colNumber) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: colNumber <= 10 ? 'FF0F4C81' : 'FF1E6F5C' },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin' },
      bottom: { style: 'thin' },
      left: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  const billTypeLabel = (t: BillListItem['bill_type']) =>
    t === 'SINH_HOAT' ? 'Sinh hoạt' : t === 'KINH_DOANH' ? 'Kinh doanh' : 'Chỉ thu nợ cũ';
  const statusLabel = (s: BillListItem['status']) =>
    s === 'PAID' ? 'Đã thu' : s === 'PARTIAL' ? 'Nợ một phần' : 'Chưa thanh toán';

  let sumConsumption = 0;
  let sumBase = 0;
  let sumTax = 0;
  let sumPt = 0;
  let sumOldDebt = 0;
  let sumCredit = 0;
  let sumTotalDue = 0;
  let sumCash = 0;
  let sumTransfer = 0;
  let sumPaid = 0;
  let sumRemaining = 0;

  allItems.forEach((item, idx) => {
    const ct = cashTransferByKey.get(`${item.period_code}|${item.item_key}`) || {
      cash: 0,
      transfer: 0,
    };
    const totalCollected = ct.cash + ct.transfer;
    const collectorInfo = item.last_collector_name
      ? `${item.last_collector_name} (${item.last_collected_at ?? ''})`
      : '';

    const r = ws.addRow([
      item.stt || idx + 1,
      item.customer_code,
      item.customer_name,
      item.address,
      item.old_index,
      item.new_index,
      item.consumption,
      item.base_amount,
      item.tax_amount,
      item.amount_due,
      item.period_code,
      billTypeLabel(item.bill_type),
      item.opening_debt_shown,
      item.opening_credit_shown,
      item.total_due_initial,
      ct.cash,
      ct.transfer,
      totalCollected,
      item.total_remaining,
      statusLabel(item.status),
      collectorInfo,
      item.discrepancy_note,
    ]);

    r.getCell(2).numFmt = '@';
    for (const cIdx of [8, 9, 10, 13, 14, 15, 16, 17, 18, 19]) {
      r.getCell(cIdx).numFmt = '#,##0';
    }
    r.eachCell((cell) => {
      cell.border = {
        top: { style: 'hair' },
        bottom: { style: 'hair' },
        left: { style: 'hair' },
        right: { style: 'hair' },
      };
    });

    sumConsumption += item.consumption;
    sumBase += item.base_amount;
    sumTax += item.tax_amount;
    sumPt += item.amount_due;
    sumOldDebt += item.opening_debt_shown;
    sumCredit += item.opening_credit_shown;
    sumTotalDue += item.total_due_initial;
    sumCash += ct.cash;
    sumTransfer += ct.transfer;
    sumPaid += totalCollected;
    sumRemaining += item.total_remaining;
  });

  // Total row
  const totRow = ws.addRow([
    '',
    '',
    'TỔNG CỘNG',
    `${allItems.length} dòng`,
    '',
    '',
    sumConsumption,
    sumBase,
    sumTax,
    sumPt,
    '',
    '',
    sumOldDebt,
    sumCredit,
    sumTotalDue,
    sumCash,
    sumTransfer,
    sumPaid,
    sumRemaining,
    '',
    '',
    '',
  ]);
  totRow.font = { bold: true };
  totRow.eachCell((cell, colNumber) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    if ([8, 9, 10, 13, 14, 15, 16, 17, 18, 19].includes(colNumber)) {
      cell.numFmt = '#,##0';
    }
  });

  ws.columns = [
    { width: 6 },
    { width: 12 },
    { width: 24 },
    { width: 28 },
    { width: 11 },
    { width: 11 },
    { width: 10 },
    { width: 14 },
    { width: 13 },
    { width: 14 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 15 },
    { width: 15 },
    { width: 16 },
    { width: 18 },
    { width: 15 },
    { width: 17 },
    { width: 16 },
    { width: 26 },
    { width: 30 },
  ];

  // Sheet 2: Đối soát quỹ theo nhân viên thu
  const ws2 = wb.addWorksheet('DoiSoat_NhanVien');
  ws2.addRow([`ĐỐI SOÁT THU TIỀN THEO NHÂN VIÊN - ${titleLabel}`]);
  ws2.mergeCells('A1:E1');
  ws2.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF0F4C81' } };
  ws2.addRow([]);

  const h2 = ws2.addRow([
    'Nhân viên thu',
    'Số lượt thu',
    'Tiền mặt phải nộp quỹ',
    'Chuyển khoản (QR)',
    'Tổng cộng đã thu',
  ]);
  h2.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };
  });

  for (const c of collectorMap.values()) {
    const r = ws2.addRow([c.collectorName, c.count, c.cash, c.transfer, c.total]);
    r.getCell(3).numFmt = '#,##0';
    r.getCell(4).numFmt = '#,##0';
    r.getCell(5).numFmt = '#,##0';
  }

  ws2.columns = [
    { width: 26 },
    { width: 14 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
  ];

  const arr = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(arr), filename };
}
