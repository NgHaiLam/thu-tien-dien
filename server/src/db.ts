import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { AppSettings } from './types.js';

export const DEFAULT_SETTINGS: AppSettings = {
  bank_bin: '970436',
  bank_short_name: 'Vietcombank',
  bank_account_no: '1012345678',
  bank_account_name: 'DON VI THU TIEN DIEN',
  transfer_template: 'TD {MaKH} T{Thang}',
  zalo_template:
    'Kính gửi Quý khách {TenKH} (Mã KH: {MaKH})\n' +
    'Địa chỉ: {DiaChi}\n' +
    'Thông báo tiền điện {LoaiHoaDon} kỳ {KyThu}:\n' +
    '- Chỉ số cũ: {ChiSoDau} | Chỉ số mới: {ChiSoCuoi}\n' +
    '- Điện tiêu thụ: {DienTT} kWh\n' +
    '- Tiền điện tháng này: {TienThangNay}\n' +
    '{DongNoCu}' +
    '=> TỔNG CẦN THANH TOÁN: {TongThanhToan}\n' +
    'Quý khách vui lòng quét mã QR đính kèm để thanh toán. Xin cảm ơn!',
  company_name: 'Đội Thu Tiền Điện Nội Bộ',
};

export function createDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  initSchema(db);
  seedDefaults(db);
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('ADMIN', 'COLLECTOR')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS billing_periods (
      code TEXT PRIMARY KEY,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL CHECK(month >= 1 AND month <= 12),
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CLOSED')),
      closed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      customer_code TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      search_text TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_customers_search ON customers(search_text);

    CREATE TABLE IF NOT EXISTS bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_code TEXT NOT NULL REFERENCES billing_periods(code) ON DELETE CASCADE,
      customer_code TEXT NOT NULL REFERENCES customers(customer_code) ON DELETE RESTRICT,
      bill_type TEXT NOT NULL CHECK(bill_type IN ('SINH_HOAT', 'KINH_DOANH')),
      stt INTEGER NOT NULL DEFAULT 0,
      old_index REAL NOT NULL DEFAULT 0,
      new_index REAL NOT NULL DEFAULT 0,
      consumption REAL NOT NULL DEFAULT 0,
      base_amount INTEGER NOT NULL DEFAULT 0,
      tax_amount INTEGER NOT NULL DEFAULT 0,
      amount_due INTEGER NOT NULL DEFAULT 0,
      paid_current INTEGER NOT NULL DEFAULT 0,
      credit_applied INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(status IN ('UNPAID', 'PARTIAL', 'PAID')),
      discrepancy_note TEXT NOT NULL DEFAULT '',
      note_by INTEGER REFERENCES users(id),
      note_at TEXT,
      note_resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(period_code, customer_code, bill_type)
    );

    CREATE INDEX IF NOT EXISTS idx_bills_period ON bills(period_code);
    CREATE INDEX IF NOT EXISTS idx_bills_customer ON bills(customer_code);

    CREATE TABLE IF NOT EXISTS customer_period_debt (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_code TEXT NOT NULL REFERENCES billing_periods(code) ON DELETE CASCADE,
      customer_code TEXT NOT NULL REFERENCES customers(customer_code) ON DELETE RESTRICT,
      opening_debt INTEGER NOT NULL DEFAULT 0,
      opening_debt_paid INTEGER NOT NULL DEFAULT 0,
      overpayment_credit_used INTEGER NOT NULL DEFAULT 0,
      new_overpayment INTEGER NOT NULL DEFAULT 0,
      attached_bill_id INTEGER REFERENCES bills(id) ON DELETE SET NULL,
      closing_debt INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(period_code, customer_code)
    );

    CREATE INDEX IF NOT EXISTS idx_cpd_period ON customer_period_debt(period_code);

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_code TEXT NOT NULL REFERENCES billing_periods(code) ON DELETE CASCADE,
      customer_code TEXT NOT NULL REFERENCES customers(customer_code) ON DELETE RESTRICT,
      bill_id INTEGER REFERENCES bills(id) ON DELETE SET NULL,
      total_received INTEGER NOT NULL,
      applied_to_old_debt INTEGER NOT NULL DEFAULT 0,
      applied_to_current INTEGER NOT NULL DEFAULT 0,
      overpayment_credit INTEGER NOT NULL DEFAULT 0,
      method TEXT NOT NULL DEFAULT 'CASH' CHECK(method IN ('CASH', 'TRANSFER')),
      note TEXT NOT NULL DEFAULT '',
      collected_by INTEGER NOT NULL REFERENCES users(id),
      collected_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      is_voided INTEGER NOT NULL DEFAULT 0,
      void_reason TEXT NOT NULL DEFAULT '',
      voided_by INTEGER REFERENCES users(id),
      voided_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_payments_period_customer ON payments(period_code, customer_code);
    CREATE INDEX IF NOT EXISTS idx_payments_bill ON payments(bill_id);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function seedDefaults(db: DatabaseSync): void {
  const userCount = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (userCount.cnt === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (username, full_name, pin_hash, role, is_active) VALUES (?, ?, ?, ?, 1)'
    );
    insertUser.run('ketoan', 'Kế toán trưởng', bcrypt.hashSync('123456', 10), 'ADMIN');
    insertUser.run('nhanvien1', 'Nguyễn Văn Thu', bcrypt.hashSync('1111', 10), 'COLLECTOR');
    insertUser.run('nhanvien2', 'Trần Thị Mai', bcrypt.hashSync('2222', 10), 'COLLECTOR');
  }

  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(k, v);
  }
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function getSettings(db: DatabaseSync): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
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

export function logAudit(
  db: DatabaseSync,
  userId: number | null,
  action: string,
  entityType: string,
  entityId: string | number,
  details: Record<string, unknown> = {}
): void {
  db.prepare(
    'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, action, entityType, String(entityId), JSON.stringify(details));
}
