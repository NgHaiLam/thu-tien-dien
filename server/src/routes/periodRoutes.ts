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

  return router;
}
