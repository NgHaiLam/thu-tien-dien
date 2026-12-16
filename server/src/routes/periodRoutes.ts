import { Router } from 'express';
import multer from 'multer';
import { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware, requireAdmin } from '../auth.js';
import {
  closeBillingPeriod,
  createBillingPeriod,
  getPeriodSummary,
  importBillsForPeriod,
  reopenBillingPeriod,
  setOpeningDebt,
} from '../services/debtEngine.js';
import { generateSampleExcelBuffer, parseAccountingExcel } from '../services/excelService.js';
import { BillType, ExcelBillRowInput } from '../types.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export function createPeriodRoutes(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // List all periods with quick summary
  router.get('/', requireAuth, (_req, res) => {
    const periods = db
      .prepare('SELECT * FROM billing_periods ORDER BY code DESC')
      .all() as any[];
    const enriched = periods.map((p) => ({
      ...p,
      summary: getPeriodSummary(db, p.code),
    }));
    res.json({ periods: enriched });
  });

  // Create a new billing period (carries over closing_debt from prior period)
  router.post('/', requireAuth, requireAdmin, (req, res) => {
    try {
      const { code } = req.body as { code?: string };
      if (!code) {
        res.status(400).json({ error: 'Vui lòng nhập mã kỳ thu (VD: 2026-12)' });
        return;
      }
      const result = createBillingPeriod(db, code.trim(), req.user!.id);
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể tạo kỳ thu mới' });
    }
  });

  // Close a period
  router.post('/:code/close', requireAuth, requireAdmin, (req, res) => {
    try {
      const period = closeBillingPeriod(db, String(req.params.code), req.user!.id);
      res.json({ period });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể chốt kỳ thu' });
    }
  });

  // Reopen a closed period (Admin emergency)
  router.post('/:code/reopen', requireAuth, requireAdmin, (req, res) => {
    try {
      const period = reopenBillingPeriod(db, String(req.params.code), req.user!.id);
      res.json({ period });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể mở lại kỳ thu' });
    }
  });

  // Set opening debt (or overpayment credit < 0) for a customer
  router.post('/:code/opening-debt', requireAuth, requireAdmin, (req, res) => {
    try {
      const { customer_code, full_name, address, opening_debt } = req.body as {
        customer_code?: string;
        full_name?: string;
        address?: string;
        opening_debt?: number;
      };
      if (!customer_code || opening_debt === undefined || Number.isNaN(Number(opening_debt))) {
        res.status(400).json({ error: 'Vui lòng nhập Mã KH và số tiền công nợ đầu kỳ' });
        return;
      }
      const cpd = setOpeningDebt(
        db,
        String(req.params.code),
        {
          customer_code,
          full_name,
          address,
          opening_debt: Number(opening_debt),
        },
        req.user!.id
      );
      res.json({ debt: cpd });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể cập nhật công nợ đầu kỳ' });
    }
  });

  // Download sample 10-column Excel file
  router.get('/sample-excel/:billType', requireAuth, async (req, res) => {
    try {
      const rawType = String(req.params.billType).toUpperCase();
      const billType: BillType = rawType === 'KINH_DOANH' ? 'KINH_DOANH' : 'SINH_HOAT';
      const buffer = await generateSampleExcelBuffer(billType);
      const fname =
        billType === 'SINH_HOAT' ? 'Mau_Excel_10Cot_SinhHoat.xlsx' : 'Mau_Excel_10Cot_KinhDoanh.xlsx';
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buffer);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Lỗi tạo file Excel mẫu' });
    }
  });

  // Preview 10-column Excel file before committing
  router.post('/:code/import/preview', requireAuth, requireAdmin, upload.single('file'), (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Vui lòng chọn file Excel (.xlsx / .xls)' });
        return;
      }
      const billType = (req.body.billType || 'SINH_HOAT') as BillType;
      if (billType !== 'SINH_HOAT' && billType !== 'KINH_DOANH') {
        res.status(400).json({ error: 'Loại hóa đơn phải là SINH_HOAT hoặc KINH_DOANH' });
        return;
      }
      const preview = parseAccountingExcel(req.file.buffer);

      const periodCode = String(req.params.code);
      // Check existing bills in DB for this period & billType
      const existingBills = db
        .prepare(
          `SELECT b.customer_code,
                  (SELECT COUNT(*) FROM payments p WHERE p.bill_id = b.id AND p.is_voided = 0) as pay_count
           FROM bills b
           WHERE b.period_code = ? AND b.bill_type = ?`
        )
        .all(periodCode, billType) as { customer_code: string; pay_count: number }[];
      const existingMap = new Map(existingBills.map((e) => [e.customer_code, e.pay_count]));

      let willInsert = 0;
      let willUpdate = 0;
      let willSkipPaid = 0;
      for (const r of preview.validRows) {
        const payCnt = existingMap.get(r.customer_code);
        if (payCnt === undefined) willInsert++;
        else if (payCnt > 0) willSkipPaid++;
        else willUpdate++;
      }

      res.json({
        billType,
        periodCode: req.params.code,
        ...preview,
        dbImpact: { willInsert, willUpdate, willSkipPaid },
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể đọc file Excel' });
    }
  });

  // Commit previewed rows into database
  router.post('/:code/import/commit', requireAuth, requireAdmin, (req, res) => {
    try {
      const { billType, rows } = req.body as {
        billType?: BillType;
        rows?: ExcelBillRowInput[];
      };
      if (billType !== 'SINH_HOAT' && billType !== 'KINH_DOANH') {
        res.status(400).json({ error: 'Loại hóa đơn không hợp lệ' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'Không có dòng dữ liệu hợp lệ để nhập' });
        return;
      }
      const result = importBillsForPeriod(db, String(req.params.code), billType, rows, req.user!.id);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Lỗi lưu dữ liệu hóa đơn' });
    }
  });

  // Quick Demo Data Loader (Admin only) to immediately test all scenarios
  router.post('/seed-demo', requireAuth, requireAdmin, (req, res) => {
    try {
      const now = new Date();
      const code =
        (req.body?.code as string) ||
        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

      const exists = db.prepare('SELECT code FROM billing_periods WHERE code = ?').get(code);
      if (!exists) {
        createBillingPeriod(db, code, req.user!.id);
      }

      // 1. Set opening debts / overpayment credits to showcase every rule
      setOpeningDebt(
        db,
        code,
        {
          customer_code: '00101',
          full_name: 'Nguyễn Văn An',
          address: 'Số 12 Đường Lê Lợi, Tổ 1',
          opening_debt: 180000, // Có cả SH + KD -> nợ cũ chỉ hiện ở SH!
        },
        req.user!.id
      );
      setOpeningDebt(
        db,
        code,
        {
          customer_code: '00102',
          full_name: 'Trần Thị Bình',
          address: 'Số 25 Đường Lê Lợi, Tổ 1',
          opening_debt: 150000, // Test thu thiếu / ưu tiên trừ nợ cũ
        },
        req.user!.id
      );
      setOpeningDebt(
        db,
        code,
        {
          customer_code: '00103',
          full_name: 'Lê Hoàng Cường',
          address: 'Số 08 Ngõ 3 Trần Hưng Đạo',
          opening_debt: -50000, // Khách trả thừa tháng trước -> tự khấu trừ!
        },
        req.user!.id
      );
      setOpeningDebt(
        db,
        code,
        {
          customer_code: '00199',
          full_name: 'Đỗ Văn Nghỉ (Ngưng dùng)',
          address: 'Số 05 Cuối hẻm Tổ 3',
          opening_debt: 220000, // Khách không có hóa đơn mới, chỉ còn nợ cũ!
        },
        req.user!.id
      );

      // 2. Import Sinh hoạt
      importBillsForPeriod(
        db,
        code,
        'SINH_HOAT',
        [
          {
            stt: 1,
            customer_code: '00101',
            customer_name: 'Nguyễn Văn An',
            address: 'Số 12 Đường Lê Lợi, Tổ 1',
            old_index: 1200,
            new_index: 1385,
            consumption: 185,
            base_amount: 420000,
            tax_amount: 33600,
            amount_due: 453600,
          },
          {
            stt: 2,
            customer_code: '00102',
            customer_name: 'Trần Thị Bình',
            address: 'Số 25 Đường Lê Lợi, Tổ 1',
            old_index: 850,
            new_index: 1010,
            consumption: 160,
            base_amount: 350000,
            tax_amount: 28000,
            amount_due: 378000,
          },
          {
            stt: 3,
            customer_code: '00103',
            customer_name: 'Lê Hoàng Cường',
            address: 'Số 08 Ngõ 3 Trần Hưng Đạo',
            old_index: 2400,
            new_index: 2650,
            consumption: 250,
            base_amount: 610000,
            tax_amount: 48800,
            amount_due: 658800,
          },
          {
            stt: 4,
            customer_code: '00104',
            customer_name: 'Phạm Thị Dung',
            address: 'Số 44 Đường Nguyễn Trãi',
            old_index: 510,
            new_index: 630,
            consumption: 120,
            base_amount: 250000,
            tax_amount: 20000,
            amount_due: 270000,
          },
        ],
        req.user!.id
      );

      // 3. Import Kinh doanh (00101 has BOTH SH and KD)
      importBillsForPeriod(
        db,
        code,
        'KINH_DOANH',
        [
          {
            stt: 1,
            customer_code: '00101',
            customer_name: 'Nguyễn Văn An',
            address: 'Số 12 Đường Lê Lợi, Tổ 1',
            old_index: 5100,
            new_index: 5450,
            consumption: 350,
            base_amount: 1150000,
            tax_amount: 92000,
            amount_due: 1242000,
          },
          {
            stt: 2,
            customer_code: '00201',
            customer_name: 'Cửa hàng Quỳnh Hương',
            address: 'Số 88 Mặt tiền Quốc lộ 1A',
            old_index: 10200,
            new_index: 10850,
            consumption: 650,
            base_amount: 2200000,
            tax_amount: 176000,
            amount_due: 2376000,
          },
        ],
        req.user!.id
      );

      res.json({ ok: true, periodCode: code });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Lỗi nạp dữ liệu mẫu' });
    }
  });

  return router;
}
