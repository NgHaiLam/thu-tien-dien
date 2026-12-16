export function formatVnd(amount: number): string {
  const rounded = Math.round(amount || 0);
  return `${rounded.toLocaleString('vi-VN')} đ`;
}

export function formatNumber(n: number): string {
  return (n || 0).toLocaleString('vi-VN');
}

export function parseCurrencyInput(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

export function formatPeriodLabel(code: string): string {
  const [y, m] = code.split('-');
  if (!y || !m) return code;
  return `Tháng ${Number(m)}/${y}`;
}

export function billTypeLabel(t: 'SINH_HOAT' | 'KINH_DOANH' | 'NO_CU'): string {
  if (t === 'SINH_HOAT') return 'Sinh hoạt';
  if (t === 'KINH_DOANH') return 'Kinh doanh';
  return 'Chỉ thu nợ cũ';
}

export function removeVietnameseAccents(input: string): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim();
}

export function sanitizeTransferText(input: string, maxLength = 50): string {
  return removeVietnameseAccents(input)
    .toUpperCase()
    .replace(/[^A-Z0-9\s\-./]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}
