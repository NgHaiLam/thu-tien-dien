import postgres from "postgres";

export type UserRole = "ADMIN" | "COLLECTOR";
export type BillType = "SINH_HOAT" | "KINH_DOANH";
export type BillStatus = "UNPAID" | "PARTIAL" | "PAID";
export type PeriodStatus = "OPEN" | "CLOSED";
export type PaymentMethod = "CASH" | "TRANSFER";

export interface SafeUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface AppSettings {
  bank_bin: string;
  bank_short_name: string;
  bank_account_no: string;
  bank_account_name: string;
  transfer_template: string;
  zalo_template: string;
  company_name: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  bank_bin: "970436",
  bank_short_name: "Vietcombank",
  bank_account_no: "1012345678",
  bank_account_name: "DON VI THU TIEN DIEN",
  transfer_template: "TD {MaKH} T{Thang}",
  zalo_template:
    "Kính gửi Quý khách {TenKH} (Mã KH: {MaKH})\n" +
    "Địa chỉ: {DiaChi}\n" +
    "Thông báo tiền điện {LoaiHoaDon} kỳ {KyThu}:\n" +
    "- Chỉ số cũ: {ChiSoDau} | Chỉ số mới: {ChiSoCuoi}\n" +
    "- Điện tiêu thụ: {DienTT} kWh\n" +
    "- Tiền điện tháng này: {TienThangNay}\n" +
    "{DongNoCu}" +
    "=> TỔNG CẦN THANH TOÁN: {TongThanhToan}\n" +
    "Quý khách vui lòng quét mã QR đính kèm để thanh toán. Xin cảm ơn!",
  company_name: "Đội Thu Tiền Điện Nội Bộ",
};

const dbUrl = Deno.env.get("SUPABASE_DB_URL")!;

export const sql = postgres(dbUrl, {
  max: 5,
  idle_timeout: 20,
  connect_timeout: 15,
  prepare: false,
  types: {
    bigint: {
      to: 20,
      from: [20],
      parse: (val: string) => Number(val),
      serialize: (val: number) => String(Math.round(val)),
    },
  },
});

export function removeVietnameseAccents(input: string): string {
  if (!input) return "";
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .trim();
}

export function normalizeSearchText(...parts: (string | null | undefined)[]): string {
  return removeVietnameseAccents(parts.filter(Boolean).join(" "))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function formatVnTimestamp(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = typeof val === "string" ? new Date(val) : val;
  if (Number.isNaN(d.getTime())) return String(val);
  // Format in Asia/Ho_Chi_Minh (UTC+7)
  const shifted = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().replace("T", " ").slice(0, 19);
}

// Pure Web Crypto HMAC-SHA256 JWT (zero dependency issues in Deno Edge Runtime)
const JWT_SECRET =
  Deno.env.get("APP_JWT_SECRET") ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  "thu-tien-dien-fallback-secret";

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getHmacKey(): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(JWT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export interface JwtPayload {
  userId: number;
  username: string;
  role: UserRole;
  exp: number;
}

export async function signJwt(user: SafeUser): Promise<string> {
  const enc = new TextEncoder();
  const header = base64UrlEncode(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload: JwtPayload = {
    userId: user.id,
    username: user.username,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
  };
  const body = base64UrlEncode(enc.encode(JSON.stringify(payload)));
  const key = await getHmacKey();
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${body}`)));
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

export async function verifyJwt(token: string): Promise<JwtPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const enc = new TextEncoder();
    const key = await getHmacKey();
    const sig = base64UrlDecode(parts[2]);
    const valid = await crypto.subtle.verify("HMAC", key, sig, enc.encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1]))) as JwtPayload;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function getSettings(db: typeof sql = sql): Promise<AppSettings> {
  const rows = await db<{ key: string; value: string }[]>`select key, value from public.settings`;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    bank_bin: map.bank_bin ?? DEFAULT_SETTINGS.bank_bin,
    bank_short_name: map.bank_short_name ?? DEFAULT_SETTINGS.bank_short_name,
    bank_account_no: map.bank_account_no ?? DEFAULT_SETTINGS.bank_account_no,
    bank_account_name: map.bank_account_name ?? DEFAULT_SETTINGS.bank_account_name,
    transfer_template: map.transfer_template ?? DEFAULT_SETTINGS.transfer_template,
    zalo_template: map.zalo_template ?? DEFAULT_SETTINGS.zalo_template,
    company_name: map.company_name ?? DEFAULT_SETTINGS.company_name,
  };
}

export async function logAudit(
  db: any,
  userId: number | null,
  action: string,
  entityType: string,
  entityId: string | number,
  details: Record<string, unknown> = {}
): Promise<void> {
  await db`
    insert into public.audit_logs (user_id, action, entity_type, entity_id, details_json)
    values (${userId}, ${action}, ${entityType}, ${String(entityId)}, ${JSON.stringify(details)})
  `;
}
