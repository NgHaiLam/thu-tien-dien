/**
 * Removes Vietnamese diacritics and normalizes text for accent-insensitive search
 * and bank transfer content (ASCII-safe for VietQR).
 */
export function removeVietnameseAccents(input: string): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim();
}

export function normalizeSearchText(...parts: (string | null | undefined)[]): string {
  return removeVietnameseAccents(parts.filter(Boolean).join(' '))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeTransferInfo(input: string, maxLength = 50): string {
  return removeVietnameseAccents(input)
    .toUpperCase()
    .replace(/[^A-Z0-9\s\-./]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}
