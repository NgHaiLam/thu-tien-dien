import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../db.js';
import {
  closeBillingPeriod,
  createBillingPeriod,
  getBillItemByKey,
  importBillsForPeriod,
  listPeriodBillItems,
  recordPayment,
  setOpeningDebt,
  voidPayment,
} from '../services/debtEngine.js';
import {
  exportReportExcel,
  generateSampleExcelBuffer,
  parseAccountingExcel,
} from '../services/excelService.js';

function setupTestDb() {
  const db = createDatabase(':memory:');
  // Seeded users: id=1 (ketoan/ADMIN), id=2 (nhanvien1/COLLECTOR)
  return db;
}

test('Rule 1: Customer with both SINH_HOAT and KINH_DOANH shows old debt ONLY on SINH_HOAT (even if KD imported first)', () => {
  const db = setupTestDb();
  createBillingPeriod(db, '2026-11', 1);
  setOpeningDebt(
    db,
    '2026-11',
    { customer_code: '00101', full_name: 'Nguyễn Văn An', opening_debt: 150000 },
    1
  );

  // Import KINH_DOANH first
  importBillsForPeriod(
    db,
    '2026-11',
    'KINH_DOANH',
    [
      {
        stt: 1,
        customer_code: '00101',
        customer_name: 'Nguyễn Văn An',
        address: '12 Lê Lợi',
        old_index: 100,
        new_index: 200,
        consumption: 100,
        base_amount: 400000,
        tax_amount: 32000,
        amount_due: 432000,
      },
    ],
    1
  );

  let items = listPeriodBillItems(db, '2026-11');
  assert.equal(items.length, 1);
  assert.equal(items[0].opening_debt_shown, 150000);

  // Now import SINH_HOAT -> debt should automatically shift to SINH_HOAT so total isn't doubled!
  importBillsForPeriod(
    db,
    '2026-11',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00101',
        customer_name: 'Nguyễn Văn An',
        address: '12 Lê Lợi',
        old_index: 50,
        new_index: 150,
        consumption: 100,
        base_amount: 200000,
        tax_amount: 16000,
        amount_due: 216000,
      },
    ],
    1
  );

  items = listPeriodBillItems(db, '2026-11');
  assert.equal(items.length, 2);
  const sh = items.find((i) => i.bill_type === 'SINH_HOAT')!;
  const kd = items.find((i) => i.bill_type === 'KINH_DOANH')!;

  assert.equal(sh.opening_debt_shown, 150000);
  assert.equal(sh.total_remaining, 150000 + 216000);
  assert.equal(kd.opening_debt_shown, 0);
  assert.equal(kd.old_debt_attached_elsewhere, true);
  assert.equal(kd.attached_other_bill_type, 'SINH_HOAT');
  assert.equal(kd.total_remaining, 432000);
});

test('Rule 2 - Case 1: Full payment clears old debt + current bill with exact confirmation message', () => {
  const db = setupTestDb();
  createBillingPeriod(db, '2026-11', 1);
  setOpeningDebt(
    db,
    '2026-11',
    { customer_code: '00102', full_name: 'Trần Thị Bình', opening_debt: 100000 },
    1
  );
  importBillsForPeriod(
    db,
    '2026-11',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00102',
        customer_name: 'Trần Thị Bình',
        address: '25 Lê Lợi',
        old_index: 100,
        new_index: 200,
        consumption: 100,
        base_amount: 250000,
        tax_amount: 20000,
        amount_due: 270000,
      },
    ],
    1
  );

  const item = listPeriodBillItems(db, '2026-11')[0];
  const res = recordPayment(db, {
    periodCode: '2026-11',
    customerCode: '00102',
    billId: item.bill_id,
    amountReceived: 370000,
    method: 'TRANSFER',
    collectedBy: 2,
  });

  assert.equal(res.payment.applied_to_old_debt, 100000);
  assert.equal(res.payment.applied_to_current, 270000);
  assert.equal(res.billItem.status, 'PAID');
  assert.equal(res.billItem.old_debt_paid_off, true);
  assert.equal(res.billItem.total_remaining, 0);
  assert.equal(
    res.confirmationMessage,
    'Khách hàng đã thanh toán thành công tiền tháng này và nợ tháng trước'
  );
});

test('Rule 2 - Case 2: Partial payment deducts old debt FIRST and carries remaining debt to next period', () => {
  const db = setupTestDb();
  createBillingPeriod(db, '2026-11', 1);
  setOpeningDebt(
    db,
    '2026-11',
    { customer_code: '00103', full_name: 'Lê Văn C', opening_debt: 120000 },
    1
  );
  importBillsForPeriod(
    db,
    '2026-11',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00103',
        customer_name: 'Lê Văn C',
        address: '10 Trần Hưng Đạo',
        old_index: 100,
        new_index: 200,
        consumption: 100,
        base_amount: 280000,
        tax_amount: 20000,
        amount_due: 300000,
      },
    ],
    1
  );

  const item = listPeriodBillItems(db, '2026-11')[0];
  // Total = 120,000 + 300,000 = 420,000. Customer pays 200,000 -> 120k clears old debt, 80k goes to current bill -> 220k remains!
  const pay1 = recordPayment(db, {
    periodCode: '2026-11',
    customerCode: '00103',
    billId: item.bill_id,
    amountReceived: 200000,
    method: 'CASH',
    collectedBy: 2,
  });

  assert.equal(pay1.payment.applied_to_old_debt, 120000);
  assert.equal(pay1.payment.applied_to_current, 80000);
  assert.equal(pay1.billItem.status, 'PARTIAL');
  assert.equal(pay1.billItem.old_debt_paid_off, true);
  assert.equal(pay1.billItem.total_remaining, 220000);
  assert.equal(pay1.billItem.closing_debt_customer, 220000);

  // Close 2026-11 and create 2026-12 -> opening_debt must automatically be 220,000!
  closeBillingPeriod(db, '2026-11', 1);
  const next = createBillingPeriod(db, '2026-12', 1);
  assert.equal(next.carriedOverCount, 1);

  importBillsForPeriod(
    db,
    '2026-12',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00103',
        customer_name: 'Lê Văn C',
        address: '10 Trần Hưng Đạo',
        old_index: 200,
        new_index: 300,
        consumption: 100,
        base_amount: 280000,
        tax_amount: 20000,
        amount_due: 300000,
      },
    ],
    1
  );

  const decItem = listPeriodBillItems(db, '2026-12')[0];
  assert.equal(decItem.opening_debt_shown, 220000);
  assert.equal(decItem.total_remaining, 520000);
});

test('Rule 2 - Case 3: Overpayment credit carries forward and automatically deducts next month', () => {
  const db = setupTestDb();
  createBillingPeriod(db, '2026-11', 1);
  importBillsForPeriod(
    db,
    '2026-11',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00104',
        customer_name: 'Phạm Thị D',
        address: '44 Nguyễn Trãi',
        old_index: 100,
        new_index: 200,
        consumption: 100,
        base_amount: 400000,
        tax_amount: 32000,
        amount_due: 432000,
      },
    ],
    1
  );

  const item = listPeriodBillItems(db, '2026-11')[0];
  // Customer pays 500,000 for a 432,000 bill -> 68,000 overpayment credit!
  const pay = recordPayment(db, {
    periodCode: '2026-11',
    customerCode: '00104',
    billId: item.bill_id,
    amountReceived: 500000,
    method: 'CASH',
    collectedBy: 2,
  });

  assert.equal(pay.payment.overpayment_credit, 68000);
  assert.equal(pay.billItem.status, 'PAID');
  assert.equal(pay.billItem.closing_debt_customer, -68000);

  // Move to 2026-12 -> 68,000 credit automatically deducts from new 300,000 bill -> only 232,000 to collect!
  closeBillingPeriod(db, '2026-11', 1);
  createBillingPeriod(db, '2026-12', 1);
  importBillsForPeriod(
    db,
    '2026-12',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00104',
        customer_name: 'Phạm Thị D',
        address: '44 Nguyễn Trãi',
        old_index: 200,
        new_index: 300,
        consumption: 100,
        base_amount: 280000,
        tax_amount: 20000,
        amount_due: 300000,
      },
    ],
    1
  );

  const decItem = listPeriodBillItems(db, '2026-12')[0];
  assert.equal(decItem.opening_credit_shown, 68000);
  assert.equal(decItem.total_remaining, 232000);
});

test('Debt-only customer, Void payment rollback, and Re-import protection for paid bills', () => {
  const db = setupTestDb();
  createBillingPeriod(db, '2026-11', 1);
  setOpeningDebt(
    db,
    '2026-11',
    { customer_code: '00199', full_name: 'Đỗ Văn Nghỉ', opening_debt: 180000 },
    1
  );

  // Appears as NO_CU even without any bill in 2026-11
  const debtOnly = listPeriodBillItems(db, '2026-11', { billType: 'NO_CU' });
  assert.equal(debtOnly.length, 1);
  assert.equal(debtOnly[0].total_remaining, 180000);

  // Pay debt-only customer then void payment -> balance returns to 180,000
  const payRes = recordPayment(db, {
    periodCode: '2026-11',
    customerCode: '00199',
    billId: null,
    amountReceived: 180000,
    method: 'CASH',
    collectedBy: 2,
  });
  assert.equal(payRes.billItem.status, 'PAID');

  const voidRes = voidPayment(db, {
    paymentId: payRes.payment.id,
    reason: 'Thu nhầm hộ kế bên',
    actorId: 2,
    actorRole: 'COLLECTOR',
  });
  assert.equal(voidRes.billItem?.status, 'UNPAID');
  assert.equal(voidRes.billItem?.total_remaining, 180000);

  // Import a bill, pay it, then re-import revised Excel -> paid bill must be skipped/protected!
  importBillsForPeriod(
    db,
    '2026-11',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00500',
        customer_name: 'Khách Đã Thu',
        address: 'A',
        old_index: 10,
        new_index: 20,
        consumption: 10,
        base_amount: 50000,
        tax_amount: 4000,
        amount_due: 54000,
      },
    ],
    1
  );
  const billItem = getBillItemByKey(db, '2026-11', `bill:${listPeriodBillItems(db, '2026-11').find((i) => i.customer_code === '00500')!.bill_id}`)!;
  recordPayment(db, {
    periodCode: '2026-11',
    customerCode: '00500',
    billId: billItem.bill_id,
    amountReceived: 54000,
    method: 'CASH',
    collectedBy: 2,
  });

  const reimport = importBillsForPeriod(
    db,
    '2026-11',
    'SINH_HOAT',
    [
      {
        stt: 1,
        customer_code: '00500',
        customer_name: 'Khách Đã Thu',
        address: 'A',
        old_index: 10,
        new_index: 99,
        consumption: 89,
        base_amount: 999000,
        tax_amount: 0,
        amount_due: 999000,
      },
    ],
    1
  );
  assert.equal(reimport.skippedPaid, 1);
  const unchanged = getBillItemByKey(db, '2026-11', billItem.item_key)!;
  assert.equal(unchanged.amount_due, 54000);
});

test('Excel 10-column sample generation, smart parsing, and Month/Quarter Excel export', async () => {
  const db = setupTestDb();
  createBillingPeriod(db, '2026-11', 1);

  const sampleSh = await generateSampleExcelBuffer('SINH_HOAT');
  const preview = parseAccountingExcel(sampleSh);

  assert.equal(preview.errors.length, 0);
  assert.equal(preview.validRows.length, 5);
  assert.equal(preview.validRows[0].customer_code, '00101'); // preserves leading zeros!
  assert.equal(preview.validRows[0].amount_due, 453600);

  importBillsForPeriod(db, '2026-11', 'SINH_HOAT', preview.validRows, 1);

  const monthExport = await exportReportExcel(db, { mode: 'MONTH', periodCode: '2026-11' });
  assert.ok(monthExport.buffer.length > 2000);
  assert.equal(monthExport.filename, 'BaoCao_ThuTienDien_2026-11.xlsx');

  const quarterExport = await exportReportExcel(db, { mode: 'QUARTER', year: 2026, quarter: 4 });
  assert.ok(quarterExport.buffer.length > 2000);
  assert.equal(quarterExport.filename, 'BaoCao_ThuTienDien_Q4_2026.xlsx');
});
