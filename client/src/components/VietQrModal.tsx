import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, QrCode, Share2, X } from 'lucide-react';
import { AppSettings, BillListItem } from '../types';
import { formatPeriodLabel, formatVnd } from '../utils/format';
import { generateVietQrCardImage } from '../utils/vietqr';
import {
  buildTransferContent,
  buildZaloMessage,
  copyTextReliable,
  tryNativeShareQr,
} from '../utils/zaloShare';

interface Props {
  item: BillListItem;
  settings: AppSettings;
  onClose: () => void;
  autoTriggerShare?: boolean;
}

export const VietQrModal: React.FC<Props> = ({
  item,
  settings,
  onClose,
  autoTriggerShare = false,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrBlob, setQrBlob] = useState<Blob | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusTip, setStatusTip] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const amountToPay = item.total_remaining > 0 ? item.total_remaining : item.total_due_initial;
  const transferInfo = buildTransferContent(item, settings);
  const zaloMessage = buildZaloMessage(item, settings);
  const qrFilename = `VietQR_${item.customer_code}_${item.period_code}.png`;

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoading(true);
        const copiedOk = await copyTextReliable(zaloMessage);
        if (mounted && copiedOk) {
          setCopied(true);
          setStatusTip('Đã tự động sao chép nội dung tin nhắn vào bộ nhớ tạm!');
        }

        const result = await generateVietQrCardImage({
          bankBin: settings.bank_bin,
          bankShortName: settings.bank_short_name,
          accountNo: settings.bank_account_no,
          accountName: settings.bank_account_name,
          amount: amountToPay,
          addInfo: transferInfo,
          customerName: item.customer_name,
          customerCode: item.customer_code,
          periodLabel: formatPeriodLabel(item.period_code),
          companyName: settings.company_name,
        });

        if (!mounted) return;
        setQrDataUrl(result.dataUrl);
        setQrBlob(result.blob);
        setLoading(false);

        if (autoTriggerShare) {
          const shareRes = await tryNativeShareQr(result.blob, qrFilename, zaloMessage);
          if (mounted && shareRes === 'SHARED') {
            setStatusTip('Đã mở bảng chia sẻ sang Zalo! Bạn chỉ cần chọn khách hàng và dán tin nhắn.');
          }
        }
      } catch (err: any) {
        if (mounted) {
          setStatusTip(err?.message || 'Lỗi tạo mã QR');
          setLoading(false);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, [item.item_key]);

  const handleCopy = async () => {
    const ok = await copyTextReliable(zaloMessage);
    setCopied(ok);
    setStatusTip(
      ok
        ? 'Đã sao chép tin nhắn! Mở Zalo, chọn khách hàng và bấm Dán (Paste).'
        : 'Trình duyệt chặn copy tự động — hãy bôi đen khung tin nhắn bên dưới để sao chép.'
    );
  };

  const handleShareZalo = async () => {
    await copyTextReliable(zaloMessage);
    setCopied(true);
    if (qrBlob) {
      const res = await tryNativeShareQr(qrBlob, qrFilename, zaloMessage);
      if (res === 'SHARED') {
        setStatusTip('Đã mở bảng chia sẻ! Chọn Zalo -> chọn khách hàng -> Dán nội dung & gửi.');
        return;
      }
      if (res === 'CANCELLED') return;
    }
    // Fallback on desktop / unsupported browsers: download QR & open Zalo
    handleDownloadQr();
    setStatusTip(
      'Thiết bị không hỗ trợ chia sẻ trực tiếp (hoặc đang chạy HTTP). Đã tải ảnh QR + sao chép tin nhắn — hãy mở Zalo và gửi cho khách!'
    );
    window.open('https://chat.zalo.me/', '_blank', 'noopener,noreferrer');
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = qrFilename;
    a.click();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 bg-[#0f4c81] text-white">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5" />
            <div>
              <h3 className="font-bold text-base leading-tight">Gửi Zalo & Mã VietQR</h3>
              <p className="text-xs text-sky-100">
                {item.customer_name} • {item.customer_code}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15 active:scale-95 transition"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 space-y-4">
          {statusTip && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm text-emerald-900 font-medium">
              {statusTip}
            </div>
          )}

          {/* QR Image Card */}
          <div className="flex flex-col items-center bg-slate-50 rounded-xl border border-slate-200 p-3">
            {loading ? (
              <div className="h-72 flex items-center justify-center text-slate-500 text-sm">
                Đang sinh mã VietQR chuẩn EMVCo...
              </div>
            ) : (
              <img
                src={qrDataUrl}
                alt="Mã VietQR thanh toán tiền điện"
                className="w-full max-w-[290px] rounded-lg shadow-sm border border-slate-200"
              />
            )}
            <div className="mt-2.5 text-center">
              <div className="text-xs text-slate-500">Số tiền trên mã QR</div>
              <div className="text-xl font-bold text-rose-600 tabular-nums">
                {formatVnd(amountToPay)}
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                {settings.bank_short_name} • {settings.bank_account_no} • ND: <b>{transferInfo}</b>
              </div>
            </div>
          </div>

          {/* Prepared Zalo Message */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Nội dung tin nhắn gửi khách (đã copy sẵn)
              </label>
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0f4c81] hover:underline"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Đã sao chép' : 'Sao chép lại'}
              </button>
            </div>
            <textarea
              readOnly
              value={zaloMessage}
              rows={6}
              onClick={(e) => (e.target as HTMLTextAreaElement).select()}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 text-sm text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-xs text-sky-900 space-y-1">
            <p className="font-bold">Hướng dẫn gửi nhanh 1 chạm:</p>
            <p>1. Bấm <b>Chia sẻ sang Zalo</b> (điện thoại) hoặc <b>Tải ảnh QR + Mở Zalo</b> (máy tính).</p>
            <p>2. Chọn đúng khách hàng trong danh bạ Zalo, bấm <b>Dán (Paste)</b> nội dung tin nhắn và gửi kèm ảnh QR.</p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-3.5 border-t border-slate-200 bg-slate-50 grid grid-cols-2 gap-2.5 safe-bottom">
          <button
            onClick={handleShareZalo}
            disabled={loading}
            className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-[#0068ff] hover:bg-[#0057d6] text-white font-bold py-3.5 px-4 text-base shadow-sm active:scale-[0.99] transition disabled:opacity-50"
          >
            <Share2 className="w-5 h-5" />
            Chia sẻ ảnh QR sang Zalo
          </button>
          <button
            onClick={handleCopy}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-semibold py-2.5 px-3 text-sm active:scale-[0.99]"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            Sao chép tin nhắn
          </button>
          <button
            onClick={handleDownloadQr}
            disabled={loading}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-semibold py-2.5 px-3 text-sm active:scale-[0.99]"
          >
            <Download className="w-4 h-4" />
            Tải ảnh QR
          </button>
          <a
            href="https://chat.zalo.me/"
            target="_blank"
            rel="noopener noreferrer"
            className="col-span-2 flex items-center justify-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#0068ff] py-1"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Mở Zalo Web / App thủ công
          </a>
        </div>
      </div>
    </div>
  );
};
