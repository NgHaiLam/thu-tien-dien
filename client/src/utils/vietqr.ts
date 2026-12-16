import QRCode from 'qrcode';
import { formatVnd, sanitizeTransferText } from './format';

export interface VietBank {
  bin: string;
  shortName: string;
  fullName: string;
}

export const VIET_BANKS: VietBank[] = [
  { bin: '970436', shortName: 'Vietcombank', fullName: 'Ngân hàng TMCP Ngoại thương Việt Nam' },
  { bin: '970418', shortName: 'BIDV', fullName: 'Ngân hàng TMCP Đầu tư và Phát triển VN' },
  { bin: '970415', shortName: 'VietinBank', fullName: 'Ngân hàng TMCP Công thương Việt Nam' },
  { bin: '970405', shortName: 'Agribank', fullName: 'Ngân hàng Nông nghiệp và PTNT Việt Nam' },
  { bin: '970422', shortName: 'MBBank', fullName: 'Ngân hàng TMCP Quân đội' },
  { bin: '970407', shortName: 'Techcombank', fullName: 'Ngân hàng TMCP Kỹ thương Việt Nam' },
  { bin: '970416', shortName: 'ACB', fullName: 'Ngân hàng TMCP Á Châu' },
  { bin: '970432', shortName: 'VPBank', fullName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng' },
  { bin: '970423', shortName: 'TPBank', fullName: 'Ngân hàng TMCP Tiên Phong' },
  { bin: '970403', shortName: 'Sacombank', fullName: 'Ngân hàng TMCP Sài Gòn Thương Tín' },
  { bin: '970437', shortName: 'HDBank', fullName: 'Ngân hàng TMCP Phát triển TP.HCM' },
  { bin: '970441', shortName: 'VIB', fullName: 'Ngân hàng TMCP Quốc tế Việt Nam' },
  { bin: '970443', shortName: 'SHB', fullName: 'Ngân hàng TMCP Sài Gòn - Hà Nội' },
  { bin: '970448', shortName: 'OCB', fullName: 'Ngân hàng TMCP Phương Đông' },
  { bin: '970426', shortName: 'MSB', fullName: 'Ngân hàng TMCP Hàng Hải Việt Nam' },
  { bin: '970431', shortName: 'Eximbank', fullName: 'Ngân hàng TMCP Xuất Nhập khẩu VN' },
  { bin: '970449', shortName: 'LPBank', fullName: 'Ngân hàng TMCP Lộc Phát Việt Nam' },
];

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF) per EMVCo QR spec.
 */
function crc16CcittFalse(str: string): string {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Builds an official EMVCo / NAPAS 247 VietQR string completely locally (zero external API dependency).
 */
export function buildVietQrPayload(params: {
  bankBin: string;
  accountNo: string;
  amount?: number;
  addInfo?: string;
}): string {
  const bin = params.bankBin.replace(/\D/g, '').trim();
  const acc = params.accountNo.replace(/\s+/g, '').trim();
  const amount = Math.max(0, Math.round(params.amount || 0));
  const cleanInfo = params.addInfo ? sanitizeTransferText(params.addInfo, 50) : '';

  const bankOrg = tlv('00', bin) + tlv('01', acc);
  const merchantAccountInfo = tlv('00', 'A000000727') + tlv('01', bankOrg) + tlv('02', 'QRIBFTTA');

  let payload = '';
  payload += tlv('00', '01'); // Payload Format Indicator
  payload += tlv('01', amount > 0 ? '12' : '11'); // 12 = Dynamic QR, 11 = Static QR
  payload += tlv('38', merchantAccountInfo);
  payload += tlv('53', '704'); // VND
  if (amount > 0) {
    payload += tlv('54', String(amount));
  }
  payload += tlv('58', 'VN');
  if (cleanInfo) {
    payload += tlv('62', tlv('08', cleanInfo));
  }

  const withCrcPrefix = `${payload}6304`;
  return `${withCrcPrefix}${crc16CcittFalse(withCrcPrefix)}`;
}

/**
 * Renders a crisp, branded VietQR payment card PNG (data URL + Blob) via HTML5 Canvas
 * so collectors can share directly to Zalo via Web Share API or download/copy.
 */
export async function generateVietQrCardImage(params: {
  bankBin: string;
  bankShortName: string;
  accountNo: string;
  accountName: string;
  amount: number;
  addInfo: string;
  customerName: string;
  customerCode: string;
  periodLabel: string;
  companyName: string;
}): Promise<{ dataUrl: string; blob: Blob; payload: string }> {
  const payload = buildVietQrPayload({
    bankBin: params.bankBin,
    accountNo: params.accountNo,
    amount: params.amount,
    addInfo: params.addInfo,
  });

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, payload, {
    width: 440,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });

  const width = 620;
  const height = 840;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // White card background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Top header banner
  ctx.fillStyle = '#0f4c81';
  ctx.fillRect(0, 0, width, 118);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MÃ QR THANH TOÁN TIỀN ĐIỆN', width / 2, 48);

  ctx.fillStyle = '#bae6fd';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${params.companyName}  •  ${params.periodLabel}`, width / 2, 84);

  // Customer info strip
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(36, 136, width - 72, 68);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${params.customerName}  (${params.customerCode})`, width / 2, 168);
  ctx.fillStyle = '#475569';
  ctx.font = '500 16px system-ui, -apple-system, sans-serif';
  ctx.fillText('Quét bằng ứng dụng Ngân hàng hoặc Ví điện tử hỗ trợ VietQR', width / 2, 194);

  // QR Code frame
  const qrSize = 390;
  const qrX = (width - qrSize) / 2;
  const qrY = 220;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX - 10, qrY - 10, qrSize + 20, qrSize + 20);
  ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

  // Amount highlight
  ctx.fillStyle = '#dc2626';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText(formatVnd(params.amount), width / 2, 668);

  // Bank & Transfer details box
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(36, 690, width - 72, 122);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(36, 690, width - 72, 122);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#334155';
  ctx.font = '600 17px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Ngân hàng: ${params.bankShortName}`, 54, 722);
  ctx.fillText(`Số tài khoản: ${params.accountNo}`, 54, 748);
  ctx.fillText(`Chủ tài khoản: ${params.accountName}`, 54, 774);
  ctx.fillStyle = '#0f4c81';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Nội dung CK: ${sanitizeTransferText(params.addInfo, 50)}`, 54, 800);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không thể xuất ảnh QR'))), 'image/png');
  });

  return { dataUrl, blob, payload };
}
