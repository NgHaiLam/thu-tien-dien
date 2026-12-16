import * as XLSX from "xlsx";
import { BillType, removeVietnameseAccents, sql } from "./db.ts";
import { BillListItem, ExcelBillRowInput, listPeriodBillItems } from "./debtEngine.ts";

function parseVietnameseNumber(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
  if (val === null || val === undefined) return 0;
  let str = String(val).trim();
  if (!str) return 0;
  str = str.replace(/[đ₫VNĐ\s]/gi, "");
  const dotCount = (str.match(/\./g) || []).length;
  const commaCount = (str.match(/,/g) || []).length;
  if (dotCount > 1 && commaCount === 0) str = str.replace(/\./g, "");
  else if (commaCount > 1 && dotCount === 0) str = str.replace(/,/g, "");
  else if (dotCount === 1 && commaCount === 0) {
    const parts = str.split(".");
    if (parts[1] && parts[1].length === 3) str = str.replace(/\./g, "");
  } else if (commaCount === 1 && dotCount === 0) {
    const parts = str.split(",");
    if (parts[1] && parts[1].length === 3) str = str.replace(/,/g, "");
    else str = str.replace(",", ".");
  } else if (dotCount >= 1 && commaCount >= 1) {
    if (str.lastIndexOf(",") > str.lastIndexOf(".")) str = str.replace(/\./g, "").replace(",", ".");
    else str = str.replace(/,/g, "");
  }
  const n = Number(str);
  return Number.isFinite(n) ? n : NaN;
}

function normalizeHeader(cell: unknown): string {
  return removeVietnameseAccents(String(cell ?? ""))
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseAccountingExcel(buffer: Uint8Array) {
  const workbook = XLSX.read(buffer, { type: "array", raw: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error("File Excel không có trang tính (sheet) nào");
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: true });
  if (matrix.length === 0) throw new Error("File Excel trống");

  let headerRowIdx = -1;
  let colMap = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const normCells = row.map(normalizeHeader);
    const maKhIdx = normCells.findIndex(
      (c) => c === "ma kh" || c === "makh" || c.includes("ma khach hang") || c.includes("ma kh")
    );
    const tenKhIdx = normCells.findIndex(
      (c) => c.includes("ten khach") || c === "ten kh" || c.includes("ho ten")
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
      const sttIdx = findCol([(s) => s === "stt" || s === "tt"], Math.max(0, maKhIdx - 1));
      const addrIdx = findCol([(s) => s.includes("dia chi") || s === "dc"], tenKhIdx + 1);
      const oldIdx = findCol(
        [(s) => s.includes("chi so dau") || s.includes("chi so cu") || s === "cs dau" || s === "cs cu"],
        addrIdx + 1
      );
      const newIdx = findCol(
        [(s) => s.includes("chi so cuoi") || s.includes("chi so moi") || s === "cs cuoi" || s === "cs moi"],
        oldIdx + 1
      );
      const consIdx = findCol(
        [(s) => s.includes("dien tt") || s.includes("tieu thu") || s === "kwh" || s === "sl"],
        newIdx + 1
      );
      const baseIdx = findCol(
        [(s) => s === "tien" || s === "tien dien" || (s.includes("tien") && !s.includes("thue") && !s.includes("phai"))],
        consIdx + 1
      );
      const taxIdx = findCol([(s) => s.includes("thue") || s.includes("vat")], baseIdx + 1);
      const ptIdx = findCol(
        [(s) => s === "pt" || s.includes("phai thu") || s.includes("tong tien") || s.includes("thanh tien")],
        taxIdx + 1
      );
      colMap = [sttIdx, maKhIdx, tenKhIdx, addrIdx, oldIdx, newIdx, consIdx, baseIdx, taxIdx, ptIdx];
      break;
    }
  }
  if (headerRowIdx === -1) headerRowIdx = 0;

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
    if (!row.some((c) => String(c ?? "").trim() !== "")) continue;

    const rawCode = String(row[colMap[1]] ?? "").trim();
    const rawName = String(row[colMap[2]] ?? "").trim();
    const rawStt = String(row[colMap[0]] ?? "").trim();
    const check = normalizeHeader(`${rawStt} ${rawCode} ${rawName}`);
    if (
      check.includes("tong cong") ||
      check === "cong" ||
      check === "tong" ||
      check.startsWith("tong ") ||
      check.includes("nguoi lap") ||
      check.includes("ke toan")
    ) {
      continue;
    }

    if (!rawCode) {
      if (rawName) errors.push({ rowNumber: excelRowNum, message: `Thiếu Mã KH ở dòng "${rawName}"` });
      continue;
    }
    if (!rawName) {
      errors.push({ rowNumber: excelRowNum, message: `Thiếu Tên Khách Hàng cho Mã KH "${rawCode}"` });
      continue;
    }

    const stt = parseVietnameseNumber(row[colMap[0]]) || validRows.length + 1;
    const address = String(row[colMap[3]] ?? "").trim();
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
      errors.push({ rowNumber: excelRowNum, message: `Dữ liệu số không hợp lệ tại Mã KH "${rawCode}"` });
      continue;
    }

    if (Number.isNaN(consumption)) {
      consumption = Math.max(0, newIndex - oldIndex);
      warnings.push({ rowNumber: excelRowNum, message: `Tự tính Điện TT = ${consumption} cho Mã KH ${rawCode}` });
    }
    if (seenCodes.has(rawCode)) {
      duplicateInFile.push(rawCode);
      warnings.push({ rowNumber: excelRowNum, message: `Trùng Mã KH "${rawCode}" trong cùng file` });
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
    summary: { totalConsumption, totalBaseAmount, totalTaxAmount, totalAmountDue },
  };
}

export function generateSampleExcelUint8(billType: BillType): Uint8Array {
  const title =
    billType === "SINH_HOAT"
      ? "BẢNG KÊ TIỀN ĐIỆN SINH HOẠT (MẪU 10 CỘT CHUẨN)"
      : "BẢNG KÊ TIỀN ĐIỆN KINH DOANH (MẪU 10 CỘT CHUẨN)";

  const headers = [
    "STT",
    "Mã KH",
    "Tên Khách Hàng",
    "Địa Chỉ",
    "Chỉ số đầu",
    "Chỉ số cuối",
    "Điện TT",
    "Tiền",
    "Tiền thuế",
    "PT",
  ];

  const sampleData =
    billType === "SINH_HOAT"
      ? [
          [1, "00101", "Nguyễn Văn An", "Số 12 Đường Lê Lợi, Tổ 1", 1200, 1385, 185, 420000, 33600, 453600],
          [2, "00102", "Trần Thị Bình", "Số 25 Đường Lê Lợi, Tổ 1", 850, 1010, 160, 350000, 28000, 378000],
          [3, "00103", "Lê Hoàng Cường", "Số 08 Ngõ 3 Trần Hưng Đạo", 2400, 2650, 250, 610000, 48800, 658800],
          [4, "00104", "Phạm Thị Dung", "Số 44 Đường Nguyễn Trãi", 510, 630, 120, 250000, 20000, 270000],
          [5, "00105", "Hoàng Minh Đức", "Số 19 Khu phố 2", 3100, 3420, 320, 820000, 65600, 885600],
        ]
      : [
          [1, "00101", "Nguyễn Văn An", "Số 12 Đường Lê Lợi, Tổ 1 (Tạp hóa)", 5100, 5450, 350, 1150000, 92000, 1242000],
          [2, "00201", "Cửa hàng Quỳnh Hương", "Số 88 Mặt tiền Quốc lộ 1A", 10200, 10850, 650, 2200000, 176000, 2376000],
          [3, "00202", "Xưởng Mộc Thành Đạt", "Lô B3 Khu tiểu thủ công nghiệp", 8400, 9200, 800, 2750000, 220000, 2970000],
        ];

  const aoa = [[title], [], headers, ...sampleData];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 6 },
    { wch: 12 },
    { wch: 26 },
    { wch: 32 },
    { wch: 12 },
    { wch: 12 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    ws,
    billType === "SINH_HOAT" ? "HoaDon_SinhHoat" : "HoaDon_KinhDoanh"
  );
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

export async function exportReportExcelUint8(params: {
  mode: "MONTH" | "QUARTER";
  periodCode?: string;
  year?: number;
  quarter?: number;
}): Promise<{ data: Uint8Array; filename: string }> {
  let periodCodes: string[] = [];
  let titleLabel = "";
  let filename = "";

  if (params.mode === "MONTH" && params.periodCode) {
    periodCodes = [params.periodCode];
    titleLabel = `KỲ THÁNG ${params.periodCode}`;
    filename = `BaoCao_ThuTienDien_${params.periodCode}.xlsx`;
  } else if (params.mode === "QUARTER" && params.year && params.quarter) {
    const startMonth = (params.quarter - 1) * 3 + 1;
    periodCodes = [0, 1, 2].map(
      (offset) => `${params.year}-${String(startMonth + offset).padStart(2, "0")}`
    );
    titleLabel = `QUÝ ${params.quarter}/${params.year} (${periodCodes.join(", ")})`;
    filename = `BaoCao_ThuTienDien_Q${params.quarter}_${params.year}.xlsx`;
  } else {
    throw new Error("Tham số xuất báo cáo không hợp lệ");
  }

  const allItems: BillListItem[] = [];
  for (const code of periodCodes) {
    allItems.push(...(await listPeriodBillItems(code)));
  }

  const payRows = await sql`
    select p.period_code, p.customer_code, p.bill_id, p.method, p.total_received, u.full_name as collector_name
    from public.payments p
    join public.users u on u.id = p.collected_by
    where p.period_code = any(${periodCodes}) and p.is_voided = false
  `;

  const cashTransferByKey = new Map<string, { cash: number; transfer: number }>();
  const collectorMap = new Map<
    string,
    { collectorName: string; count: number; cash: number; transfer: number; total: number }
  >();

  for (const p of payRows) {
    const amt = Math.round(Number(p.total_received ?? 0));
    const itemKey = `${p.period_code}|${p.bill_id !== null ? `bill:${Number(p.bill_id)}` : `debt:${p.customer_code}`}`;
    const entry = cashTransferByKey.get(itemKey) || { cash: 0, transfer: 0 };
    if (p.method === "CASH") entry.cash += amt;
    else entry.transfer += amt;
    cashTransferByKey.set(itemKey, entry);

    const col = collectorMap.get(p.collector_name) || {
      collectorName: p.collector_name,
      count: 0,
      cash: 0,
      transfer: 0,
      total: 0,
    };
    col.count += 1;
    if (p.method === "CASH") col.cash += amt;
    else col.transfer += amt;
    col.total += amt;
    collectorMap.set(p.collector_name, col);
  }

  const billTypeLabel = (t: BillListItem["bill_type"]) =>
    t === "SINH_HOAT" ? "Sinh hoạt" : t === "KINH_DOANH" ? "Kinh doanh" : "Chỉ thu nợ cũ";
  const statusLabel = (s: BillListItem["status"]) =>
    s === "PAID" ? "Đã thu" : s === "PARTIAL" ? "Nợ một phần" : "Chưa thanh toán";

  const headers = [
    "STT",
    "Mã KH",
    "Tên Khách Hàng",
    "Địa Chỉ",
    "Chỉ số đầu",
    "Chỉ số cuối",
    "Điện TT",
    "Tiền",
    "Tiền thuế",
    "PT",
    "Kỳ thu",
    "Loại hóa đơn",
    "Nợ kỳ trước",
    "Khấu trừ trả thừa",
    "Tổng phải thu",
    "Thực thu Tiền mặt",
    "Thực thu Chuyển khoản",
    "Tổng thực thu",
    "Dư nợ chuyển kỳ sau",
    "Trạng thái thu",
    "Người thu / Thời gian",
    "Ghi chú sai số",
  ];

  const aoa: unknown[][] = [[`BÁO CÁO TỔNG HỢP THU TIỀN ĐIỆN - ${titleLabel}`], [], headers];

  let sCons = 0, sBase = 0, sTax = 0, sPt = 0, sOld = 0, sCred = 0, sDue = 0, sCash = 0, sTr = 0, sPaid = 0, sRem = 0;

  allItems.forEach((item, idx) => {
    const ct = cashTransferByKey.get(`${item.period_code}|${item.item_key}`) || { cash: 0, transfer: 0 };
    const totalCol = ct.cash + ct.transfer;
    const collectorInfo = item.last_collector_name
      ? `${item.last_collector_name} (${item.last_collected_at ?? ""})`
      : "";

    aoa.push([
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
      totalCol,
      item.total_remaining,
      statusLabel(item.status),
      collectorInfo,
      item.discrepancy_note,
    ]);

    sCons += item.consumption;
    sBase += item.base_amount;
    sTax += item.tax_amount;
    sPt += item.amount_due;
    sOld += item.opening_debt_shown;
    sCred += item.opening_credit_shown;
    sDue += item.total_due_initial;
    sCash += ct.cash;
    sTr += ct.transfer;
    sPaid += totalCol;
    sRem += item.total_remaining;
  });

  aoa.push([
    "",
    "",
    "TỔNG CỘNG",
    `${allItems.length} dòng`,
    "",
    "",
    sCons,
    sBase,
    sTax,
    sPt,
    "",
    "",
    sOld,
    sCred,
    sDue,
    sCash,
    sTr,
    sPaid,
    sRem,
    "",
    "",
    "",
  ]);

  const ws1 = XLSX.utils.aoa_to_sheet(aoa);
  const ws2Aoa: unknown[][] = [
    [`ĐỐI SOÁT THU TIỀN THEO NHÂN VIÊN - ${titleLabel}`],
    [],
    ["Nhân viên thu", "Số lượt thu", "Tiền mặt phải nộp quỹ", "Chuyển khoản (QR)", "Tổng cộng đã thu"],
    ...Array.from(collectorMap.values()).map((c) => [
      c.collectorName,
      c.count,
      c.cash,
      c.transfer,
      c.total,
    ]),
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(ws2Aoa);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, "ChiTiet_ThuTienDien");
  XLSX.utils.book_append_sheet(wb, ws2, "DoiSoat_NhanVien");

  const data = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  return { data, filename };
}
