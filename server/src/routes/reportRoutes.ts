import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware, requireAdmin } from '../auth.js';
import { exportReportExcel } from '../services/excelService.js';
import { listPeriodBillItems } from '../services/debtEngine.js';

export function createReportRoutes(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Collector Cash / Transfer reconciliation summary (Admin sees all; Collector sees own)
  router.get('/reconciliation', requireAuth, (req, res) => {
    const { periodCode, date } = req.query as { periodCode?: string; date?: string };
    const conditions = ['p.is_voided = 0'];
    const params: any[] = [];

    if (periodCode) {
      conditions.push('p.period_code = ?');
      params.push(periodCode);
    }
    if (date) {
      conditions.push("substr(p.collected_at, 1, 10) = ?");
      params.push(date);
    }
    if (req.user!.role === 'COLLECTOR') {
      conditions.push('p.collected_by = ?');
      params.push(req.user!.id);
    }

    const rows = db
      .prepare(
        `SELECT
           u.id as user_id,
           u.full_name,
           u.username,
           COUNT(p.id) as payment_count,
           COALESCE(SUM(CASE WHEN p.method = 'CASH' THEN p.total_received ELSE 0 END), 0) as cash_total,
           COALESCE(SUM(CASE WHEN p.method = 'TRANSFER' THEN p.total_received ELSE 0 END), 0) as transfer_total,
           COALESCE(SUM(p.total_received), 0) as grand_total
         FROM payments p
         JOIN users u ON u.id = p.collected_by
         WHERE ${conditions.join(' AND ')}
         GROUP BY u.id
         ORDER BY grand_total DESC`
      )
      .all(...params);

    res.json({ collectors: rows });
  });

  // Discrepancy notes list for Accountant review
  router.get('/discrepancies/:periodCode', requireAuth, (req, res) => {
    const items = listPeriodBillItems(db, String(req.params.periodCode), { status: 'HAS_NOTE' });
    res.json({ items });
  });

  // Export Excel by Month or Quarter (Q1-Q4)
  router.get('/export', requireAuth, requireAdmin, async (req, res) => {
    try {
      const mode = String(req.query.mode || 'MONTH').toUpperCase() as 'MONTH' | 'QUARTER';
      const periodCode = req.query.periodCode ? String(req.query.periodCode) : undefined;
      const year = req.query.year ? Number(req.query.year) : undefined;
      const quarter = req.query.quarter ? Number(req.query.quarter) : undefined;

      const { buffer, filename } = await exportReportExcel(db, {
        mode,
        periodCode,
        year,
        quarter,
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Lỗi xuất báo cáo Excel' });
    }
  });

  return router;
}
