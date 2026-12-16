import { AppSettings, BillListItem } from '../types';
import { billTypeLabel, formatNumber, formatPeriodLabel, formatVnd, sanitizeTransferText } from './format';

export function buildTransferContent(item: BillListItem, settings: AppSettings): string {
  const [, monthStr] = item.period_code.split('-');
  const raw = (settings.transfer_template || 'TD {MaKH} T{Thang}')
    .replace(/\{MaKH\}/g, item.customer_code)
    .replace(/\{TenKH\}/g, item.customer_name)
    .replace(/\{Thang\}/g, monthStr || item.period_code)
    .replace(/\{KyThu\}/g, item.period_code);
  return sanitizeTransferText(raw, 50);
}

export function buildZaloMessage(item: BillListItem, settings: AppSettings): string {
  const [, monthStr] = item.period_code.split('-');
  let dongNoCu = '';
  if (item.opening_debt_shown > 0) {
    dongNoCu = `- Nợ kỳ trước: ${formatVnd(item.remaining_old_debt > 0 ? item.remaining_old_debt : item.opening_debt_shown)}\n`;
  } else if (item.opening_credit_shown > 0) {
    dongNoCu = `- Khấu trừ tiền trả thừa kỳ trước: -${formatVnd(item.opening_credit_shown)}\n`;
  }

  const totalToPay = item.total_remaining > 0 ? item.total_remaining : item.total_due_initial;

  return (settings.zalo_template || '')
    .replace(/\{TenKH\}/g, item.customer_name)
    .replace(/\{MaKH\}/g, item.customer_code)
    .replace(/\{DiaChi\}/g, item.address || '(Chưa có địa chỉ)')
    .replace(/\{LoaiHoaDon\}/g, billTypeLabel(item.bill_type))
    .replace(/\{KyThu\}/g, formatPeriodLabel(item.period_code))
    .replace(/\{Thang\}/g, monthStr || item.period_code)
    .replace(/\{ChiSoDau\}/g, formatNumber(item.old_index))
    .replace(/\{ChiSoCuoi\}/g, formatNumber(item.new_index))
    .replace(/\{DienTT\}/g, formatNumber(item.consumption))
    .replace(/\{TienThangNay\}/g, formatVnd(item.amount_due))
    .replace(/\{NoCu\}/g, formatVnd(item.opening_debt_shown))
    .replace(/\{DongNoCu\}/g, dongNoCu)
    .replace(/\{TongThanhToan\}/g, formatVnd(totalToPay));
}

/**
 * Copies text to clipboard with automatic fallback for non-HTTPS LAN environments.
 */
export async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Shares QR PNG image + text via Web Share API (opens native Share Sheet -> Zalo on Android/iOS).
 */
export async function tryNativeShareQr(
  qrBlob: Blob,
  filename: string,
  message: string
): Promise<'SHARED' | 'CANCELLED' | 'UNSUPPORTED'> {
  const file = new File([qrBlob], filename, { type: 'image/png' });
  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
  };

  if (typeof nav.share !== 'function') {
    return 'UNSUPPORTED';
  }

  try {
    if (typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
      await nav.share({
        title: 'Thông báo tiền điện & Mã VietQR',
        text: message,
        files: [file],
      });
      return 'SHARED';
    }
    await nav.share({
      title: 'Thông báo tiền điện',
      text: message,
    });
    return 'SHARED';
  } catch (err: any) {
    if (err?.name === 'AbortError') return 'CANCELLED';
    return 'UNSUPPORTED';
  }
}
