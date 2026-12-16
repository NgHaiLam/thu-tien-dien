import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  History,
  Lock,
  QrCode,
  RotateCcw,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AppSettings,
  BillListItem,
  PaymentMethod,
  PaymentRecord,
  SafeUser,
} from '../types';
import {
  billTypeLabel,
  formatNumber,
  formatPeriodLabel,
  formatVnd,
  parseCurrencyInput,
} from '../utils/format';
import { buildZaloMessage, copyTextReliable } from '../utils/zaloShare';
import { BillTypeBadge, StatusBadge } from '../components/StatusBadge';
import { VietQrModal } from '../components/VietQrModal';
import { DiscrepancyModal } from '../components/DiscrepancyModal';

interface Props {
  user: SafeUser;
  periodCode: string;
  itemKey: string;
  settings: AppSettings;
  onBack: () => void;
  onOpenSibling: (siblingKey: string) => void;
}

export const BillDetailPage: React.FC<Props> = ({
  user,
  periodCode,
  itemKey,
  settings,
  onBack,
  onOpenSibling,
}) => {
  const [item, setItem] = useState<BillListItem | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [siblings, setSiblings] = useState<BillListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Payment form state
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [submitting, setSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  // Modals
  const [showQrModal, setShowQrModal] = useState(false);
  const [autoShareQr, setAutoShareQr] = useState(false);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [copiedFallback, setCopiedFallback] = useState(false);

  // Void payment modal
  const [voidTarget, setVoidTarget] = useState<PaymentRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  const loadDetail = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getBillItem(periodCode, itemKey);
      setItem(res.item);
      setPayments(res.payments);
      setSiblings(res.siblingItems);
      setAmountInput(
        res.item.total_remaining > 0 ? formatNumber(res.item.total_remaining) : ''
      );
    } catch (err: any) {
      setError(err?.message || 'Không thể tải thông tin hóa đơn');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [periodCode, itemKey]);

  const handleConfirmPayment = async () => {
    if (!item) return;
    const numericAmount = parseCurrencyInput(amountInput);
    if (numericAmount <= 0) {
      alert('Vui lòng nhập số tiền thực nhận lớn hơn 0');
      return;
    }

    setSubmitting(true);
    setToastMsg('');
    try {
      const res = await api.recordPayment(periodCode, {
        customer_code: item.customer_code,
        bill_id: item.bill_id,
        amount_received: numericAmount,
        method,
      });
      setItem(res.billItem);
      setPayments(res.payments);
      setAmountInput(
        res.billItem.total_remaining > 0 ? formatNumber(res.billItem.total_remaining) : ''
      );
      setToastMsg(res.confirmationMessage);
    } catch (err: any) {
      alert(err?.message || 'Lỗi xác nhận thu tiền');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveNote = async (note: string) => {
    if (!item || item.bill_id === null) return;
    const res = await api.saveDiscrepancyNote(periodCode, item.bill_id, note);
    setItem(res.item);
    setToastMsg('Đã lưu ghi chú sai số chỉ số điện để kế toán đối soát.');
  };

  const handleCopyFallback = async () => {
    if (!item) return;
    const msg = buildZaloMessage(item, settings);
    const ok = await copyTextReliable(msg);
    setCopiedFallback(ok);
    setTimeout(() => setCopiedFallback(false), 2500);
  };

  const handleVoidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setVoiding(true);
    try {
      await api.voidPayment(voidTarget.id, voidReason);
      setVoidTarget(null);
      setVoidReason('');
      await loadDetail();
      setToastMsg('Đã hủy phiếu thu và cập nhật lại công nợ.');
    } catch (err: any) {
      alert(err?.message || 'Không thể hủy phiếu thu');
    } finally {
      setVoiding(false);
    }
  };

  if (loading) {
    return <div className="py-16 text-center text-slate-500">Đang tải chi tiết hóa đơn...</div>;
  }

  if (error || !item) {
    return (
      <div className="bg-white rounded-2xl p-6 text-center space-y-3 border border-slate-200">
        <div className="text-rose-600 font-semibold">{error || 'Không tìm thấy hóa đơn'}</div>
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 text-white px-4 py-2 text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" /> Quay lại danh sách
        </button>
      </div>
    );
  }

  const isClosed = item.period_status === 'CLOSED';
  const numericInput = parseCurrencyInput(amountInput);

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-44">
      {/* Top Back Bar */}
      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0f4c81] hover:underline py-1"
        >
          <ArrowLeft className="w-4 h-4" /> Quay lại danh sách
        </button>
        <span className="text-xs font-semibold text-slate-500">
          {formatPeriodLabel(item.period_code)}
          {isClosed && ' • ĐÃ CHỐT SỔ'}
        </span>
      </div>

      {/* Toast Confirmation Banner */}
      {toastMsg && (
        <div className="rounded-2xl bg-emerald-600 text-white px-4 py-3.5 shadow-lg flex items-start gap-2.5 animate-pulse">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="text-sm font-bold leading-snug">{toastMsg}</div>
        </div>
      )}

      {/* 1. Customer Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-extrabold bg-slate-900 text-white px-2.5 py-0.5 rounded-lg">
              {item.customer_code}
            </span>
            <BillTypeBadge type={item.bill_type} />
          </div>
          <StatusBadge status={item.status} size="md" />
        </div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-2.5">
          {item.customer_name}
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">{item.address || 'Chưa có địa chỉ'}</p>

        {/* Sibling Bill Notice (when customer has BOTH Sinh hoạt and Kinh doanh) */}
        {siblings.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">Khách có thêm hóa đơn:</span>
            {siblings.map((sib) => (
              <button
                key={sib.item_key}
                onClick={() => onOpenSibling(sib.item_key)}
                className="inline-flex items-center gap-1.5 text-xs font-bold bg-sky-50 hover:bg-sky-100 text-[#0f4c81] border border-sky-200 rounded-lg px-2.5 py-1"
              >
                {billTypeLabel(sib.bill_type)} ({formatVnd(sib.total_remaining)})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 2. Meter Readings Block (STRICTLY READ-ONLY) */}
      {item.kind === 'BILL' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <Lock className="w-3.5 h-3.5" />
              Chỉ số điện (Chỉ đọc từ kế toán)
            </div>
            {item.bill_id !== null && (
              <button
                onClick={() => setShowNoteModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold px-3 py-1.5 active:scale-95 transition"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                {item.discrepancy_note ? 'Sửa ghi chú sai số' : 'Ghi chú sai số'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-xs text-slate-500 font-medium">Chỉ số đầu</div>
              <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">
                {formatNumber(item.old_index)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-xs text-slate-500 font-medium">Chỉ số cuối</div>
              <div className="text-lg sm:text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">
                {formatNumber(item.new_index)}
              </div>
            </div>
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3">
              <div className="text-xs text-sky-700 font-semibold">Điện TT</div>
              <div className="text-lg sm:text-xl font-extrabold text-[#0f4c81] mt-0.5 tabular-nums">
                {formatNumber(item.consumption)} <span className="text-xs font-bold">kWh</span>
              </div>
            </div>
          </div>

          <div className="flex justify-between text-xs text-slate-500 px-1">
            <span>Tiền điện: <b className="text-slate-700">{formatVnd(item.base_amount)}</b></span>
            <span>Thuế VAT: <b className="text-slate-700">{formatVnd(item.tax_amount)}</b></span>
          </div>

          {item.discrepancy_note && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-950">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-xs uppercase text-amber-800 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" /> Ghi chú sai số hiện trường
                </span>
                {item.note_resolved && (
                  <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                    Kế toán đã đối soát
                  </span>
                )}
              </div>
              <p className="mt-1 font-medium">{item.discrepancy_note}</p>
              {item.note_by_name && (
                <p className="text-[11px] text-amber-700 mt-1">
                  Ghi bởi {item.note_by_name} • {item.note_at}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. Debt & Amount Breakdown Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
          Chi tiết công nợ & số tiền thanh toán
        </div>

        <div className="space-y-2 text-sm sm:text-base">
          {item.kind === 'BILL' && (
            <div className="flex justify-between items-center">
              <span className="text-slate-600">Tiền điện tháng này (PT)</span>
              <span className="font-bold text-slate-900 tabular-nums">
                {formatVnd(item.amount_due)}
              </span>
            </div>
          )}

          {item.opening_debt_shown > 0 && (
            <div className="flex justify-between items-center">
              <span className="text-rose-700 font-medium">Nợ tháng trước chuyển sang</span>
              <span className="font-bold text-rose-600 tabular-nums">
                +{formatVnd(item.opening_debt_shown)}
              </span>
            </div>
          )}

          {item.old_debt_attached_elsewhere && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600">
              Khách hàng có nợ cũ ({formatVnd(item.opening_debt_total)}) nhưng đã được gộp hiển thị
              duy nhất tại hóa đơn <b>{item.attached_other_bill_type === 'SINH_HOAT' ? 'Sinh hoạt' : 'Kinh doanh'}</b> để tránh thu trùng.
            </div>
          )}

          {item.opening_credit_shown > 0 && (
            <div className="flex justify-between items-center rounded-xl bg-sky-50 border border-sky-200 px-3 py-2">
              <span className="text-sky-800 font-semibold text-sm">
                Khấu trừ tiền trả thừa kỳ trước
              </span>
              <span className="font-bold text-sky-700 tabular-nums">
                -{formatVnd(item.opening_credit_shown)}
              </span>
            </div>
          )}

          {item.total_paid_on_item > 0 && (
            <div className="flex justify-between items-center text-emerald-700">
              <span className="font-medium">Đã thực thu trong kỳ</span>
              <span className="font-bold tabular-nums">
                -{formatVnd(item.total_paid_on_item)}
              </span>
            </div>
          )}

          <div className="pt-2.5 border-t-2 border-dashed border-slate-200 flex justify-between items-baseline">
            <span className="font-extrabold text-slate-900 text-base">
              {item.status === 'PAID' ? 'CÒN PHẢI THU' : 'TỔNG CẦN THANH TOÁN'}
            </span>
            <span
              className={`text-2xl sm:text-3xl font-black tabular-nums ${
                item.total_remaining > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            >
              {formatVnd(item.total_remaining)}
            </span>
          </div>
        </div>

        {/* Sub-status banners per spec */}
        {item.old_debt_paid_off && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm font-bold text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Đã thanh toán hết nợ tháng trước
          </div>
        )}

        {item.closing_debt_customer < 0 && (
          <div className="rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 text-sm font-semibold text-sky-900">
            Khách đang có số dư trả thừa <b>{formatVnd(Math.abs(item.closing_debt_customer))}</b> — sẽ
            tự động khấu trừ vào hóa đơn kỳ tiếp theo.
          </div>
        )}
      </div>

      {/* 4. Zalo & VietQR 1-Tap Block */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2.5">
        <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
          Gửi thông báo & Mã VietQR qua Zalo (Thủ công 1 chạm)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            onClick={() => {
              setAutoShareQr(true);
              setShowQrModal(true);
            }}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#0068ff] hover:bg-[#0055d4] text-white font-bold py-3.5 px-4 text-base shadow-sm active:scale-[0.99] transition"
          >
            <QrCode className="w-5 h-5" />
            Chuẩn bị gửi Zalo + QR
          </button>
          <button
            onClick={handleCopyFallback}
            className="flex items-center justify-center gap-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-3.5 px-4 text-sm active:scale-[0.99] transition"
          >
            {copiedFallback ? (
              <>
                <Check className="w-4 h-4 text-emerald-600" /> Đã sao chép tin nhắn!
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" /> Sao chép tin nhắn (Dự phòng)
              </>
            )}
          </button>
        </div>
      </div>

      {/* 5. Payment History & Void / Undo */}
      {payments.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            <History className="w-4 h-4" />
            Lịch sử giao dịch thu ({payments.length})
          </div>
          <div className="space-y-2.5">
            {payments.map((p) => (
              <div
                key={p.id}
                className={`rounded-xl border p-3 text-sm ${
                  p.is_voided
                    ? 'bg-slate-50 border-slate-200 opacity-65'
                    : 'bg-emerald-50/40 border-emerald-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-slate-900 tabular-nums">
                      {formatVnd(p.total_received)}
                      <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                        {p.method === 'TRANSFER' ? 'Chuyển khoản' : 'Tiền mặt'}
                      </span>
                      {p.is_voided === 1 && (
                        <span className="ml-2 text-xs font-bold text-rose-600">ĐÃ HỦY</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      Thu bởi <b>{p.collector_name}</b> • {p.collected_at}
                    </div>
                    {!p.is_voided && (
                      <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3">
                        {p.applied_to_old_debt > 0 && (
                          <span>Trừ nợ cũ: <b>{formatVnd(p.applied_to_old_debt)}</b></span>
                        )}
                        {p.applied_to_current > 0 && (
                          <span>Trừ tháng này: <b>{formatVnd(p.applied_to_current)}</b></span>
                        )}
                        {p.overpayment_credit > 0 && (
                          <span className="text-sky-700">
                            Trả thừa chuyển kỳ sau: <b>{formatVnd(p.overpayment_credit)}</b>
                          </span>
                        )}
                      </div>
                    )}
                    {p.is_voided === 1 && (
                      <div className="text-xs text-rose-700 mt-1">
                        Lý do hủy: {p.void_reason} ({p.voided_by_name} • {p.voided_at})
                      </div>
                    )}
                  </div>

                  {!p.is_voided && !isClosed && (user.role === 'ADMIN' || p.collected_by === user.id) && (
                    <button
                      onClick={() => setVoidTarget(p)}
                      className="shrink-0 inline-flex items-center gap-1 text-xs font-bold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Hoàn tác
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. Sticky Footer Payment Confirmation Bar */}
      {!isClosed && (
        <div className="fixed bottom-16 md:bottom-0 inset-x-0 z-20 bg-white border-t-2 border-slate-200 shadow-[0_-8px_24px_rgba(15,23,42,0.1)] p-3.5 safe-bottom">
          <div className="max-w-2xl mx-auto space-y-2.5">
            {/* Method Toggle + Quick Fill */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setMethod('CASH')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition ${
                    method === 'CASH'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <Banknote className="w-4 h-4 text-emerald-600" />
                  Tiền mặt
                </button>
                <button
                  type="button"
                  onClick={() => setMethod('TRANSFER')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition ${
                    method === 'TRANSFER'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  <CreditCard className="w-4 h-4 text-sky-600" />
                  Chuyển khoản
                </button>
              </div>

              {item.total_remaining > 0 && numericInput !== item.total_remaining && (
                <button
                  type="button"
                  onClick={() => setAmountInput(formatNumber(item.total_remaining))}
                  className="text-xs font-bold text-[#0f4c81] hover:underline"
                >
                  Điền đủ {formatVnd(item.total_remaining)}
                </button>
              )}
            </div>

            {/* Amount Input & Confirm Button */}
            <div className="flex gap-2.5">
              <div className="relative flex-1">
                <input
                  type="text"
                  inputMode="numeric"
                  value={amountInput}
                  onChange={(e) => {
                    const num = parseCurrencyInput(e.target.value);
                    setAmountInput(num > 0 ? formatNumber(num) : '');
                  }}
                  placeholder="Số tiền thực nhận..."
                  className="w-full rounded-xl border-2 border-slate-300 focus:border-[#0f4c81] px-3.5 py-3 pr-10 text-lg font-extrabold text-slate-900 tabular-nums focus:outline-none"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">
                  đ
                </span>
              </div>
              <button
                type="button"
                disabled={submitting || numericInput <= 0}
                onClick={handleConfirmPayment}
                className="shrink-0 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold px-5 py-3 text-base shadow-md active:scale-[0.98] transition disabled:opacity-45"
              >
                <CheckCircle2 className="w-5 h-5" />
                {submitting ? 'Đang lưu...' : 'Đã thu thành công'}
              </button>
            </div>

            {item.total_remaining > 0 && numericInput > 0 && numericInput < item.total_remaining && (
              <div className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5 font-medium">
                Thu thiếu <b>{formatVnd(item.total_remaining - numericInput)}</b>: hệ thống sẽ ưu tiên
                trừ hết nợ tháng trước, phần còn thiếu chuyển dư nợ kỳ sau.
              </div>
            )}
            {numericInput > item.total_remaining && item.total_remaining >= 0 && (
              <div className="text-xs text-sky-800 bg-sky-50 rounded-lg px-2.5 py-1.5 font-medium">
                Khách trả thừa <b>{formatVnd(numericInput - item.total_remaining)}</b>: hệ thống sẽ tự
                động khấu trừ vào kỳ thu tiếp theo.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {showQrModal && (
        <VietQrModal
          item={item}
          settings={settings}
          autoTriggerShare={autoShareQr}
          onClose={() => setShowQrModal(false)}
        />
      )}

      {showNoteModal && (
        <DiscrepancyModal
          item={item}
          onSave={handleSaveNote}
          onClose={() => setShowNoteModal(false)}
        />
      )}

      {/* Void Payment Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleVoidSubmit}
            className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-lg font-bold text-rose-700">Xác nhận hoàn tác / hủy phiếu thu</h3>
            <p className="text-sm text-slate-600">
              Hủy phiếu thu <b>{formatVnd(voidTarget.total_received)}</b> ({voidTarget.collected_at}).
              Hệ thống sẽ lưu lại nhật ký kiểm toán và tính lại công nợ.
            </p>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Lý do hủy (bắt buộc)
              </label>
              <input
                type="text"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="VD: Tích nhầm hộ kế bên / nhập nhầm số tiền..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                autoFocus
              />
            </div>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setVoidTarget(null);
                  setVoidReason('');
                }}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 font-semibold text-slate-700"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={voiding}
                className="flex-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold py-2.5"
              >
                {voiding ? 'Đang hủy...' : 'Xác nhận hủy'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
