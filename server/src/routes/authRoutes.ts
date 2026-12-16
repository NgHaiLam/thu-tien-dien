import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import {
  COOKIE_NAME,
  checkLoginRateLimit,
  clearLoginFailure,
  createAuthMiddleware,
  recordLoginFailure,
  signToken,
  toSafeUser,
  verifyPin,
} from '../auth.js';
import { UserRow } from '../types.js';
import { logAudit } from '../db.js';

export function createAuthRoutes(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Public list of active usernames (full_name + username + role) for easy 1-tap selection on phone
  router.get('/accounts', (_req, res) => {
    const rows = db
      .prepare('SELECT username, full_name, role FROM users WHERE is_active = 1 ORDER BY role ASC, id ASC')
      .all();
    res.json({ accounts: rows });
  });

  router.post('/login', (req, res) => {
    const { username, pin } = req.body as { username?: string; pin?: string };
    const cleanUser = (username || '').trim().toLowerCase();
    const cleanPin = String(pin || '').trim();

    if (!cleanUser || !cleanPin) {
      res.status(400).json({ error: 'Vui lòng nhập tên tài khoản và mật khẩu / mã PIN' });
      return;
    }

    const rateKey = `${req.ip}:${cleanUser}`;
    const rate = checkLoginRateLimit(rateKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${rate.waitSeconds} giây.`,
      });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE lower(username) = ?')
      .get(cleanUser) as unknown as UserRow | undefined;

    if (!row || !row.is_active || !verifyPin(cleanPin, row.pin_hash)) {
      recordLoginFailure(rateKey);
      res.status(401).json({ error: 'Tài khoản hoặc mật khẩu / mã PIN không đúng' });
      return;
    }

    clearLoginFailure(rateKey);
    const safeUser = toSafeUser(row);
    const token = signToken(safeUser);

    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    logAudit(db, safeUser.id, 'LOGIN', 'users', safeUser.id, { username: safeUser.username });

    res.json({ user: safeUser, token });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(COOKIE_NAME);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
