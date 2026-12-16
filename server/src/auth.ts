import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { DatabaseSync } from 'node:sqlite';
import { SafeUser, UserRole, UserRow } from './types.js';

const JWT_SECRET = process.env.JWT_SECRET || 'thu-tien-dien-noi-bo-secret-key-change-in-prod';
export const COOKIE_NAME = 'ttd_token';

export interface AuthTokenPayload {
  userId: number;
  username: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: SafeUser;
    }
  }
}

// Simple in-memory login rate limiter (5 failed attempts -> lock 5 mins per username/ip)
const failedAttempts = new Map<string, { count: number; lockedUntil: number }>();

export function checkLoginRateLimit(key: string): { allowed: boolean; waitSeconds?: number } {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry) return { allowed: true };
  if (entry.lockedUntil > now) {
    return { allowed: false, waitSeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
    failedAttempts.delete(key);
  }
  return { allowed: true };
}

export function recordLoginFailure(key: string): void {
  const cur = failedAttempts.get(key) || { count: 0, lockedUntil: 0 };
  cur.count += 1;
  if (cur.count >= 5) {
    cur.lockedUntil = Date.now() + 5 * 60 * 1000;
  }
  failedAttempts.set(key, cur);
}

export function clearLoginFailure(key: string): void {
  failedAttempts.delete(key);
}

export function toSafeUser(row: UserRow): SafeUser {
  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
  };
}

export function signToken(user: SafeUser): string {
  const payload: AuthTokenPayload = {
    userId: user.id,
    username: user.username,
    role: user.role,
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}

export function verifyPin(plain: string, hash: string): boolean {
  return bcrypt.compareSync(plain, hash);
}

export function hashPin(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function createAuthMiddleware(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const cookieToken = req.cookies?.[COOKIE_NAME];
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const token = cookieToken || bearerToken;

    if (!token) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục' });
      return;
    }

    try {
      const payload = jwt.verify(token, JWT_SECRET) as AuthTokenPayload;
      const row = db
        .prepare('SELECT * FROM users WHERE id = ? AND is_active = 1')
        .get(payload.userId) as unknown as UserRow | undefined;
      if (!row) {
        res.status(401).json({ error: 'Tài khoản đã bị khóa hoặc không tồn tại' });
        return;
      }
      req.user = toSafeUser(row);
      next();
    } catch {
      res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' });
    }
  };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Chức năng này chỉ dành cho Kế toán / Quản trị viên' });
    return;
  }
  next();
}
