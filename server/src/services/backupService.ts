import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Safely creates a consistent SQLite snapshot using VACUUM INTO (works cleanly under WAL mode)
 * and rotates old backups keeping the latest 30 files.
 */
export function createSqliteBackup(db: DatabaseSync, backupDir: string): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '_',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  const filename = `thu-tien-dien_${stamp}.sqlite`;
  const targetPath = path.join(backupDir, filename);

  // Escape single quotes in Windows paths
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);

  // Rotate backups: keep newest 30
  const files = fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.sqlite'))
    .sort()
    .reverse();

  for (const oldFile of files.slice(30)) {
    try {
      fs.unlinkSync(path.join(backupDir, oldFile));
    } catch {
      // ignore
    }
  }

  return targetPath;
}

export function listBackups(backupDir: string): { filename: string; sizeBytes: number; createdAt: string }[] {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((filename) => {
      const stat = fs.statSync(path.join(backupDir, filename));
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
