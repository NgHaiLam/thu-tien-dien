import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware, requireAdmin } from '../auth.js';
import {
  getBillItemByKey,
  getPaymentsForItem,
  getPeriodSummary,
  listPeriodBillItems,
  recordPayment,
  voidPayment,
} from '../services/debtEngine.js';
import { logAudit } from '../db.js';
import { PaymentMethod } from '../types.js';

export function createBillRoutes(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // List bills + debt-only items for a period with search & filters + summary
  router.get('/:periodCode', requireAuth, (req, res) => {
    const periodCode = String(req.params.periodCode);
    const { search, billType, status } = req.query as {
      search?: string;
      billType?: string;
      status?: string;
    };
    const items = listPeriodBillItems(db, periodCode, { search, billType, status });
    const summary = getPeriodSummary(db, periodCode);
    res.json({ items, summary });
  });

  // Get single bill/debt item detail + payment history + sibling bills of the same customer
  router.get('/:periodCode/item/:itemKey', requireAuth, (req, res) => {
    const periodCode = String(req.params.periodCode);
    const itemKey = String(req.params.itemKey);
    const item = getBillItemByKey(db, periodCode, decodeURIComponent(itemKey));
    if (!item) {
      res.status(404).json({ error: 'Không tìm thấy hóa đơn' });
      return;
    }
    const payments = getPaymentsForItem(db, periodCode, item.customer_code, item.bill_id);
    const siblingItems = listPeriodBillItems(db, periodCode).filter(
      (i) => i.customer_code === item.customer_code && i.item_key !== item.item_key
    );
    res.json({ item, payments, siblingItems });
  });

  // Record a payment (supports full, partial, overpayment, cash/transfer, debt-only)
  router.post('/:periodCode/pay', requireAuth, (req, res) => {
    try {
      const periodCode = String(req.params.periodCode);
      const { customer_code, bill_id, amount_received, method, note } = req.body as {
        customer_code?: string;
        bill_id?: number | null;
        amount_received?: number;
        method?: PaymentMethod;
        note?: string;
      };

      if (!customer_code || amount_received === undefined || Number.isNaN(Number(amount_received))) {
        res.status(400).json({ error: 'Thiếu thông tin khách hàng hoặc số tiền thực nhận' });
        return;
      }

      const cleanMethod: PaymentMethod = method === 'TRANSFER' ? 'TRANSFER' : 'CASH';
      const result = recordPayment(db, {
        periodCode,
        customerCode: customer_code,
        billId: bill_id !== undefined && bill_id !== null ? Number(bill_id) : null,
        amountReceived: Number(amount_received),
        method: cleanMethod,
        note,
        collectedBy: req.user!.id,
      });

      const payments = getPaymentsForItem(
        db,
        periodCode,
        customer_code,
        result.billItem.bill_id
      );

      res.status(201).json({
        ...result,
        payments,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể ghi nhận thu tiền' });
    }
  });

  // Void / undo a payment with mandatory reason
  router.post('/payments/:paymentId/void', requireAuth, (req, res) => {
    try {
      const paymentId = Number(req.params.paymentId);
      const { reason } = req.body as { reason?: string };
      const result = voidPayment(db, {
        paymentId,
        reason: reason || '',
        actorId: req.user!.id,
        actorRole: req.user!.role,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Không thể hủy phiếu thu' });
    }
  });

  // Add/update discrepancy note (Read-only meter values are NEVER modified!)
  router.post('/:periodCode/bills/:billId/note', requireAuth, (req, res) => {
    const periodCode = String(req.params.periodCode);
    const billId = Number(req.params.billId);
    const { note } = req.body as { note?: string };
    const cleanNote = String(note ?? '').trim();

    const bill = db
      .prepare('SELECT * FROM bills WHERE id = ? AND period_code = ?')
      .get(billId, periodCode) as any;
    if (!bill) {
      res.status(404).json({ error: 'Không tìm thấy hóa đơn' });
      return;
    }

    db.prepare(
      `UPDATE bills
       SET discrepancy_note = ?,
           note_by = ?,
           note_at = datetime('now', 'localtime'),
           note_resolved = 0,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(cleanNote, req.user!.id, billId);

    logAudit(db, req.user!.id, 'UPDATE_DISCREPANCY_NOTE', 'bills', billId, {
      customer_code: bill.customer_code,
      note: cleanNote,
    });

    const updatedItem = getBillItemByKey(db, periodCode, `bill:${billId}`);
    res.json({ item: updatedItem });
  });

  // Accountant resolves discrepancy note
  router.post('/:periodCode/bills/:billId/note/resolve', requireAuth, requireAdmin, (req, res) => {
    const periodCode = String(req.params.periodCode);
    const billId = Number(req.params.billId);
    const { resolved } = req.body as { resolved?: boolean };
    const val = resolved === false ? 0 : 1;

    db.prepare(
      `UPDATE bills SET note_resolved = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(val, billId);

    logAudit(db, req.user!.id, 'RESOLVE_DISCREPANCY_NOTE', 'bills', billId, {
      resolved: Boolean(val),
    });

    const updatedItem = getBillItemByKey(db, periodCode, `bill:${billId}`);
    res.json({ item: updatedItem });
  });

  return router;
}
