import {
  BillStatus,
  BillType,
  PaymentMethod,
  PeriodStatus,
  formatVnTimestamp,
  logAudit,
  normalizeSearchText,
  sql,
} from "./db.ts";

export interface ExcelBillRowInput {
  stt: number;
  customer_code: string;
  customer_name: string;
  address: string;
  old_index: number;
  new_index: number;
  consumption: number;
  base_amount: number;
  tax_amount: number;
  amount_due: number;
}

export interface BillListItem {
  item_key: string;
  kind: "BILL" | "DEBT_ONLY";
  bill_id: number | null;
  period_code: string;
  period_status: PeriodStatus;
  customer_code: string;
  customer_name: string;
  address: string;
  bill_type: BillType | "NO_CU";
  stt: number;
  old_index: number;
  new_index: number;
  consumption: number;
  base_amount: number;
  tax_amount: number;
  amount_due: number;
  opening_debt_shown: number;
  opening_credit_shown: number;
  opening_debt_total: number;
  remaining_old_debt: number;
  old_debt_paid_off: boolean;
  old_debt_attached_elsewhere: boolean;
  attached_other_bill_type: BillType | null;
  paid_current: number;
  credit_applied: number;
  total_paid_on_item: number;
  total_due_initial: number;
  total_remaining: number;
  closing_debt_customer: number;
  status: BillStatus;
  discrepancy_note: string;
  note_by_name: string | null;
  note_at: string | null;
  note_resolved: boolean;
  last_payment_method: PaymentMethod | null;
  last_collector_name: string | null;
  last_collected_at: string | null;
}

const num = (v: unknown) => Math.round(Number(v ?? 0));

export async function recalculateCustomerPeriod(
  tx: any,
  periodCode: string,
  customerCode: string
) {
  let [cpd] = await tx`
    select * from public.customer_period_debt
    where period_code = ${periodCode} and customer_code = ${customerCode}
  `;

  if (!cpd) {
    [cpd] = await tx`
      insert into public.customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
      values (${periodCode}, ${customerCode}, 0, 0)
      returning *
    `;
  }

  const bills = await tx`
    select * from public.bills
    where period_code = ${periodCode} and customer_code = ${customerCode}
    order by case when bill_type = 'SINH_HOAT' then 0 else 1 end, id asc
  `;

  const activePayments = await tx`
    select * from public.payments
    where period_code = ${periodCode} and customer_code = ${customerCode} and is_voided = false
    order by id asc
  `;

  let attachedBillId: number | null = null;
  if (bills.length > 0) {
    const billIds = new Set(bills.map((b: any) => Number(b.id)));
    const existingOldDebtPayment = activePayments.find(
      (p: any) => p.bill_id !== null && billIds.has(Number(p.bill_id)) && num(p.applied_to_old_debt) > 0
    );
    if (existingOldDebtPayment && existingOldDebtPayment.bill_id !== null) {
      attachedBillId = Number(existingOldDebtPayment.bill_id);
    } else {
      attachedBillId = Number(bills[0].id);
    }
  }

  const billState = new Map<number, { row: any; creditApplied: number; paidCurrent: number }>();
  for (const b of bills) {
    billState.set(Number(b.id), { row: b, creditApplied: 0, paidCurrent: 0 });
  }

  const openingDebt = num(cpd.opening_debt);
  let remainingOldDebt = Math.max(0, openingDebt);
  let remainingCredit = Math.max(0, -openingDebt);
  let openingDebtPaid = 0;
  let overpaymentCreditUsed = 0;
  let newOverpayment = 0;

  // Step A: Apply previous overpayment credit automatically
  if (remainingCredit > 0 && bills.length > 0) {
    const orderedIds: number[] = [];
    if (attachedBillId !== null) orderedIds.push(attachedBillId);
    for (const b of bills) {
      const bId = Number(b.id);
      if (!orderedIds.includes(bId)) orderedIds.push(bId);
    }
    for (const bId of orderedIds) {
      if (remainingCredit <= 0) break;
      const st = billState.get(bId)!;
      const need = Math.max(0, num(st.row.amount_due) - st.creditApplied);
      const apply = Math.min(remainingCredit, need);
      st.creditApplied += apply;
      remainingCredit -= apply;
      overpaymentCreditUsed += apply;
    }
  }

  // Step B: Replay active payments chronologically
  for (const p of activePayments) {
    let pRem = Math.max(0, num(p.total_received));
    let appliedOld = 0;
    let appliedCur = 0;
    let overpay = 0;

    const pBillId = p.bill_id !== null ? Number(p.bill_id) : null;
    const isDebtCarrier = pBillId === null || pBillId === attachedBillId;

    if (isDebtCarrier && remainingOldDebt > 0 && pRem > 0) {
      appliedOld = Math.min(pRem, remainingOldDebt);
      remainingOldDebt -= appliedOld;
      openingDebtPaid += appliedOld;
      pRem -= appliedOld;
    }

    if (pBillId !== null && billState.has(pBillId) && pRem > 0) {
      const st = billState.get(pBillId)!;
      const billNeed = Math.max(0, num(st.row.amount_due) - st.creditApplied - st.paidCurrent);
      appliedCur = Math.min(pRem, billNeed);
      st.paidCurrent += appliedCur;
      pRem -= appliedCur;
    }

    if (pRem > 0) {
      overpay = pRem;
      newOverpayment += overpay;
    }

    await tx`
      update public.payments
      set applied_to_old_debt = ${appliedOld},
          applied_to_current = ${appliedCur},
          overpayment_credit = ${overpay}
      where id = ${Number(p.id)}
    `;
  }

  // Step C: Update bills
  let totalBillsUnpaid = 0;
  for (const b of bills) {
    const bId = Number(b.id);
    const st = billState.get(bId)!;
    const billUnpaid = Math.max(0, num(st.row.amount_due) - st.creditApplied - st.paidCurrent);
    totalBillsUnpaid += billUnpaid;

    const isAttached = bId === attachedBillId;
    let status: BillStatus = "UNPAID";
    if (isAttached) {
      if (remainingOldDebt === 0 && billUnpaid === 0) status = "PAID";
      else if (st.paidCurrent > 0 || st.creditApplied > 0 || (openingDebt > 0 && openingDebtPaid > 0)) {
        status = "PARTIAL";
      }
    } else {
      if (billUnpaid === 0) status = "PAID";
      else if (st.paidCurrent > 0 || st.creditApplied > 0) status = "PARTIAL";
    }

    await tx`
      update public.bills
      set paid_current = ${st.paidCurrent},
          credit_applied = ${st.creditApplied},
          status = ${status},
          updated_at = now()
      where id = ${bId}
    `;
  }

  // Step D: Update closing debt
  const closingDebt = remainingOldDebt + totalBillsUnpaid - remainingCredit - newOverpayment;
  const [updatedCpd] = await tx`
    update public.customer_period_debt
    set opening_debt_paid = ${openingDebtPaid},
        overpayment_credit_used = ${overpaymentCreditUsed},
        new_overpayment = ${newOverpayment},
        attached_bill_id = ${attachedBillId},
        closing_debt = ${closingDebt},
        updated_at = now()
    where id = ${Number(cpd.id)}
    returning *
  `;
  return updatedCpd;
}

export async function createBillingPeriod(code: string, userId: number) {
  const match = /^(\d{4})-(\d{2})$/.exec(code);
  if (!match) {
    throw new Error("Mã kỳ thu không hợp lệ (định dạng chuẩn YYYY-MM, ví dụ 2026-12)");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error("Tháng phải nằm trong khoảng 01 đến 12");

  return await sql.begin(async (tx: any) => {
    const [existing] = await tx`select code from public.billing_periods where code = ${code}`;
    if (existing) throw new Error(`Kỳ thu ${code} đã tồn tại`);

    const [period] = await tx`
      insert into public.billing_periods (code, year, month, status)
      values (${code}, ${year}, ${month}, 'OPEN')
      returning *
    `;

    const [prev] = await tx`
      select code from public.billing_periods where code < ${code} order by code desc limit 1
    `;
    let carriedOverCount = 0;
    if (prev) {
      const prevDebts = await tx`
        select customer_code, closing_debt
        from public.customer_period_debt
        where period_code = ${prev.code} and closing_debt != 0
      `;
      for (const r of prevDebts) {
        const closing = num(r.closing_debt);
        await tx`
          insert into public.customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
          values (${code}, ${r.customer_code}, ${closing}, ${closing})
        `;
        carriedOverCount++;
      }
    }

    await logAudit(tx, userId, "CREATE_PERIOD", "billing_periods", code, {
      prevPeriod: prev?.code ?? null,
      carriedOverCount,
    });

    return { period, carriedOverCount };
  });
}

export async function closeBillingPeriod(code: string, userId: number) {
  return await sql.begin(async (tx: any) => {
    const [period] = await tx`select * from public.billing_periods where code = ${code}`;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${code}`);
    if (period.status === "CLOSED") throw new Error(`Kỳ thu ${code} đã được chốt trước đó`);

    const customers = await tx`
      select customer_code from public.customer_period_debt where period_code = ${code}
    `;
    for (const c of customers) {
      await recalculateCustomerPeriod(tx, code, c.customer_code);
    }

    const [closed] = await tx`
      update public.billing_periods
      set status = 'CLOSED', closed_at = now()
      where code = ${code}
      returning *
    `;

    const [nextPeriod] = await tx`
      select code from public.billing_periods
      where code > ${code} and status = 'OPEN'
      order by code asc limit 1
    `;
    if (nextPeriod) {
      const closingRows = await tx`
        select customer_code, closing_debt from public.customer_period_debt where period_code = ${code}
      `;
      for (const r of closingRows) {
        const closing = num(r.closing_debt);
        const [exists] = await tx`
          select id from public.customer_period_debt
          where period_code = ${nextPeriod.code} and customer_code = ${r.customer_code}
        `;
        if (exists) {
          await tx`
            update public.customer_period_debt set opening_debt = ${closing}
            where period_code = ${nextPeriod.code} and customer_code = ${r.customer_code}
          `;
        } else if (closing !== 0) {
          await tx`
            insert into public.customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
            values (${nextPeriod.code}, ${r.customer_code}, ${closing}, ${closing})
          `;
        }
        await recalculateCustomerPeriod(tx, nextPeriod.code, r.customer_code);
      }
    }

    await logAudit(tx, userId, "CLOSE_PERIOD", "billing_periods", code, {
      syncedNextPeriod: nextPeriod?.code ?? null,
    });
    return closed;
  });
}

export async function reopenBillingPeriod(code: string, userId: number) {
  return await sql.begin(async (tx: any) => {
    const [period] = await tx`select * from public.billing_periods where code = ${code}`;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${code}`);
    const [reopened] = await tx`
      update public.billing_periods set status = 'OPEN', closed_at = null where code = ${code} returning *
    `;
    await logAudit(tx, userId, "REOPEN_PERIOD", "billing_periods", code, {});
    return reopened;
  });
}

export async function setOpeningDebt(
  periodCode: string,
  input: { customer_code: string; full_name?: string; address?: string; opening_debt: number },
  userId: number
) {
  const customerCode = input.customer_code.trim();
  if (!customerCode) throw new Error("Mã KH không được để trống");

  return await sql.begin(async (tx: any) => {
    const [period] = await tx`select * from public.billing_periods where code = ${periodCode}`;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${periodCode}`);
    if (period.status === "CLOSED") {
      throw new Error(`Kỳ thu ${periodCode} đã chốt, không thể thay đổi công nợ đầu kỳ`);
    }

    const [existingCust] = await tx`
      select customer_code from public.customers where customer_code = ${customerCode}
    `;
    if (!existingCust) {
      const fullName = (input.full_name || customerCode).trim();
      const address = (input.address || "").trim();
      const searchText = normalizeSearchText(customerCode, fullName, address);
      await tx`
        insert into public.customers (customer_code, full_name, address, search_text)
        values (${customerCode}, ${fullName}, ${address}, ${searchText})
      `;
    }

    const amount = Math.round(input.opening_debt);
    await tx`
      insert into public.customer_period_debt (period_code, customer_code, opening_debt, closing_debt)
      values (${periodCode}, ${customerCode}, ${amount}, ${amount})
      on conflict (period_code, customer_code) do update set opening_debt = excluded.opening_debt
    `;

    const updated = await recalculateCustomerPeriod(tx, periodCode, customerCode);
    await logAudit(tx, userId, "SET_OPENING_DEBT", "customer_period_debt", `${periodCode}:${customerCode}`, {
      opening_debt: amount,
    });
    return updated;
  });
}

export async function importBillsForPeriod(
  periodCode: string,
  billType: BillType,
  rows: ExcelBillRowInput[],
  userId: number
) {
  return await sql.begin(async (tx: any) => {
    const [period] = await tx`select * from public.billing_periods where code = ${periodCode}`;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${periodCode}`);
    if (period.status === "CLOSED") {
      throw new Error(`Kỳ thu ${periodCode} đã chốt, không thể nhập thêm dữ liệu Excel`);
    }

    let inserted = 0;
    let updated = 0;
    let skippedPaid = 0;
    const skippedDetails: { customer_code: string; customer_name: string; reason: string }[] = [];
    const affectedCustomers = new Set<string>();

    for (const r of rows) {
      const code = r.customer_code.trim();
      const name = r.customer_name.trim();
      const addr = r.address.trim();
      const searchText = normalizeSearchText(code, name, addr);

      await tx`
        insert into public.customers (customer_code, full_name, address, search_text, updated_at)
        values (${code}, ${name}, ${addr}, ${searchText}, now())
        on conflict (customer_code) do update set
          full_name = excluded.full_name,
          address = excluded.address,
          search_text = excluded.search_text,
          updated_at = now()
      `;

      const [existing] = await tx`
        select id from public.bills
        where period_code = ${periodCode} and customer_code = ${code} and bill_type = ${billType}
      `;

      if (existing) {
        const [payCnt] = await tx`
          select count(*)::int as cnt from public.payments
          where bill_id = ${Number(existing.id)} and is_voided = false
        `;
        if (Number(payCnt.cnt) > 0) {
          skippedPaid++;
          skippedDetails.push({
            customer_code: code,
            customer_name: name,
            reason: "Hóa đơn đã phát sinh giao dịch thu tiền, khóa không ghi đè",
          });
          continue;
        }
        await tx`
          update public.bills
          set stt = ${Math.round(r.stt)},
              old_index = ${r.old_index},
              new_index = ${r.new_index},
              consumption = ${r.consumption},
              base_amount = ${Math.round(r.base_amount)},
              tax_amount = ${Math.round(r.tax_amount)},
              amount_due = ${Math.round(r.amount_due)},
              updated_at = now()
          where id = ${Number(existing.id)}
        `;
        updated++;
      } else {
        await tx`
          insert into public.bills (
            period_code, customer_code, bill_type, stt,
            old_index, new_index, consumption, base_amount, tax_amount, amount_due
          ) values (
            ${periodCode}, ${code}, ${billType}, ${Math.round(r.stt)},
            ${r.old_index}, ${r.new_index}, ${r.consumption},
            ${Math.round(r.base_amount)}, ${Math.round(r.tax_amount)}, ${Math.round(r.amount_due)}
          )
        `;
        inserted++;
      }
      affectedCustomers.add(code);
    }

    for (const custCode of affectedCustomers) {
      await recalculateCustomerPeriod(tx, periodCode, custCode);
    }

    await logAudit(tx, userId, "IMPORT_EXCEL", "bills", `${periodCode}:${billType}`, {
      totalRows: rows.length,
      inserted,
      updated,
      skippedPaid,
    });

    return { inserted, updated, skippedPaid, skippedDetails };
  });
}

export async function listPeriodBillItems(
  periodCode: string,
  filters?: { search?: string; billType?: string; status?: string },
  db: any = sql
): Promise<BillListItem[]> {
  const [period] = await db`select * from public.billing_periods where code = ${periodCode}`;
  if (!period) return [];

  const billRows = await db`
    select
      b.*,
      c.full_name as customer_name,
      c.address as customer_address,
      nu.full_name as note_by_name,
      cpd.opening_debt,
      cpd.opening_debt_paid,
      cpd.overpayment_credit_used,
      cpd.new_overpayment,
      cpd.attached_bill_id,
      cpd.closing_debt
    from public.bills b
    join public.customers c on c.customer_code = b.customer_code
    left join public.users nu on nu.id = b.note_by
    left join public.customer_period_debt cpd
      on cpd.period_code = b.period_code and cpd.customer_code = b.customer_code
    where b.period_code = ${periodCode}
    order by b.bill_type asc, b.stt asc, b.id asc
  `;

  const billTypeById = new Map<number, BillType>();
  for (const r of billRows) billTypeById.set(Number(r.id), r.bill_type);

  const paymentRows = await db`
    select p.*, u.full_name as collector_name
    from public.payments p
    join public.users u on u.id = p.collected_by
    where p.period_code = ${periodCode} and p.is_voided = false
    order by p.id asc
  `;

  const payAggByKey = new Map<
    string,
    { totalPaid: number; lastMethod: PaymentMethod; lastCollector: string; lastAt: string }
  >();
  for (const p of paymentRows) {
    const key = p.bill_id !== null ? `bill:${Number(p.bill_id)}` : `debt:${p.customer_code}`;
    const at = formatVnTimestamp(p.collected_at) || "";
    const cur = payAggByKey.get(key);
    if (!cur) {
      payAggByKey.set(key, {
        totalPaid: num(p.total_received),
        lastMethod: p.method,
        lastCollector: p.collector_name,
        lastAt: at,
      });
    } else {
      cur.totalPaid += num(p.total_received);
      cur.lastMethod = p.method;
      cur.lastCollector = p.collector_name;
      cur.lastAt = at;
    }
  }

  const items: BillListItem[] = [];
  const customersWithBills = new Set<string>();

  for (const r of billRows) {
    const bId = Number(r.id);
    customersWithBills.add(r.customer_code);
    const openingDebt = num(r.opening_debt);
    const openingDebtPaid = num(r.opening_debt_paid);
    const attachedBillId = r.attached_bill_id !== null && r.attached_bill_id !== undefined ? Number(r.attached_bill_id) : null;
    const isAttached = attachedBillId === bId;

    const openingDebtShown = isAttached && openingDebt > 0 ? openingDebt : 0;
    const remainingOldDebt = isAttached ? Math.max(0, openingDebt - openingDebtPaid) : 0;
    const oldDebtPaidOff = isAttached && openingDebt > 0 && remainingOldDebt === 0;
    const oldDebtAttachedElsewhere = !isAttached && openingDebt > 0 && attachedBillId !== null;
    const attachedOtherBillType =
      oldDebtAttachedElsewhere && attachedBillId !== null ? billTypeById.get(attachedBillId) ?? null : null;

    const amountDue = num(r.amount_due);
    const creditApplied = num(r.credit_applied);
    const paidCurrent = num(r.paid_current);
    const billUnpaid = Math.max(0, amountDue - creditApplied - paidCurrent);
    const totalDueInitial = Math.max(0, amountDue + openingDebtShown - creditApplied);
    const totalRemaining = remainingOldDebt + billUnpaid;

    const key = `bill:${bId}`;
    const payAgg = payAggByKey.get(key);

    items.push({
      item_key: key,
      kind: "BILL",
      bill_id: bId,
      period_code: periodCode,
      period_status: period.status,
      customer_code: r.customer_code,
      customer_name: r.customer_name,
      address: r.customer_address || "",
      bill_type: r.bill_type,
      stt: num(r.stt),
      old_index: Number(r.old_index ?? 0),
      new_index: Number(r.new_index ?? 0),
      consumption: Number(r.consumption ?? 0),
      base_amount: num(r.base_amount),
      tax_amount: num(r.tax_amount),
      amount_due: amountDue,
      opening_debt_shown: openingDebtShown,
      opening_credit_shown: creditApplied,
      opening_debt_total: openingDebt,
      remaining_old_debt: remainingOldDebt,
      old_debt_paid_off: oldDebtPaidOff,
      old_debt_attached_elsewhere: oldDebtAttachedElsewhere,
      attached_other_bill_type: attachedOtherBillType,
      paid_current: paidCurrent,
      credit_applied: creditApplied,
      total_paid_on_item: payAgg?.totalPaid ?? 0,
      total_due_initial: totalDueInitial,
      total_remaining: totalRemaining,
      closing_debt_customer: num(r.closing_debt),
      status: r.status,
      discrepancy_note: r.discrepancy_note || "",
      note_by_name: r.note_by_name ?? null,
      note_at: formatVnTimestamp(r.note_at),
      note_resolved: Boolean(r.note_resolved),
      last_payment_method: payAgg?.lastMethod ?? null,
      last_collector_name: payAgg?.lastCollector ?? null,
      last_collected_at: payAgg?.lastAt ?? null,
    });
  }

  const debtOnlyRows = await db`
    select cpd.*, c.full_name as customer_name, c.address as customer_address
    from public.customer_period_debt cpd
    join public.customers c on c.customer_code = cpd.customer_code
    where cpd.period_code = ${periodCode} and cpd.opening_debt > 0 and cpd.attached_bill_id is null
    order by c.customer_code asc
  `;

  for (const d of debtOnlyRows) {
    if (customersWithBills.has(d.customer_code)) continue;
    const openingDebt = num(d.opening_debt);
    const openingDebtPaid = num(d.opening_debt_paid);
    const remainingOldDebt = Math.max(0, openingDebt - openingDebtPaid);
    const status: BillStatus = remainingOldDebt === 0 ? "PAID" : openingDebtPaid > 0 ? "PARTIAL" : "UNPAID";
    const key = `debt:${d.customer_code}`;
    const payAgg = payAggByKey.get(key);

    items.push({
      item_key: key,
      kind: "DEBT_ONLY",
      bill_id: null,
      period_code: periodCode,
      period_status: period.status,
      customer_code: d.customer_code,
      customer_name: d.customer_name,
      address: d.customer_address || "",
      bill_type: "NO_CU",
      stt: 0,
      old_index: 0,
      new_index: 0,
      consumption: 0,
      base_amount: 0,
      tax_amount: 0,
      amount_due: 0,
      opening_debt_shown: openingDebt,
      opening_credit_shown: 0,
      opening_debt_total: openingDebt,
      remaining_old_debt: remainingOldDebt,
      old_debt_paid_off: remainingOldDebt === 0,
      old_debt_attached_elsewhere: false,
      attached_other_bill_type: null,
      paid_current: 0,
      credit_applied: 0,
      total_paid_on_item: payAgg?.totalPaid ?? 0,
      total_due_initial: openingDebt,
      total_remaining: remainingOldDebt,
      closing_debt_customer: num(d.closing_debt),
      status,
      discrepancy_note: "",
      note_by_name: null,
      note_at: null,
      note_resolved: false,
      last_payment_method: payAgg?.lastMethod ?? null,
      last_collector_name: payAgg?.lastCollector ?? null,
      last_collected_at: payAgg?.lastAt ?? null,
    });
  }

  let filtered = items;
  if (filters?.billType && filters.billType !== "ALL") {
    filtered = filtered.filter((i) => i.bill_type === filters.billType);
  }
  if (filters?.status && filters.status !== "ALL") {
    if (filters.status === "HAS_NOTE") {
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

export async function getBillItemByKey(periodCode: string, itemKey: string, db: any = sql) {
  const all = await listPeriodBillItems(periodCode, undefined, db);
  return all.find((i) => i.item_key === itemKey) ?? null;
}

export async function getPaymentsForItem(
  periodCode: string,
  customerCode: string,
  billId: number | null,
  db: any = sql
) {
  const rows =
    billId !== null
      ? await db`
          select p.*, u.full_name as collector_name, vu.full_name as voided_by_name
          from public.payments p
          join public.users u on u.id = p.collected_by
          left join public.users vu on vu.id = p.voided_by
          where p.period_code = ${periodCode} and p.bill_id = ${billId}
          order by p.id desc
        `
      : await db`
          select p.*, u.full_name as collector_name, vu.full_name as voided_by_name
          from public.payments p
          join public.users u on u.id = p.collected_by
          left join public.users vu on vu.id = p.voided_by
          where p.period_code = ${periodCode} and p.customer_code = ${customerCode} and p.bill_id is null
          order by p.id desc
        `;

  return rows.map((p: any) => ({
    ...p,
    id: Number(p.id),
    bill_id: p.bill_id !== null ? Number(p.bill_id) : null,
    total_received: num(p.total_received),
    applied_to_old_debt: num(p.applied_to_old_debt),
    applied_to_current: num(p.applied_to_current),
    overpayment_credit: num(p.overpayment_credit),
    collected_by: Number(p.collected_by),
    collected_at: formatVnTimestamp(p.collected_at),
    is_voided: p.is_voided ? 1 : 0,
    voided_by: p.voided_by !== null ? Number(p.voided_by) : null,
    voided_at: formatVnTimestamp(p.voided_at),
  }));
}

export async function recordPayment(params: {
  periodCode: string;
  customerCode: string;
  billId: number | null;
  amountReceived: number;
  method: PaymentMethod;
  note?: string;
  collectedBy: number;
}) {
  const amount = Math.round(params.amountReceived);
  if (amount <= 0) throw new Error("Số tiền thực nhận phải lớn hơn 0");

  return await sql.begin(async (tx: any) => {
    const [period] = await tx`select * from public.billing_periods where code = ${params.periodCode}`;
    if (!period) throw new Error(`Không tìm thấy kỳ thu ${params.periodCode}`);
    if (period.status === "CLOSED") {
      throw new Error(`Kỳ thu ${params.periodCode} đã chốt sổ, không thể thu thêm tiền`);
    }

    if (params.billId !== null) {
      const [bill] = await tx`
        select id from public.bills
        where id = ${params.billId} and period_code = ${params.periodCode} and customer_code = ${params.customerCode}
      `;
      if (!bill) throw new Error("Không tìm thấy hóa đơn tương ứng");
    }

    const [beforeCpd] = await tx`
      select opening_debt from public.customer_period_debt
      where period_code = ${params.periodCode} and customer_code = ${params.customerCode}
    `;
    const hadOpeningDebt = num(beforeCpd?.opening_debt) > 0;

    const [inserted] = await tx`
      insert into public.payments (
        period_code, customer_code, bill_id, total_received, method, note, collected_by
      ) values (
        ${params.periodCode}, ${params.customerCode}, ${params.billId},
        ${amount}, ${params.method}, ${(params.note || "").trim()}, ${params.collectedBy}
      )
      returning id
    `;
    const paymentId = Number(inserted.id);

    await recalculateCustomerPeriod(tx, params.periodCode, params.customerCode);

    const [payment] = await tx`select * from public.payments where id = ${paymentId}`;
    const itemKey = params.billId !== null ? `bill:${params.billId}` : `debt:${params.customerCode}`;
    const billItem = await getBillItemByKey(params.periodCode, itemKey, tx);
    if (!billItem) throw new Error("Lỗi tải lại thông tin hóa đơn sau khi thu tiền");

    let confirmationMessage = "Đã ghi nhận thu tiền thành công.";
    if (billItem.status === "PAID") {
      confirmationMessage =
        hadOpeningDebt && billItem.old_debt_paid_off
          ? "Khách hàng đã thanh toán thành công tiền tháng này và nợ tháng trước"
          : "Khách hàng đã thanh toán đủ hóa đơn kỳ này";
    } else if (billItem.status === "PARTIAL") {
      confirmationMessage =
        num(payment.applied_to_old_debt) > 0 && billItem.old_debt_paid_off
          ? "Đã thu một phần: đã trừ hết nợ tháng trước, phần còn thiếu chuyển dư nợ kỳ sau."
          : "Đã thu một phần: ưu tiên trừ vào nợ tháng trước, số còn thiếu chuyển dư nợ kỳ sau.";
    }

    await logAudit(tx, params.collectedBy, "RECORD_PAYMENT", "payments", paymentId, {
      period_code: params.periodCode,
      customer_code: params.customerCode,
      bill_id: params.billId,
      total_received: amount,
      applied_to_old_debt: num(payment.applied_to_old_debt),
      applied_to_current: num(payment.applied_to_current),
      overpayment_credit: num(payment.overpayment_credit),
      method: params.method,
    });

    const payments = await getPaymentsForItem(params.periodCode, params.customerCode, billItem.bill_id, tx);

    return {
      payment: {
        ...payment,
        id: Number(payment.id),
        total_received: num(payment.total_received),
        applied_to_old_debt: num(payment.applied_to_old_debt),
        applied_to_current: num(payment.applied_to_current),
        overpayment_credit: num(payment.overpayment_credit),
        collected_at: formatVnTimestamp(payment.collected_at),
        is_voided: payment.is_voided ? 1 : 0,
      },
      billItem,
      payments,
      confirmationMessage,
    };
  });
}

export async function voidPayment(params: {
  paymentId: number;
  reason: string;
  actorId: number;
  actorRole: "ADMIN" | "COLLECTOR";
}) {
  const reason = params.reason.trim();
  if (!reason) throw new Error("Vui lòng nhập lý do hủy phiếu thu");

  return await sql.begin(async (tx: any) => {
    const [payment] = await tx`
      select *, extract(epoch from (now() - collected_at)) / 60.0 as age_mins
      from public.payments where id = ${params.paymentId}
    `;
    if (!payment) throw new Error("Không tìm thấy phiếu thu");
    if (payment.is_voided) throw new Error("Phiếu thu này đã được hủy trước đó");

    const [period] = await tx`select * from public.billing_periods where code = ${payment.period_code}`;
    if (period.status === "CLOSED") {
      throw new Error(`Kỳ thu ${payment.period_code} đã chốt, không thể hủy phiếu thu`);
    }

    if (params.actorRole === "COLLECTOR") {
      if (Number(payment.collected_by) !== params.actorId) {
        throw new Error("Bạn chỉ được hoàn tác phiếu thu do chính mình thực hiện");
      }
      if (Number(payment.age_mins) > 15) {
        throw new Error("Đã quá 15 phút kể từ lúc thu tiền. Vui lòng liên hệ Kế toán để hủy phiếu.");
      }
    }

    const [updated] = await tx`
      update public.payments
      set is_voided = true, void_reason = ${reason}, voided_by = ${params.actorId}, voided_at = now()
      where id = ${params.paymentId}
      returning *
    `;

    await recalculateCustomerPeriod(tx, payment.period_code, payment.customer_code);
    const itemKey =
      payment.bill_id !== null ? `bill:${Number(payment.bill_id)}` : `debt:${payment.customer_code}`;
    const billItem = await getBillItemByKey(payment.period_code, itemKey, tx);

    await logAudit(tx, params.actorId, "VOID_PAYMENT", "payments", params.paymentId, {
      period_code: payment.period_code,
      customer_code: payment.customer_code,
      total_received: num(payment.total_received),
      reason,
    });

    return { payment: updated, billItem };
  });
}

export async function getPeriodSummary(periodCode: string, db: any = sql) {
  const items = await listPeriodBillItems(periodCode, undefined, db);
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
    if (i.status === "UNPAID") unpaidCount++;
    else if (i.status === "PARTIAL") partialCount++;
    else paidCount++;
    if (i.discrepancy_note.trim().length > 0) noteCount++;
  }

  const [payTotals] = await db`
    select
      coalesce(sum(case when method = 'CASH' then total_received else 0 end), 0)::bigint as cash_collected,
      coalesce(sum(case when method = 'TRANSFER' then total_received else 0 end), 0)::bigint as transfer_collected,
      coalesce(sum(total_received), 0)::bigint as total_collected
    from public.payments
    where period_code = ${periodCode} and is_voided = false
  `;

  return {
    period_code: periodCode,
    total_items: items.length,
    total_due: totalDue,
    total_old_debt: totalOldDebt,
    total_collected: num(payTotals?.total_collected),
    cash_collected: num(payTotals?.cash_collected),
    transfer_collected: num(payTotals?.transfer_collected),
    total_remaining: totalRemaining,
    unpaid_count: unpaidCount,
    partial_count: partialCount,
    paid_count: paidCount,
    not_fully_paid_count: unpaidCount + partialCount,
    note_count: noteCount,
  };
}
