import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { Hono } from "@hono/hono";
import { cors } from "@hono/hono/cors";
import bcrypt from "bcryptjs";
import {
  AppSettings,
  BillType,
  PaymentMethod,
  SafeUser,
  UserRole,
  formatVnTimestamp,
  getSettings,
  logAudit,
  signJwt,
  sql,
  verifyJwt,
} from "./db.ts";
import {
  ExcelBillRowInput,
  closeBillingPeriod,
  createBillingPeriod,
  getBillItemByKey,
  getPaymentsForItem,
  getPeriodSummary,
  importBillsForPeriod,
  listPeriodBillItems,
  recordPayment,
  reopenBillingPeriod,
  setOpeningDebt,
  voidPayment,
} from "./debtEngine.ts";
import {
  exportReportExcelUint8,
  generateSampleExcelUint8,
  parseAccountingExcel,
} from "./excel.ts";

type Variables = {
  user: SafeUser;
};

const app = new Hono<{ Variables: Variables }>().basePath("/api");

app.use(
  "*",
  cors({
    origin: (origin) => origin || "*",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    exposeHeaders: ["Content-Disposition"],
    credentials: true,
  })
);

function toSafeUser(row: any): SafeUser {
  return {
    id: Number(row.id),
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    is_active: Boolean(row.is_active),
    created_at: formatVnTimestamp(row.created_at) || "",
  };
}

// Simple per-instance login rate limiter
const failedLogins = new Map<string, { count: number; lockedUntil: number }>();

const requireAuth = async (c: any, next: () => Promise<void>) => {
  const auth = c.req.header("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return c.json({ error: "Vui lòng đăng nhập để tiếp tục" }, 401);
  const payload = await verifyJwt(token);
  if (!payload) return c.json({ error: "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại" }, 401);
  const [row] = await sql`select * from public.users where id = ${payload.userId} and is_active = true`;
  if (!row) return c.json({ error: "Tài khoản đã bị khóa hoặc không tồn tại" }, 401);
  c.set("user", toSafeUser(row));
  await next();
};

const requireAdmin = async (c: any, next: () => Promise<void>) => {
  const user = c.get("user") as SafeUser | undefined;
  if (!user || user.role !== "ADMIN") {
    return c.json({ error: "Chức năng này chỉ dành cho Kế toán / Quản trị viên" }, 403);
  }
  await next();
};

// Health
app.get("/health", (c) => c.json({ ok: true, mode: "supabase-postgres", time: new Date().toISOString() }));

// Auth routes
app.get("/auth/accounts", async (c) => {
  const accounts = await sql`
    select username, full_name, role from public.users
    where is_active = true order by role asc, id asc
  `;
  return c.json({ accounts });
});

app.post("/auth/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const cleanUser = String(body.username || "").trim().toLowerCase();
  const cleanPin = String(body.pin || "").trim();
  if (!cleanUser || !cleanPin) {
    return c.json({ error: "Vui lòng nhập tên tài khoản và mật khẩu / mã PIN" }, 400);
  }

  const rateKey = cleanUser;
  const now = Date.now();
  const entry = failedLogins.get(rateKey);
  if (entry && entry.lockedUntil > now) {
    return c.json(
      { error: `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${Math.ceil((entry.lockedUntil - now) / 1000)} giây.` },
      429
    );
  }

  const [row] = await sql`select * from public.users where lower(username) = ${cleanUser}`;
  if (!row || !row.is_active || !bcrypt.compareSync(cleanPin, row.pin_hash)) {
    const cur = failedLogins.get(rateKey) || { count: 0, lockedUntil: 0 };
    cur.count += 1;
    if (cur.count >= 5) cur.lockedUntil = now + 5 * 60 * 1000;
    failedLogins.set(rateKey, cur);
    return c.json({ error: "Tài khoản hoặc mật khẩu / mã PIN không đúng" }, 401);
  }

  failedLogins.delete(rateKey);
  const user = toSafeUser(row);
  const token = await signJwt(user);
  await logAudit(sql, user.id, "LOGIN", "users", user.id, { username: user.username });
  return c.json({ user, token });
});

app.post("/auth/logout", (c) => c.json({ ok: true }));
app.get("/auth/me", requireAuth, (c) => c.json({ user: c.get("user") }));

// Periods routes
app.get("/periods", requireAuth, async (c) => {
  const periods = await sql`select * from public.billing_periods order by code desc`;
  const enriched = [];
  for (const p of periods) {
    enriched.push({
      ...p,
      closed_at: formatVnTimestamp(p.closed_at),
      created_at: formatVnTimestamp(p.created_at),
      summary: await getPeriodSummary(p.code),
    });
  }
  return c.json({ periods: enriched });
});

app.post("/periods", requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    if (!body.code) return c.json({ error: "Vui lòng nhập mã kỳ thu (VD: 2026-12)" }, 400);
    const res = await createBillingPeriod(String(body.code).trim(), c.get("user").id);
    return c.json(res, 201);
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể tạo kỳ thu mới" }, 400);
  }
});

app.post("/periods/:code/close", requireAuth, requireAdmin, async (c) => {
  try {
    const period = await closeBillingPeriod(c.req.param("code"), c.get("user").id);
    return c.json({ period });
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể chốt kỳ thu" }, 400);
  }
});

app.post("/periods/:code/reopen", requireAuth, requireAdmin, async (c) => {
  try {
    const period = await reopenBillingPeriod(c.req.param("code"), c.get("user").id);
    return c.json({ period });
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể mở lại kỳ thu" }, 400);
  }
});

app.post("/periods/:code/opening-debt", requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    if (!body.customer_code || body.opening_debt === undefined || Number.isNaN(Number(body.opening_debt))) {
      return c.json({ error: "Vui lòng nhập Mã KH và số tiền công nợ đầu kỳ" }, 400);
    }
    const debt = await setOpeningDebt(
      c.req.param("code"),
      {
        customer_code: String(body.customer_code),
        full_name: body.full_name,
        address: body.address,
        opening_debt: Number(body.opening_debt),
      },
      c.get("user").id
    );
    return c.json({ debt });
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể cập nhật công nợ đầu kỳ" }, 400);
  }
});

app.get("/periods/sample-excel/:billType", requireAuth, (c) => {
  const rawType = c.req.param("billType").toUpperCase();
  const billType: BillType = rawType === "KINH_DOANH" ? "KINH_DOANH" : "SINH_HOAT";
  const bytes = generateSampleExcelUint8(billType);
  const fname =
    billType === "SINH_HOAT" ? "Mau_Excel_10Cot_SinhHoat.xlsx" : "Mau_Excel_10Cot_KinhDoanh.xlsx";
  return c.body(bytes, 200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${fname}"`,
  });
});

app.post("/periods/:code/import/preview", requireAuth, requireAdmin, async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return c.json({ error: "Vui lòng chọn file Excel (.xlsx / .xls)" }, 400);
    }
    const billType = String(form.get("billType") || "SINH_HOAT") as BillType;
    if (billType !== "SINH_HOAT" && billType !== "KINH_DOANH") {
      return c.json({ error: "Loại hóa đơn phải là SINH_HOAT hoặc KINH_DOANH" }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const preview = parseAccountingExcel(bytes);
    const periodCode = c.req.param("code");

    const existingBills = await sql`
      select b.customer_code,
             (select count(*)::int from public.payments p where p.bill_id = b.id and p.is_voided = false) as pay_count
      from public.bills b
      where b.period_code = ${periodCode} and b.bill_type = ${billType}
    `;
    const existingMap = new Map(existingBills.map((e: any) => [e.customer_code, Number(e.pay_count)]));

    let willInsert = 0;
    let willUpdate = 0;
    let willSkipPaid = 0;
    for (const r of preview.validRows) {
      const payCnt = existingMap.get(r.customer_code);
      if (payCnt === undefined) willInsert++;
      else if (payCnt > 0) willSkipPaid++;
      else willUpdate++;
    }

    return c.json({
      billType,
      periodCode,
      ...preview,
      dbImpact: { willInsert, willUpdate, willSkipPaid },
    });
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể đọc file Excel" }, 400);
  }
});

app.post("/periods/:code/import/commit", requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const billType = body.billType as BillType;
    const rows = body.rows as ExcelBillRowInput[];
    if (billType !== "SINH_HOAT" && billType !== "KINH_DOANH") {
      return c.json({ error: "Loại hóa đơn không hợp lệ" }, 400);
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      return c.json({ error: "Không có dòng dữ liệu hợp lệ để nhập" }, 400);
    }
    const result = await importBillsForPeriod(c.req.param("code"), billType, rows, c.get("user").id);
    return c.json(result);
  } catch (err: any) {
    return c.json({ error: err.message || "Lỗi lưu dữ liệu hóa đơn" }, 400);
  }
});

app.post("/periods/seed-demo", requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const now = new Date();
    const code =
      body.code || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const userId = c.get("user").id;

    const [exists] = await sql`select code from public.billing_periods where code = ${code}`;
    if (!exists) await createBillingPeriod(code, userId);

    await setOpeningDebt(code, { customer_code: "00101", full_name: "Nguyễn Văn An", address: "Số 12 Đường Lê Lợi, Tổ 1", opening_debt: 180000 }, userId);
    await setOpeningDebt(code, { customer_code: "00102", full_name: "Trần Thị Bình", address: "Số 25 Đường Lê Lợi, Tổ 1", opening_debt: 150000 }, userId);
    await setOpeningDebt(code, { customer_code: "00103", full_name: "Lê Hoàng Cường", address: "Số 08 Ngõ 3 Trần Hưng Đạo", opening_debt: -50000 }, userId);
    await setOpeningDebt(code, { customer_code: "00199", full_name: "Đỗ Văn Nghỉ (Ngưng dùng)", address: "Số 05 Cuối hẻm Tổ 3", opening_debt: 220000 }, userId);

    await importBillsForPeriod(
      code,
      "SINH_HOAT",
      [
        { stt: 1, customer_code: "00101", customer_name: "Nguyễn Văn An", address: "Số 12 Đường Lê Lợi, Tổ 1", old_index: 1200, new_index: 1385, consumption: 185, base_amount: 420000, tax_amount: 33600, amount_due: 453600 },
        { stt: 2, customer_code: "00102", customer_name: "Trần Thị Bình", address: "Số 25 Đường Lê Lợi, Tổ 1", old_index: 850, new_index: 1010, consumption: 160, base_amount: 350000, tax_amount: 28000, amount_due: 378000 },
        { stt: 3, customer_code: "00103", customer_name: "Lê Hoàng Cường", address: "Số 08 Ngõ 3 Trần Hưng Đạo", old_index: 2400, new_index: 2650, consumption: 250, base_amount: 610000, tax_amount: 48800, amount_due: 658800 },
        { stt: 4, customer_code: "00104", customer_name: "Phạm Thị Dung", address: "Số 44 Đường Nguyễn Trãi", old_index: 510, new_index: 630, consumption: 120, base_amount: 250000, tax_amount: 20000, amount_due: 270000 },
      ],
      userId
    );

    await importBillsForPeriod(
      code,
      "KINH_DOANH",
      [
        { stt: 1, customer_code: "00101", customer_name: "Nguyễn Văn An", address: "Số 12 Đường Lê Lợi, Tổ 1", old_index: 5100, new_index: 5450, consumption: 350, base_amount: 1150000, tax_amount: 92000, amount_due: 1242000 },
        { stt: 2, customer_code: "00201", customer_name: "Cửa hàng Quỳnh Hương", address: "Số 88 Mặt tiền Quốc lộ 1A", old_index: 10200, new_index: 10850, consumption: 650, base_amount: 2200000, tax_amount: 176000, amount_due: 2376000 },
      ],
      userId
    );

    return c.json({ ok: true, periodCode: code });
  } catch (err: any) {
    return c.json({ error: err.message || "Lỗi nạp dữ liệu mẫu" }, 400);
  }
});

// Bills routes
app.get("/bills/:periodCode", requireAuth, async (c) => {
  const periodCode = c.req.param("periodCode");
  const search = c.req.query("search");
  const billType = c.req.query("billType");
  const status = c.req.query("status");
  const items = await listPeriodBillItems(periodCode, { search, billType, status });
  const summary = await getPeriodSummary(periodCode);
  return c.json({ items, summary });
});

app.get("/bills/:periodCode/item/:itemKey", requireAuth, async (c) => {
  const periodCode = c.req.param("periodCode");
  const itemKey = decodeURIComponent(c.req.param("itemKey"));
  const item = await getBillItemByKey(periodCode, itemKey);
  if (!item) return c.json({ error: "Không tìm thấy hóa đơn" }, 404);
  const payments = await getPaymentsForItem(periodCode, item.customer_code, item.bill_id);
  const all = await listPeriodBillItems(periodCode);
  const siblingItems = all.filter(
    (i) => i.customer_code === item.customer_code && i.item_key !== item.item_key
  );
  return c.json({ item, payments, siblingItems });
});

app.post("/bills/:periodCode/pay", requireAuth, async (c) => {
  try {
    const body = await c.req.json();
    if (!body.customer_code || body.amount_received === undefined || Number.isNaN(Number(body.amount_received))) {
      return c.json({ error: "Thiếu thông tin khách hàng hoặc số tiền thực nhận" }, 400);
    }
    const method: PaymentMethod = body.method === "TRANSFER" ? "TRANSFER" : "CASH";
    const result = await recordPayment({
      periodCode: c.req.param("periodCode"),
      customerCode: String(body.customer_code),
      billId: body.bill_id !== undefined && body.bill_id !== null ? Number(body.bill_id) : null,
      amountReceived: Number(body.amount_received),
      method,
      note: body.note,
      collectedBy: c.get("user").id,
    });
    return c.json(result, 201);
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể ghi nhận thu tiền" }, 400);
  }
});

app.post("/bills/payments/:paymentId/void", requireAuth, async (c) => {
  try {
    const body = await c.req.json();
    const user = c.get("user");
    const result = await voidPayment({
      paymentId: Number(c.req.param("paymentId")),
      reason: String(body.reason || ""),
      actorId: user.id,
      actorRole: user.role,
    });
    return c.json(result);
  } catch (err: any) {
    return c.json({ error: err.message || "Không thể hủy phiếu thu" }, 400);
  }
});

app.post("/bills/:periodCode/bills/:billId/note", requireAuth, async (c) => {
  const periodCode = c.req.param("periodCode");
  const billId = Number(c.req.param("billId"));
  const body = await c.req.json();
  const cleanNote = String(body.note ?? "").trim();

  const [bill] = await sql`select * from public.bills where id = ${billId} and period_code = ${periodCode}`;
  if (!bill) return c.json({ error: "Không tìm thấy hóa đơn" }, 404);

  await sql`
    update public.bills
    set discrepancy_note = ${cleanNote}, note_by = ${c.get("user").id}, note_at = now(),
        note_resolved = false, updated_at = now()
    where id = ${billId}
  `;
  await logAudit(sql, c.get("user").id, "UPDATE_DISCREPANCY_NOTE", "bills", billId, {
    customer_code: bill.customer_code,
    note: cleanNote,
  });
  const item = await getBillItemByKey(periodCode, `bill:${billId}`);
  return c.json({ item });
});

app.post("/bills/:periodCode/bills/:billId/note/resolve", requireAuth, requireAdmin, async (c) => {
  const periodCode = c.req.param("periodCode");
  const billId = Number(c.req.param("billId"));
  const body = await c.req.json();
  const resolved = body.resolved !== false;
  await sql`update public.bills set note_resolved = ${resolved}, updated_at = now() where id = ${billId}`;
  await logAudit(sql, c.get("user").id, "RESOLVE_DISCREPANCY_NOTE", "bills", billId, { resolved });
  const item = await getBillItemByKey(periodCode, `bill:${billId}`);
  return c.json({ item });
});

// Reports routes
app.get("/reports/reconciliation", requireAuth, async (c) => {
  const periodCode = c.req.query("periodCode") || null;
  const date = c.req.query("date") || null;
  const user = c.get("user");
  const collectorOnlyId = user.role === "COLLECTOR" ? user.id : null;

  const rows = await sql`
    select
      u.id as user_id,
      u.full_name,
      u.username,
      count(p.id)::int as payment_count,
      coalesce(sum(case when p.method = 'CASH' then p.total_received else 0 end), 0)::bigint as cash_total,
      coalesce(sum(case when p.method = 'TRANSFER' then p.total_received else 0 end), 0)::bigint as transfer_total,
      coalesce(sum(p.total_received), 0)::bigint as grand_total
    from public.payments p
    join public.users u on u.id = p.collected_by
    where p.is_voided = false
      and (${periodCode}::text is null or p.period_code = ${periodCode})
      and (${date}::text is null or to_char(p.collected_at at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') = ${date})
      and (${collectorOnlyId}::bigint is null or p.collected_by = ${collectorOnlyId})
    group by u.id, u.full_name, u.username
    order by grand_total desc
  `;

  return c.json({
    collectors: rows.map((r: any) => ({
      user_id: Number(r.user_id),
      full_name: r.full_name,
      username: r.username,
      payment_count: Number(r.payment_count),
      cash_total: Number(r.cash_total),
      transfer_total: Number(r.transfer_total),
      grand_total: Number(r.grand_total),
    })),
  });
});

app.get("/reports/discrepancies/:periodCode", requireAuth, async (c) => {
  const items = await listPeriodBillItems(c.req.param("periodCode"), { status: "HAS_NOTE" });
  return c.json({ items });
});

app.get("/reports/export", requireAuth, requireAdmin, async (c) => {
  try {
    const mode = String(c.req.query("mode") || "MONTH").toUpperCase() as "MONTH" | "QUARTER";
    const periodCode = c.req.query("periodCode") || undefined;
    const year = c.req.query("year") ? Number(c.req.query("year")) : undefined;
    const quarter = c.req.query("quarter") ? Number(c.req.query("quarter")) : undefined;

    const { data, filename } = await exportReportExcelUint8({ mode, periodCode, year, quarter });
    return c.body(data, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    });
  } catch (err: any) {
    return c.json({ error: err.message || "Lỗi xuất báo cáo Excel" }, 400);
  }
});

// Admin & Settings routes
app.get("/admin/settings", requireAuth, async (c) => {
  return c.json({ settings: await getSettings() });
});

app.put("/admin/settings", requireAuth, requireAdmin, async (c) => {
  const body = (await c.req.json()) as Partial<AppSettings>;
  const allowed: (keyof AppSettings)[] = [
    "bank_bin",
    "bank_short_name",
    "bank_account_no",
    "bank_account_name",
    "transfer_template",
    "zalo_template",
    "company_name",
  ];
  for (const key of allowed) {
    if (body[key] !== undefined) {
      await sql`
        insert into public.settings (key, value) values (${key}, ${String(body[key])})
        on conflict (key) do update set value = excluded.value
      `;
    }
  }
  await logAudit(sql, c.get("user").id, "UPDATE_SETTINGS", "settings", "global", {
    keys: Object.keys(body),
  });
  return c.json({ settings: await getSettings() });
});

app.get("/admin/users", requireAuth, requireAdmin, async (c) => {
  const rows = await sql`select * from public.users order by role asc, id asc`;
  return c.json({ users: rows.map(toSafeUser) });
});

app.post("/admin/users", requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const cleanUser = String(body.username || "").trim().toLowerCase();
    const cleanName = String(body.full_name || "").trim();
    const cleanPin = String(body.pin || "").trim();
    const cleanRole: UserRole = body.role === "ADMIN" ? "ADMIN" : "COLLECTOR";
    if (!cleanUser || !cleanName || cleanPin.length < 4) {
      return c.json({ error: "Cần nhập tài khoản, họ tên và mật khẩu/PIN ít nhất 4 ký tự" }, 400);
    }
    const [newRow] = await sql`
      insert into public.users (username, full_name, pin_hash, role, is_active)
      values (${cleanUser}, ${cleanName}, ${bcrypt.hashSync(cleanPin, 10)}, ${cleanRole}, true)
      returning *
    `;
    await logAudit(sql, c.get("user").id, "CREATE_USER", "users", Number(newRow.id), {
      username: cleanUser,
      role: cleanRole,
    });
    return c.json({ user: toSafeUser(newRow) }, 201);
  } catch (err: any) {
    return c.json(
      {
        error: err.message?.includes("unique")
          ? "Tên tài khoản đã tồn tại"
          : err.message || "Không thể tạo tài khoản",
      },
      400
    );
  }
});

app.patch("/admin/users/:id", requireAuth, requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const [existing] = await sql`select * from public.users where id = ${id}`;
  if (!existing) return c.json({ error: "Không tìm thấy tài khoản" }, 404);
  if (id === c.get("user").id && body.is_active === false) {
    return c.json({ error: "Không thể tự khóa tài khoản đang đăng nhập" }, 400);
  }

  const newName = body.full_name !== undefined ? String(body.full_name).trim() : existing.full_name;
  const newHash =
    body.pin && String(body.pin).trim().length >= 4
      ? bcrypt.hashSync(String(body.pin).trim(), 10)
      : existing.pin_hash;
  const newRole: UserRole =
    body.role === "ADMIN" || body.role === "COLLECTOR" ? body.role : existing.role;
  const newActive = body.is_active !== undefined ? Boolean(body.is_active) : Boolean(existing.is_active);

  const [updated] = await sql`
    update public.users
    set full_name = ${newName}, pin_hash = ${newHash}, role = ${newRole}, is_active = ${newActive}
    where id = ${id}
    returning *
  `;
  await logAudit(sql, c.get("user").id, "UPDATE_USER", "users", id, {
    full_name: newName,
    role: newRole,
    is_active: newActive,
  });
  return c.json({ user: toSafeUser(updated) });
});

app.get("/admin/audit-logs", requireAuth, requireAdmin, async (c) => {
  const limit = Math.min(200, Math.max(10, Number(c.req.query("limit")) || 50));
  const logs = await sql`
    select a.*, u.full_name as actor_name, u.username as actor_username
    from public.audit_logs a
    left join public.users u on u.id = a.user_id
    order by a.id desc
    limit ${limit}
  `;
  return c.json({
    logs: logs.map((l: any) => ({
      ...l,
      id: Number(l.id),
      created_at: formatVnTimestamp(l.created_at),
    })),
  });
});

// Cloud Postgres JSON Backup snapshot (in addition to Supabase automated cloud backups)
app.get("/admin/backups", requireAuth, requireAdmin, (c) => {
  return c.json({
    backups: [
      {
        filename: `supabase-postgres-snapshot_${new Date().toISOString().slice(0, 10)}.json`,
        sizeBytes: 0,
        createdAt: new Date().toISOString(),
      },
    ],
  });
});

app.post("/admin/backups/create", requireAuth, requireAdmin, (c) => {
  const fname = `supabase-postgres-snapshot_${new Date().toISOString().slice(0, 10)}.json`;
  return c.json({
    filename: fname,
    backups: [{ filename: fname, sizeBytes: 0, createdAt: new Date().toISOString() }],
  });
});

app.get("/admin/backups/download", requireAuth, requireAdmin, async (c) => {
  const [periods, customers, bills, debts, payments, settings] = await Promise.all([
    sql`select * from public.billing_periods order by code desc`,
    sql`select * from public.customers order by customer_code asc`,
    sql`select * from public.bills order by id asc`,
    sql`select * from public.customer_period_debt order by id asc`,
    sql`select * from public.payments order by id asc`,
    sql`select * from public.settings order by key asc`,
  ]);
  const snapshot = {
    exported_at: new Date().toISOString(),
    source: "Supabase PostgreSQL (thu-tien-dien)",
    billing_periods: periods,
    customers,
    bills,
    customer_period_debt: debts,
    payments,
    settings,
  };
  const fname = `thu-tien-dien-backup_${new Date().toISOString().slice(0, 10)}.json`;
  return c.body(JSON.stringify(snapshot, null, 2), 200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="${fname}"`,
  });
});

Deno.serve(app.fetch);
