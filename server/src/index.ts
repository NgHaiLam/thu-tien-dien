import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createPeriodRoutes } from './routes/periodRoutes.js';
import { createBillRoutes } from './routes/billRoutes.js';
import { createReportRoutes } from './routes/reportRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createSqliteBackup } from './services/backupService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..', '..');

const PORT = Number(process.env.PORT || 3001);
const DATA_DIR = process.env.DATA_DIR || path.join(projectRoot, 'data');
const DB_PATH = path.join(DATA_DIR, 'thu-tien-dien.sqlite');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const db = createDatabase(DB_PATH);

const app = express();
app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(express.json({ limit: '15mb' }));
app.use(cookieParser());

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Mount API routes
app.use('/api/auth', createAuthRoutes(db));
app.use('/api/periods', createPeriodRoutes(db));
app.use('/api/bills', createBillRoutes(db));
app.use('/api/reports', createReportRoutes(db));
app.use('/api/admin', createAdminRoutes(db, BACKUP_DIR));

// Serve built React client in production (single-server self-hosted deployment!)
const clientDist = path.join(projectRoot, 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// Schedule automatic daily SQLite backup (every 24h + initial check if none today)
function ensureDailyBackup(): void {
  try {
    const todayPrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const existing = fs.existsSync(BACKUP_DIR)
      ? fs.readdirSync(BACKUP_DIR).some((f) => f.includes(todayPrefix))
      : false;
    if (!existing) {
      const out = createSqliteBackup(db, BACKUP_DIR);
      console.log(`[AutoBackup] Đã tạo bản sao lưu hôm nay: ${path.basename(out)}`);
    }
  } catch (err) {
    console.error('[AutoBackup] Lỗi sao lưu tự động:', err);
  }
}

ensureDailyBackup();
setInterval(ensureDailyBackup, 6 * 60 * 60 * 1000);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`⚡ Server Thu Tiền Điện Nội Bộ đang chạy tại http://localhost:${PORT}`);
  console.log(`📁 CSDL SQLite (WAL): ${DB_PATH}`);
});
