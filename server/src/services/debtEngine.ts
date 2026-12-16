import { DatabaseSync } from 'node:sqlite';
import {
  BillListItem,
  BillRow,
  BillStatus,
  BillType,
  BillingPeriodRow,
  CustomerPeriodDebtRow,
  ExcelBillRowInput,
  PaymentMethod,
  PaymentRow,
  PaymentWithCollector,
} from '../types.js';
import { logAudit, runInTransaction } from '../db.js';
import { normalizeSearchText } from '../utils/vietnamese.js';

export function getPreviousPeriodCode(code: string): string {
  const [yStr, mStr] = code.split('-');
  let y = Number(yStr);
  let m = Number(mStr) - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function getNextPeriodCode(code: string): string {
  const [yStr, mStr] = code.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

/**
 * Deterministic recalculation of a customer's entire debt & bill state in a billing period.
 * Guarantees:
 * 1. Opening debt is displayed & attached to ONLY ONE bill (SINH_HOAT preferred, else KINH_DOANH,
 *    unless a non-voided payment already collected old debt on KINH_DOANH before SINH_HOAT arrived).
 * 2. Previous overpayment credit (opening_debt < 0) automatically deducts from current bills
 *    (starting with attached bill).
 * 3. Payments deduct opening debt FIRST, then current bill, then record any excess as new overpayment credit.
 * 4. Closing debt = remainingOldDebt + sum(unpaid current bills) - remainingCredit - newOverpayment.
 */
export function recalculateCustomerPeriod(
  db: DatabaseSync,
  periodCode: string,
  customerCode: string
): CustomerPeriodDebtRow {
  let cpd = db
    .prepare('SELECT * FROM customer_period_debt WHERE period_code = ? AND customer_code = ?')
    .get(periodCode, customerCode) as CustomerPeriodDebtRow | undefined;

  if (!cpd) {
    db.prepare(
      `INSERT INTO customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
       VALUES (?, ?, 0, 0)`
    ).run(periodCode, customerCode);
    cpd = db
      .prepare('SELECT * FROM customer_period_debt WHERE period_code = ? AND customer_code = ?')
      .get(periodCode, customerCode) as unknown as CustomerPeriodDebtRow;
  }

  const bills = db
    .prepare(
      `SELECT * FROM bills
       WHERE period_code = ? AND customer_code = ?
       ORDER BY CASE WHEN bill_type = 'SINH_HOAT' THEN 0 ELSE 1 END, id ASC`
    )
    .all(periodCode, customerCode) as unknown as BillRow[];

  const activePayments = db
    .prepare(
      `SELECT * FROM payments
       WHERE period_code = ? AND customer_code = ? AND is_voided = 0
       ORDER BY id ASC`
    )
    .all(periodCode, customerCode) as unknown as PaymentRow[];

  // Determine attached_bill_id (single bill holding opening debt/credit)
  let attachedBillId: number | null = null;
  if (bills.length > 0) {
    // Check if an existing payment already applied old debt on a specific bill still present
    const billIds = new Set(bills.map((b) => b.id));
    const existingOldDebtPayment = activePayments.find(
      (p) => p.bill_id !== null && billIds.has(p.bill_id) && p.applied_to_old_debt > 0
    );
    if (existingOldDebtPayment && existingOldDebtPayment.bill_id !== null) {
      attachedBillId = existingOldDebtPayment.bill_id;
    } else {
      // Priority: SINH_HOAT (index 0 because of ORDER BY), else KINH_DOANH
      attachedBillId = bills[0].id;
    }
  }

  // Working states for bills
  const billState = new Map<
    number,
    {
      row: BillRow;
      creditApplied: number;
      paidCurrent: number;
    }
  >();
  for (const b of bills) {
    billState.set(b.id, { row: b, creditApplied: 0, paidCurrent: 0 });
  }

  const openingDebt = Math.round(cpd.opening_debt);
  let remainingOldDebt = Math.max(0, openingDebt);
  let remainingCredit = Math.max(0, -openingDebt);
  let openingDebtPaid = 0;
  let overpaymentCreditUsed = 0;
  let newOverpayment = 0;

  // Step A: Apply previous overpayment credit automatically (attached bill first, then any other bill)
  if (remainingCredit > 0 && bills.length > 0) {
    const orderedIds: number[] = [];
    if (attachedBillId !== null) orderedIds.push(attachedBillId);
    for (const b of bills) {
      if (!orderedIds.includes(b.id)) orderedIds.push(b.id);
    }

    for (const bId of orderedIds) {
      if (remainingCredit <= 0) break;
      const st = billState.get(bId)!;
      const need = Math.max(0, st.row.amount_due - st.creditApplied);
      const apply = Math.min(remainingCredit, need);
      st.creditApplied += apply;
      remainingCredit -= apply;
      overpaymentCreditUsed += apply;
    }
  }

  // Step B: Replay all active payments chronologically
  const updatePaymentStmt = db.prepare(
    `UPDATE payments
     SET applied_to_old_debt = ?, applied_to_current = ?, overpayment_credit = ?
     WHERE id = ?`
  );

  for (const p of activePayments) {
    let pRem = Math.max(0, Math.round(p.total_received));
    let appliedOld = 0;
    let appliedCur = 0;
    let overpay = 0;

    const isDebtCarrier = p.bill_id === null || p.bill_id === attachedBillId;

    // 1. Priority: deduct opening debt FIRST
    if (isDebtCarrier && remainingOldDebt > 0 && pRem > 0) {
      appliedOld = Math.min(pRem, remainingOldDebt);
      remainingOldDebt -= appliedOld;
      openingDebtPaid += appliedOld;
      pRem -= appliedOld;
    }

    // 2. Deduct current bill
    if (p.bill_id !== null && billState.has(p.bill_id) && pRem > 0) {
      const st = billState.get(p.bill_id)!;
      const billNeed = Math.max(0, st.row.amount_due - st.creditApplied - st.paidCurrent);
      appliedCur = Math.min(pRem, billNeed);
      st.paidCurrent += appliedCur;
      pRem -= appliedCur;
    }

    // 3. Any remaining amount becomes new overpayment credit for next period
    if (pRem > 0) {
      overpay = pRem;
      newOverpayment += overpay;
    }

    updatePaymentStmt.run(appliedOld, appliedCur, overpay, p.id);
  }

  // Step C: Update each bill's status
  const updateBillStmt = db.prepare(
    `UPDATE bills
     SET paid_current = ?, credit_applied = ?, status = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  );

  let totalBillsUnpaid = 0;
  for (const b of bills) {
    const st = billState.get(b.id)!;
    const billUnpaid = Math.max(0, st.row.amount_due - st.creditApplied - st.paidCurrent);
    totalBillsUnpaid += billUnpaid;

    const isAttached = b.id === attachedBillId;
    let status: BillStatus = 'UNPAID';

    if (isAttached) {
      if (remainingOldDebt === 0 && billUnpaid === 0) {
        status = 'PAID';
      } else if (
        st.paidCurrent > 0 ||
        st.creditApplied > 0 ||
        (openingDebt > 0 && openingDebtPaid > 0)
      ) {
        status = 'PARTIAL';
      } else {
        status = 'UNPAID';
      }
    } else {
      if (billUnpaid === 0) {
        status = 'PAID';
      } else if (st.paidCurrent > 0 || st.creditApplied > 0) {
        status = 'PARTIAL';
      } else {
        status = 'UNPAID';
      }
    }

    updateBillStmt.run(st.paidCurrent, st.creditApplied, status, b.id);
  }

  // Step D: Compute closing debt (positive = debt to carry forward, negative = overpayment credit)
  const closingDebt = remainingOldDebt + totalBillsUnpaid - remainingCredit - newOverpayment;

  db.prepare(
    `UPDATE customer_period_debt
     SET opening_debt_paid = ?,
         overpayment_credit_used = ?,
         new_overpayment = ?,
         attached_bill_id = ?,
         closing_debt = ?,
         updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(
    openingDebtPaid,
    overpaymentCreditUsed,
    newOverpayment,
    attachedBillId,
    closingDebt,
    cpd.id
  );

  return db
    .prepare('SELECT * FROM customer_period_debt WHERE id = ?')
    .get(cpd.id) as unknown as CustomerPeriodDebtRow;
}

/**
 * Creates a new billing period and carries over closing_debt from the immediately preceding period
 * (or most recent prior period if exists).
 */
export function createBillingPeriod(
  db: DatabaseSync,
  code: string,
  userId: number
): { period: BillingPeriodRow; carriedOverCount: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(code);
  if (!match) {
    throw new Error('Mã kỳ thu không hợp lệ (định dạng chuẩn YYYY-MM, ví dụ 2026-12)');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error('Tháng phải nằm trong khoảng 01 đến 12');
  }

  return runInTransaction(db, () => {
    const existing = db.prepare('SELECT * FROM billing_periods WHERE code = ?').get(code);
    if (existing) {
      throw new Error(`Kỳ thu ${code} đã tồn tại`);
    }

    db.prepare(
      `INSERT INTO billing_periods (code, year, month, status) VALUES (?, ?, ?, 'OPEN')`
    ).run(code, year, month);

    // Carry over closing_debt from latest prior period (< code)
    const prevPeriod = db
      .prepare('SELECT code FROM billing_periods WHERE code < ? ORDER BY code DESC LIMIT 1')
      .get(code) as { code: string } | undefined;

    let carriedOverCount = 0;
    if (prevPeriod) {
      const prevDebts = db
        .prepare(
          `SELECT customer_code, closing_debt
           FROM customer_period_debt
           WHERE period_code = ? AND closing_debt != 0`
        )
        .all(prevPeriod.code) as { customer_code: string; closing_debt: number }[];

      const insertDebt = db.prepare(
        `INSERT INTO customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
         VALUES (?, ?, ?, ?)`
      );
      for (const row of prevDebts) {
        insertDebt.run(code, row.customer_code, row.closing_debt, row.closing_debt);
        carriedOverCount++;
      }
    }

    logAudit(db, userId, 'CREATE_PERIOD', 'billing_periods', code, {
      prevPeriod: prevPeriod?.code ?? null,
      carriedOverCount,
    });

    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(code) as unknown as BillingPeriodRow;
    return { period, carriedOverCount };
  });
}

/**
 * Closes an OPEN period and syncs its closing_debt into the next OPEN period if one already exists.
 */
export function closeBillingPeriod(
  db: DatabaseSync,
  code: string,
  userId: number
): BillingPeriodRow {
  return runInTransaction(db, () => {
    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(code) as unknown as BillingPeriodRow | undefined;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${code}`);
    if (period.status === 'CLOSED') throw new Error(`Kỳ thu ${code} đã được chốt trước đó`);

    // Recalculate all customers in this period to guarantee accuracy
    const customers = db
      .prepare('SELECT customer_code FROM customer_period_debt WHERE period_code = ?')
      .all(code) as { customer_code: string }[];
    for (const c of customers) {
      recalculateCustomerPeriod(db, code, c.customer_code);
    }

    db.prepare(
      `UPDATE billing_periods
       SET status = 'CLOSED', closed_at = datetime('now', 'localtime')
       WHERE code = ?`
    ).run(code);

    // If next period already exists and is OPEN, refresh its opening_debt from this period's closing_debt
    const nextPeriod = db
      .prepare(
        `SELECT code FROM billing_periods WHERE code > ? AND status = 'OPEN' ORDER BY code ASC LIMIT 1`
      )
      .get(code) as { code: string } | undefined;

    if (nextPeriod) {
      const closingRows = db
        .prepare('SELECT customer_code, closing_debt FROM customer_period_debt WHERE period_code = ?')
        .all(code) as { customer_code: string; closing_debt: number }[];

      for (const r of closingRows) {
        const exists = db
          .prepare('SELECT id FROM customer_period_debt WHERE period_code = ? AND customer_code = ?')
          .get(nextPeriod.code, r.customer_code);
        if (exists) {
          db.prepare(
            'UPDATE customer_period_debt SET opening_debt = ? WHERE period_code = ? AND customer_code = ?'
          ).run(r.closing_debt, nextPeriod.code, r.customer_code);
        } else if (r.closing_debt !== 0) {
          db.prepare(
            `INSERT INTO customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
             VALUES (?, ?, ?, ?)`
          ).run(nextPeriod.code, r.customer_code, r.closing_debt, r.closing_debt);
        }
        recalculateCustomerPeriod(db, nextPeriod.code, r.customer_code);
      }
    }

    logAudit(db, userId, 'CLOSE_PERIOD', 'billing_periods', code, {
      syncedNextPeriod: nextPeriod?.code ?? null,
    });

    return db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(code) as unknown as BillingPeriodRow;
  });
}

export function reopenBillingPeriod(
  db: DatabaseSync,
  code: string,
  userId: number
): BillingPeriodRow {
  return runInTransaction(db, () => {
    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(code) as unknown as BillingPeriodRow | undefined;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${code}`);
    db.prepare(`UPDATE billing_periods SET status = 'OPEN', closed_at = NULL WHERE code = ?`).run(
      code
    );
    logAudit(db, userId, 'REOPEN_PERIOD', 'billing_periods', code, {});
    return db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(code) as unknown as BillingPeriodRow;
  });
}

/**
 * Sets or updates opening debt (positive = debt, negative = overpayment credit) for a customer in an OPEN period.
 */
export function setOpeningDebt(
  db: DatabaseSync,
  periodCode: string,
  input: {
    customer_code: string;
    full_name?: string;
    address?: string;
    opening_debt: number;
  },
  userId: number
): CustomerPeriodDebtRow {
  const customerCode = input.customer_code.trim();
  if (!customerCode) throw new Error('Mã KH không được để trống');

  return runInTransaction(db, () => {
    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(periodCode) as unknown as BillingPeriodRow | undefined;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${periodCode}`);
    if (period.status === 'CLOSED') {
      throw new Error(`Kỳ thu ${periodCode} đã chốt, không thể thay đổi công nợ đầu kỳ`);
    }

    const existingCust = db
      .prepare('SELECT * FROM customers WHERE customer_code = ?')
      .get(customerCode);
    if (!existingCust) {
      const fullName = (input.full_name || customerCode).trim();
      const address = (input.address || '').trim();
      db.prepare(
        `INSERT INTO customers (customer_code, full_name, address, search_text)
         VALUES (?, ?, ?, ?)`
      ).run(customerCode, fullName, address, normalizeSearchText(customerCode, fullName, address));
    }

    const amount = Math.round(input.opening_debt);
    const existingCpd = db
      .prepare('SELECT id FROM customer_period_debt WHERE period_code = ? AND customer_code = ?')
      .get(periodCode, customerCode);
    if (existingCpd) {
      db.prepare(
        'UPDATE customer_period_debt SET opening_debt = ? WHERE period_code = ? AND customer_code = ?'
      ).run(amount, periodCode, customerCode);
    } else {
      db.prepare(
        `INSERT INTO customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
         VALUES (?, ?, ?, ?)`
      ).run(periodCode, customerCode, amount, amount);
    }

    const updated = recalculateCustomerPeriod(db, periodCode, customerCode);
    logAudit(db, userId, 'SET_OPENING_DEBT', 'customer_period_debt', `${periodCode}:${customerCode}`, {
      opening_debt: amount,
    });
    return updated;
  });
}

/**
 * Commits parsed 10-column Excel rows into a period for a specific bill_type (SINH_HOAT or KINH_DOANH).
 * Protects bills that already have active payments from being overwritten.
 */
export function importBillsForPeriod(
  db: DatabaseSync,
  periodCode: string,
  billType: BillType,
  rows: ExcelBillRowInput[],
  userId: number
): {
  inserted: number;
  updated: number;
  skippedPaid: number;
  skippedDetails: { customer_code: string; customer_name: string; reason: string }[];
} {
  return runInTransaction(db, () => {
    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(periodCode) as unknown as BillingPeriodRow | undefined;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${periodCode}`);
    if (period.status === 'CLOSED') {
      throw new Error(`Kỳ thu ${periodCode} đã chốt, không thể nhập thêm dữ liệu Excel`);
    }

    let inserted = 0;
    let updated = 0;
    let skippedPaid = 0;
    const skippedDetails: { customer_code: string; customer_name: string; reason: string }[] = [];
    const affectedCustomers = new Set<string>();

    const upsertCustomer = db.prepare(
      `INSERT INTO customers (customer_code, full_name, address, search_text, updated_at)
       VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
       ON CONFLICT(customer_code) DO UPDATE SET
         full_name = excluded.full_name,
         address = excluded.address,
         search_text = excluded.search_text,
         updated_at = datetime('now', 'localtime')`
    );

    const findBill = db.prepare(
      'SELECT id FROM bills WHERE period_code = ? AND customer_code = ? AND bill_type = ?'
    );
    const countPayments = db.prepare(
      'SELECT COUNT(*) as cnt FROM payments WHERE bill_id = ? AND is_voided = 0'
    );
    const insertBill = db.prepare(
      `INSERT INTO bills (
        period_code, customer_code, bill_type, stt,
        old_index, new_index, consumption, base_amount, tax_amount, amount_due
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateBill = db.prepare(
      `UPDATE bills
       SET stt = ?, old_index = ?, new_index = ?, consumption = ?,
           base_amount = ?, tax_amount = ?, amount_due = ?,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    );

    for (const r of rows) {
      const code = r.customer_code.trim();
      const name = r.customer_name.trim();
      const addr = r.address.trim();

      upsertCustomer.run(code, name, addr, normalizeSearchText(code, name, addr));

      const existing = findBill.get(periodCode, code, billType) as { id: number } | undefined;
      if (existing) {
        const payCnt = countPayments.get(existing.id) as { cnt: number };
        if (payCnt.cnt > 0) {
          skippedPaid++;
          skippedDetails.push({
            customer_code: code,
            customer_name: name,
            reason: 'Hóa đơn đã phát sinh giao dịch thu tiền, khóa không ghi đè',
          });
          continue;
        }
        updateBill.run(
          Math.round(r.stt),
          r.old_index,
          r.new_index,
          r.consumption,
          Math.round(r.base_amount),
          Math.round(r.tax_amount),
          Math.round(r.amount_due),
          existing.id
        );
        updated++;
      } else {
        insertBill.run(
          periodCode,
          code,
          billType,
          Math.round(r.stt),
          r.old_index,
          r.new_index,
          r.consumption,
          Math.round(r.base_amount),
          Math.round(r.tax_amount),
          Math.round(r.amount_due)
        );
        inserted++;
      }
      affectedCustomers.add(code);
    }

    for (const custCode of affectedCustomers) {
      recalculateCustomerPeriod(db, periodCode, custCode);
    }

    logAudit(db, userId, 'IMPORT_EXCEL', 'bills', `${periodCode}:${billType}`, {
      totalRows: rows.length,
      inserted,
      updated,
      skippedPaid,
    });

    return { inserted, updated, skippedPaid, skippedDetails };
  });
}

/**
 * Records a payment for a bill (or a debt-only customer when billId is null).
 */
export function recordPayment(
  db: DatabaseSync,
  params: {
    periodCode: string;
    customerCode: string;
    billId: number | null;
    amountReceived: number;
    method: PaymentMethod;
    note?: string;
    collectedBy: number;
  }
): {
  payment: PaymentRow;
  billItem: BillListItem;
  confirmationMessage: string;
} {
  const amount = Math.round(params.amountReceived);
  if (amount <= 0) {
    throw new Error('Số tiền thực nhận phải lớn hơn 0');
  }

  return runInTransaction(db, () => {
    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(params.periodCode) as unknown as BillingPeriodRow | undefined;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${params.periodCode}`);
    if (period.status === 'CLOSED') {
      throw new Error(`Kỳ thu ${params.periodCode} đã chốt sổ, không thể thu thêm tiền`);
    }

    if (params.billId !== null) {
      const bill = db
        .prepare('SELECT * FROM bills WHERE id = ? AND period_code = ? AND customer_code = ?')
        .get(params.billId, params.periodCode, params.customerCode) as unknown as BillRow | undefined;
      if (!bill) throw new Error('Không tìm thấy hóa đơn tương ứng');
    }

    // Check prior debt state before this payment
    const beforeCpd = db
      .prepare('SELECT * FROM customer_period_debt WHERE period_code = ? AND customer_code = ?')
      .get(params.periodCode, params.customerCode) as unknown as CustomerPeriodDebtRow | undefined;
    const hadOpeningDebt = (beforeCpd?.opening_debt ?? 0) > 0;

    const res = db
      .prepare(
        `INSERT INTO payments (
          period_code, customer_code, bill_id, total_received, method, note, collected_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.periodCode,
        params.customerCode,
        params.billId,
        amount,
        params.method,
        (params.note || '').trim(),
        params.collectedBy
      );

    const paymentId = Number(res.lastInsertRowid);
    recalculateCustomerPeriod(db, params.periodCode, params.customerCode);

    const payment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as unknown as PaymentRow;

    const itemKey = params.billId !== null ? `bill:${params.billId}` : `debt:${params.customerCode}`;
    const billItem = getBillItemByKey(db, params.periodCode, itemKey);
    if (!billItem) throw new Error('Lỗi tải lại thông tin hóa đơn sau khi thu tiền');

    let confirmationMessage = 'Đã ghi nhận thu tiền thành công.';
    if (billItem.status === 'PAID') {
      if (hadOpeningDebt && billItem.old_debt_paid_off) {
        confirmationMessage =
          'Khách hàng đã thanh toán thành công tiền tháng này và nợ tháng trước';
      } else {
        confirmationMessage = 'Khách hàng đã thanh toán đủ hóa đơn kỳ này';
      }
    } else if (billItem.status === 'PARTIAL') {
      if (payment.applied_to_old_debt > 0 && billItem.old_debt_paid_off) {
        confirmationMessage =
          'Đã thu một phần: đã trừ hết nợ tháng trước, phần còn thiếu chuyển dư nợ kỳ sau.';
      } else {
        confirmationMessage =
          'Đã thu một phần: ưu tiên trừ vào nợ tháng trước, số còn thiếu chuyển dư nợ kỳ sau.';
      }
    }

    logAudit(db, params.collectedBy, 'RECORD_PAYMENT', 'payments', paymentId, {
      period_code: params.periodCode,
      customer_code: params.customerCode,
      bill_id: params.billId,
      total_received: amount,
      applied_to_old_debt: payment.applied_to_old_debt,
      applied_to_current: payment.applied_to_current,
      overpayment_credit: payment.overpayment_credit,
      method: params.method,
    });

    return { payment, billItem, confirmationMessage };
  });
}

/**
 * Voids an existing payment with mandatory reason & audit log.
 * Admin: can void anytime while period is OPEN.
 * Collector: can void only their own payment within 15 minutes while period is OPEN.
 */
export function voidPayment(
  db: DatabaseSync,
  params: {
    paymentId: number;
    reason: string;
    actorId: number;
    actorRole: 'ADMIN' | 'COLLECTOR';
  }
): { payment: PaymentRow; billItem: BillListItem | null } {
  const reason = params.reason.trim();
  if (!reason) {
    throw new Error('Vui lòng nhập lý do hủy phiếu thu');
  }

  return runInTransaction(db, () => {
    const payment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(params.paymentId) as unknown as PaymentRow | undefined;
    if (!payment) throw new Error('Không tìm thấy phiếu thu');
    if (payment.is_voided) throw new Error('Phiếu thu này đã được hủy trước đó');

    const period = db
      .prepare('SELECT * FROM billing_periods WHERE code = ?')
      .get(payment.period_code) as unknown as BillingPeriodRow;
    if (period.status === 'CLOSED') {
      throw new Error(`Kỳ thu ${payment.period_code} đã chốt, không thể hủy phiếu thu`);
    }

    if (params.actorRole === 'COLLECTOR') {
      if (payment.collected_by !== params.actorId) {
        throw new Error('Bạn chỉ được hoàn tác phiếu thu do chính mình thực hiện');
      }
      const ageRow = db
        .prepare(
          `SELECT (julianday(datetime('now', 'localtime')) - julianday(?)) * 24 * 60 as mins`
        )
        .get(payment.collected_at) as { mins: number };
      if (ageRow.mins > 15) {
        throw new Error('Đã quá 15 phút kể từ lúc thu tiền. Vui lòng liên hệ Kế toán để hủy phiếu.');
      }
    }

    db.prepare(
      `UPDATE payments
       SET is_voided = 1, void_reason = ?, voided_by = ?, voided_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(reason, params.actorId, payment.id);

    recalculateCustomerPeriod(db, payment.period_code, payment.customer_code);

    const updatedPayment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(payment.id) as unknown as PaymentRow;

    const itemKey =
      payment.bill_id !== null ? `bill:${payment.bill_id}` : `debt:${payment.customer_code}`;
    const billItem = getBillItemByKey(db, payment.period_code, itemKey);

    logAudit(db, params.actorId, 'VOID_PAYMENT', 'payments', payment.id, {
      period_code: payment.period_code,
      customer_code: payment.customer_code,
      total_received: payment.total_received,
      reason,
    });

    return { payment: updatedPayment, billItem };
  });
}

/**
 * Builds the unified list of bills + debt-only items for a period, with all computed debt rules.
 */
export function listPeriodBillItems(
  db: DatabaseSync,
  periodCode: string,
  filters?: {
    search?: string;
    billType?: string; // ALL | SINH_HOAT | KINH_DOANH | NO_CU
    status?: string; // ALL | UNPAID | PARTIAL | PAID | HAS_NOTE
  }
): BillListItem[] {
  const period = db
    .prepare('SELECT * FROM billing_periods WHERE code = ?')
    .get(periodCode) as unknown as BillingPeriodRow | undefined;
  if (!period) return [];

  const billRows = db
    .prepare(
      `SELECT
         b.*,
         c.full_name as customer_name,
         c.address as customer_address,
         c.search_text as customer_search_text,
         nu.full_name as note_by_name,
         cpd.opening_debt,
         cpd.opening_debt_paid,
         cpd.overpayment_credit_used,
         cpd.new_overpayment,
         cpd.attached_bill_id,
         cpd.closing_debt
       FROM bills b
       JOIN customers c ON c.customer_code = b.customer_code
       LEFT JOIN users nu ON nu.id = b.note_by
       LEFT JOIN customer_period_debt cpd
         ON cpd.period_code = b.period_code AND cpd.customer_code = b.customer_code
       WHERE b.period_code = ?
       ORDER BY b.bill_type ASC, b.stt ASC, b.id ASC`
    )
    .all(periodCode) as any[];

  // Map attached bill types per customer so non-attached bills know which bill holds the old debt
  const billTypeById = new Map<number, BillType>();
  for (const r of billRows) {
    billTypeById.set(r.id, r.bill_type);
  }

  // Gather active payments summary per (bill_id or customer_code for debt-only)
  const paymentRows = db
    .prepare(
      `SELECT p.*, u.full_name as collector_name
       FROM payments p
       JOIN users u ON u.id = p.collected_by
       WHERE p.period_code = ? AND p.is_voided = 0
       ORDER BY p.id ASC`
    )
    .all(periodCode) as any[];

  const payAggByKey = new Map<
    string,
    { totalPaid: number; lastMethod: PaymentMethod; lastCollector: string; lastAt: string }
  >();
  for (const p of paymentRows) {
    const key = p.bill_id !== null ? `bill:${p.bill_id}` : `debt:${p.customer_code}`;
    const cur = payAggByKey.get(key);
    if (!cur) {
      payAggByKey.set(key, {
        totalPaid: p.total_received,
        lastMethod: p.method,
        lastCollector: p.collector_name,
        lastAt: p.collected_at,
      });
    } else {
      cur.totalPaid += p.total_received;
      cur.lastMethod = p.method;
      cur.lastCollector = p.collector_name;
      cur.lastAt = p.collected_at;
    }
  }

  const items: BillListItem[] = [];
  const customersWithBills = new Set<string>();

  for (const r of billRows) {
    customersWithBills.add(r.customer_code);
    const openingDebt = r.opening_debt ?? 0;
    const openingDebtPaid = r.opening_debt_paid ?? 0;
    const attachedBillId = r.attached_bill_id ?? null;
    const isAttached = attachedBillId === r.id;

    const openingDebtShown = isAttached && openingDebt > 0 ? openingDebt : 0;
    const remainingOldDebt = isAttached ? Math.max(0, openingDebt - openingDebtPaid) : 0;
    const oldDebtPaidOff = isAttached && openingDebt > 0 && remainingOldDebt === 0;
    const oldDebtAttachedElsewhere = !isAttached && openingDebt > 0 && attachedBillId !== null;
    const attachedOtherBillType =
      oldDebtAttachedElsewhere && attachedBillId !== null
        ? (billTypeById.get(attachedBillId) ?? null)
        : null;

    const billUnpaid = Math.max(0, r.amount_due - r.credit_applied - r.paid_current);
    const totalDueInitial = Math.max(0, r.amount_due + openingDebtShown - r.credit_applied);
    const totalRemaining = remainingOldDebt + billUnpaid;

    const key = `bill:${r.id}`;
    const payAgg = payAggByKey.get(key);

    items.push({
      item_key: key,
      kind: 'BILL',
      bill_id: r.id,
      period_code: periodCode,
      period_status: period.status,
      customer_code: r.customer_code,
      customer_name: r.customer_name,
      address: r.customer_address,
      bill_type: r.bill_type,
      stt: r.stt,
      old_index: r.old_index,
      new_index: r.new_index,
      consumption: r.consumption,
      base_amount: r.base_amount,
      tax_amount: r.tax_amount,
      amount_due: r.amount_due,
      opening_debt_shown: openingDebtShown,
      opening_credit_shown: r.credit_applied,
      opening_debt_total: openingDebt,
      remaining_old_debt: remainingOldDebt,
      old_debt_paid_off: oldDebtPaidOff,
      old_debt_attached_elsewhere: oldDebtAttachedElsewhere,
      attached_other_bill_type: attachedOtherBillType,
      paid_current: r.paid_current,
      credit_applied: r.credit_applied,
      total_paid_on_item: payAgg?.totalPaid ?? 0,
      total_due_initial: totalDueInitial,
      total_remaining: totalRemaining,
      closing_debt_customer: r.closing_debt ?? 0,
      status: r.status,
      discrepancy_note: r.discrepancy_note || '',
      note_by_name: r.note_by_name ?? null,
      note_at: r.note_at ?? null,
      note_resolved: Boolean(r.note_resolved),
      last_payment_method: payAgg?.lastMethod ?? null,
      last_collector_name: payAgg?.lastCollector ?? null,
      last_collected_at: payAgg?.lastAt ?? null,
    });
  }

  // Also include customers who have opening_debt > 0 (old debt) but NO bills in this period ("Chỉ nợ cũ")
  const debtOnlyRows = db
    .prepare(
      `SELECT
         cpd.*,
         c.full_name as customer_name,
         c.address as customer_address
       FROM customer_period_debt cpd
       JOIN customers c ON c.customer_code = cpd.customer_code
       WHERE cpd.period_code = ? AND cpd.opening_debt > 0 AND cpd.attached_bill_id IS NULL
       ORDER BY c.customer_code ASC`
    )
    .all(periodCode) as any[];

  for (const d of debtOnlyRows) {
    if (customersWithBills.has(d.customer_code)) continue;
    const remainingOldDebt = Math.max(0, d.opening_debt - d.opening_debt_paid);
    const status: BillStatus =
      remainingOldDebt === 0 ? 'PAID' : d.opening_debt_paid > 0 ? 'PARTIAL' : 'UNPAID';
    const key = `debt:${d.customer_code}`;
    const payAgg = payAggByKey.get(key);

    items.push({
      item_key: key,
      kind: 'DEBT_ONLY',
      bill_id: null,
      period_code: periodCode,
      period_status: period.status,
      customer_code: d.customer_code,
      customer_name: d.customer_name,
      address: d.customer_address,
      bill_type: 'NO_CU',
      stt: 0,
      old_index: 0,
      new_index: 0,
      consumption: 0,
      base_amount: 0,
      tax_amount: 0,
      amount_due: 0,
      opening_debt_shown: d.opening_debt,
      opening_credit_shown: 0,
      opening_debt_total: d.opening_debt,
      remaining_old_debt: remainingOldDebt,
      old_debt_paid_off: remainingOldDebt === 0,
      old_debt_attached_elsewhere: false,
      attached_other_bill_type: null,
      paid_current: 0,
      credit_applied: 0,
      total_paid_on_item: payAgg?.totalPaid ?? 0,
      total_due_initial: d.opening_debt,
      total_remaining: remainingOldDebt,
      closing_debt_customer: d.closing_debt,
      status,
      discrepancy_note: '',
      note_by_name: null,
      note_at: null,
      note_resolved: false,
      last_payment_method: payAgg?.lastMethod ?? null,
      last_collector_name: payAgg?.lastCollector ?? null,
      last_collected_at: payAgg?.lastAt ?? null,
    });
  }

  // Apply search & filters
  let filtered = items;
  if (filters?.billType && filters.billType !== 'ALL') {
    filtered = filtered.filter((i) => i.bill_type === filters.billType);
  }
  if (filters?.status && filters.status !== 'ALL') {
    if (filters.status === 'HAS_NOTE') {
      filtered = filtered.filter((i) => i.discrepancy_note.trim().length > 0);
    } else {
      filtered = filtered.filter((i) => i.status === filters.status);
    }
  }
  if (filters?.search && filters.search.trim()) {
    const q = normalizeSearchText(filters.search);
    filtered = filtered.filter((i) =>
      normalizeSearchText(i.customer_code, i.customer_name, i.address).includes(q)
    );
  }

  return filtered;
}

export function getBillItemByKey(
  db: DatabaseSync,
  periodCode: string,
  itemKey: string
): BillListItem | null {
  const all = listPeriodBillItems(db, periodCode);
  return all.find((i) => i.item_key === itemKey) ?? null;
}

export function getPaymentsForItem(
  db: DatabaseSync,
  periodCode: string,
  customerCode: string,
  billId: number | null
): PaymentWithCollector[] {
  if (billId !== null) {
    return db
      .prepare(
        `SELECT p.*, u.full_name as collector_name, vu.full_name as voided_by_name
         FROM payments p
         JOIN users u ON u.id = p.collected_by
         LEFT JOIN users vu ON vu.id = p.voided_by
         WHERE p.period_code = ? AND p.bill_id = ?
         ORDER BY p.id DESC`
      )
      .all(periodCode, billId) as unknown as PaymentWithCollector[];
  }
  return db
    .prepare(
      `SELECT p.*, u.full_name as collector_name, vu.full_name as voided_by_name
       FROM payments p
       JOIN users u ON u.id = p.collected_by
       LEFT JOIN users vu ON vu.id = p.voided_by
       WHERE p.period_code = ? AND p.customer_code = ? AND p.bill_id IS NULL
       ORDER BY p.id DESC`
    )
    .all(periodCode, customerCode) as unknown as PaymentWithCollector[];
}

export function getPeriodSummary(db: DatabaseSync, periodCode: string) {
  const items = listPeriodBillItems(db, periodCode);

  let totalDue = 0;
  let totalRemaining = 0;
  let unpaidCount = 0;
  let partialCount = 0;
  let paidCount = 0;
  let noteCount = 0;
  let totalOldDebt = 0;

  for (const i of items) {
    totalDue += i.total_due_initial;
    totalRemaining += i.total_remaining;
    totalOldDebt += i.opening_debt_shown;
    if (i.status === 'UNPAID') unpaidCount++;
    else if (i.status === 'PARTIAL') partialCount++;
    else paidCount++;
    if (i.discrepancy_note.trim().length > 0) noteCount++;
  }

  const payTotals = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN method = 'CASH' THEN total_received ELSE 0 END), 0) as cash_collected,
         COALESCE(SUM(CASE WHEN method = 'TRANSFER' THEN total_received ELSE 0 END), 0) as transfer_collected,
         COALESCE(SUM(total_received), 0) as total_collected
       FROM payments
       WHERE period_code = ? AND is_voided = 0`
    )
    .get(periodCode) as {
    cash_collected: number;
    transfer_collected: number;
    total_collected: number;
  };

  return {
    period_code: periodCode,
    total_items: items.length,
    total_due: totalDue,
    total_old_debt: totalOldDebt,
    total_collected: payTotals.total_collected,
    cash_collected: payTotals.cash_collected,
    transfer_collected: payTotals.transfer_collected,
    total_remaining: totalRemaining,
    unpaid_count: unpaidCount,
    partial_count: partialCount,
    paid_count: paidCount,
    not_fully_paid_count: unpaidCount + partialCount,
    note_count: noteCount,
  };
}
