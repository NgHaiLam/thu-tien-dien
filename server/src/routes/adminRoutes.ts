import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware, hashPin, requireAdmin, toSafeUser } from '../auth.js';
import { getSettings, logAudit } from '../db.js';
import { createSqliteBackup, listBackups } from '../services/backupService.js';
import { AppSettings, UserRole, UserRow } from '../types.js';

export function createAdminRoutes(db: DatabaseSync, backupDir: string): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Get Settings (any authenticated user needs VietQR & Zalo template to send bills!)
  router.get('/settings', requireAuth, (_req, res) => {
    res.json({ settings: getSettings(db) });
  });

  // Update Settings (Admin only)
  router.put('/settings', requireAuth, requireAdmin, (req, res) => {
    const allowed: (keyof AppSettings)[] = [
      'bank_bin',
      'bank_short_name',
      'bank_account_no',
      'bank_account_name',
      'transfer_template',
      'zalo_template',
      'company_name',
    ];
    const upsert = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    const body = req.body as Partial<AppSettings>;
    for (const key of allowed) {
      if (body[key] !== undefined) {
        upsert.run(key, String(body[key]));
      }
    }
    logAudit(db, req.user!.id, 'UPDATE_SETTINGS', 'settings', 'global', {
      keys: Object.keys(body),
    });
    res.json({ settings: getSettings(db) });
  });

  // Users management (Admin only)
  router.get('/users', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM users ORDER BY role ASC, id ASC')
      .all() as unknown as UserRow[];
    res.json({ users: rows.map(toSafeUser) });
  });

  router.post('/users', requireAuth, requireAdmin, (req, res) => {
    try {
      const { username, full_name, pin, role } = req.body as {
        username?: string;
        full_name?: string;
        pin?: string;
        role?: UserRole;
      };
      const cleanUser = (username || '').trim().toLowerCase();
      const cleanName = (full_name || '').trim();
      const cleanPin = String(pin || '').trim();
      const cleanRole: UserRole = role === 'ADMIN' ? 'ADMIN' : 'COLLECTOR';

      if (!cleanUser || !cleanName || cleanPin.length < 4) {
        res.status(400).json({ error: 'Cần nhập tài khoản, họ tên và mật khẩu/PIN ít nhất 4 ký tự' });
        return;
      }

      const resInsert = db
        .prepare(
          'INSERT INTO users (username, full_name, pin_hash, role, is_active) VALUES (?, ?, ?, ?, 1)'
        )
        .run(cleanUser, cleanName, hashPin(cleanPin), cleanRole);

      const newRow = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(Number(resInsert.lastInsertRowid)) as unknown as UserRow;
      logAudit(db, req.user!.id, 'CREATE_USER', 'users', newRow.id, {
        username: cleanUser,
        role: cleanRole,
      });
      res.status(201).json({ user: toSafeUser(newRow) });
    } catch (err: any) {
      res.status(400).json({
        error: err.message?.includes('UNIQUE')
          ? 'Tên tài khoản đã tồn tại'
          : err.message || 'Không thể tạo tài khoản',
      });
    }
  });

  router.patch('/users/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const { full_name, pin, role, is_active } = req.body as {
      full_name?: string;
      pin?: string;
      role?: UserRole;
      is_active?: boolean;
    };

    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as
      | UserRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản' });
      return;
    }

    if (id === req.user!.id && is_active === false) {
      res.status(400).json({ error: 'Không thể tự khóa tài khoản đang đăng nhập' });
      return;
    }

    const newName = full_name !== undefined ? full_name.trim() : existing.full_name;
    const newHash = pin && pin.trim().length >= 4 ? hashPin(pin.trim()) : existing.pin_hash;
    const newRole: UserRole = role === 'ADMIN' || role === 'COLLECTOR' ? role : existing.role;
    const newActive = is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active;

    db.prepare(
      'UPDATE users SET full_name = ?, pin_hash = ?, role = ?, is_active = ? WHERE id = ?'
    ).run(newName, newHash, newRole, newActive, id);

    logAudit(db, req.user!.id, 'UPDATE_USER', 'users', id, {
      full_name: newName,
      role: newRole,
      is_active: Boolean(newActive),
      pinChanged: Boolean(pin && pin.trim().length >= 4),
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
    res.json({ user: toSafeUser(updated) });
  });

  // Audit logs
  router.get('/audit-logs', requireAuth, requireAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const logs = db
      .prepare(
        `SELECT a.*, u.full_name as actor_name, u.username as actor_username
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         ORDER BY a.id DESC
         LIMIT ?`
      )
      .all(limit);
    res.json({ logs });
  });

  // Database Backup management
  router.get('/backups', requireAuth, requireAdmin, (_req, res) => {
    res.json({ backups: listBackups(backupDir) });
  });

  router.post('/backups/create', requireAuth, requireAdmin, (req, res) => {
    try {
      const targetPath = createSqliteBackup(db, backupDir);
      logAudit(db, req.user!.id, 'CREATE_BACKUP', 'database', path.basename(targetPath), {});
      res.json({ filename: path.basename(targetPath), backups: listBackups(backupDir) });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Lỗi tạo bản sao lưu CSDL' });
    }
  });

  router.get('/backups/download', requireAuth, requireAdmin, (req, res) => {
    try {
      const requested = req.query.filename ? path.basename(String(req.query.filename)) : '';
      let targetPath = '';
      if (requested && requested.endsWith('.sqlite') && fs.existsSync(path.join(backupDir, requested))) {
        targetPath = path.join(backupDir, requested);
      } else {
        targetPath = createSqliteBackup(db, backupDir);
      }
      res.download(targetPath, path.basename(targetPath));
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Lỗi tải bản sao lưu' });
    }
  });

  return router;
}
