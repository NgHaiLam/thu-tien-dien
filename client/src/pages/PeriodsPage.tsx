import React, { useState } from 'react';
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Sparkles,
  Unlock,
  Upload,
  WalletCards,
} from 'lucide-react';
import { api } from '../api/client';
import { BillType, BillingPeriod, ExcelPreviewResponse } from '../types';
import { formatPeriodLabel, formatVnd } from '../utils/format';

interface Props {
  periods: BillingPeriod[];
  selectedPeriod: string;
  onSelectPeriod: (code: string) => void;
  onRefreshPeriods: (selectCode?: string) => Promise<void>;
}

export const PeriodsPage: React.FC<Props> = ({
  periods,
  selectedPeriod,
  onSelectPeriod,
  onRefreshPeriods,
}) => {
  const now = new Date();
  const defaultNewCode = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [newPeriodCode, setNewPeriodCode] = useState(defaultNewCode);
  const [creatingPeriod, setCreatingPeriod] = useState(false);

  // Import Excel state
  const [billType, setBillType] = useState<BillType>('SINH_HOAT');
  const [preview, setPreview] = useState<ExcelPreviewResponse | null>(null);
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [importResult, setImportResult] = useState<string>('');

  // Opening debt manual entry
  const [debtCode, setDebtCode] = useState('');
  const [debtName, setDebtName] = useState('');
  const [debtAddr, setDebtAddr] = useState('');
  const [debtAmount, setDebtAmount] = useState('');
  const [savingDebt, setSavingDebt] = useState(false);

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const activePeriod = periods.find((p) => p.code === selectedPeriod);
  const isClosed = activePeriod?.status === 'CLOSED';

  const handleCreatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    setCreatingPeriod(true);
    try {
      const res = await api.createPeriod(newPeriodCode);
      setStatusMsg(
        `Đã tạo kỳ thu ${formatPeriodLabel(res.period.code)}` +
          (res.carriedOverCount > 0
            ? ` và tự động chuyển ${res.carriedOverCount} công nợ/trả thừa từ kỳ trước sang.`
            : '.')
      );
      await onRefreshPeriods(res.period.code);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi tạo kỳ thu');
    } finally {
      setCreatingPeriod(false);
    }
  };

  const handleCloseToggle = async (period: BillingPeriod) => {
    const confirmText =
      period.status === 'OPEN'
        ? `Chốt sổ kỳ ${formatPeriodLabel(period.code)}? Nhân viên sẽ không thể thu tiền thêm vào kỳ này và dư nợ sẽ được chốt để chuyển sang kỳ sau.`
        : `Mở lại kỳ ${formatPeriodLabel(period.code)} để chỉnh sửa?`;
    if (!window.confirm(confirmText)) return;

    setErrorMsg('');
    setStatusMsg('');
    try {
      if (period.status === 'OPEN') {
        await api.closePeriod(period.code);
        setStatusMsg(`Đã chốt sổ kỳ ${formatPeriodLabel(period.code)} thành công.`);
      } else {
        await api.reopenPeriod(period.code);
        setStatusMsg(`Đã mở lại kỳ ${formatPeriodLabel(period.code)}.`);
      }
      await onRefreshPeriods(period.code);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi cập nhật trạng thái kỳ');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedPeriod) return;
    setErrorMsg('');
    setImportResult('');
    setPreview(null);
    setUploading(true);
    try {
      const res = await api.previewExcel(selectedPeriod, billType, file);
      setPreview(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể đọc file Excel');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleCommitImport = async () => {
    if (!preview || !selectedPeriod) return;
    setCommitting(true);
    setErrorMsg('');
    try {
      const res = await api.commitExcel(selectedPeriod, preview.billType, preview.validRows);
      setImportResult(
        `Nhập thành công: Thêm mới ${res.inserted} hóa đơn, Cập nhật ${res.updated} hóa đơn` +
          (res.skippedPaid > 0
            ? `, Bỏ qua ${res.skippedPaid} hóa đơn đã thu tiền để bảo vệ dữ liệu.`
            : '.')
      );
      setPreview(null);
      await onRefreshPeriods(selectedPeriod);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi lưu dữ liệu Excel');
    } finally {
      setCommitting(false);
    }
  };

  const handleSaveOpeningDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeriod) return;
    setSavingDebt(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await api.setOpeningDebt(selectedPeriod, {
        customer_code: debtCode,
        full_name: debtName || undefined,
        address: debtAddr || undefined,
        opening_debt: Number(debtAmount),
      });
      setStatusMsg(`Đã cập nhật công nợ đầu kỳ cho Mã KH ${debtCode}.`);
      setDebtCode('');
      setDebtName('');
      setDebtAddr('');
      setDebtAmount('');
      await onRefreshPeriods(selectedPeriod);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể lưu công nợ đầu kỳ');
    } finally {
      setSavingDebt(false);
    }
  };

  const handleSeedDemo = async () => {
    setErrorMsg('');
    try {
      const res = await api.seedDemo(newPeriodCode || undefined);
      setStatusMsg(`Đã nạp dữ liệu mẫu hoàn chỉnh cho kỳ ${formatPeriodLabel(res.periodCode)}!`);
      await onRefreshPeriods(res.periodCode);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi nạp dữ liệu mẫu');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
            Quản lý Kỳ thu & Nhập Excel 10 cột
          </h1>
          <p className="text-sm text-slate-600">
            Giữ nguyên 10 cột chuẩn kế toán • Tự động nhận diện tiêu đề, gộp nợ Sinh hoạt/Kinh doanh và chuyển nợ cuối kỳ.
          </p>
        </div>
        <button
          onClick={handleSeedDemo}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold px-4 py-2.5 text-sm shadow-sm"
        >
          <Sparkles className="w-4 h-4" /> Nạp dữ liệu mẫu (Demo)
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          {statusMsg}
        </div>
      )}
      {importResult && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          {importResult}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          {errorMsg}
        </div>
      )}

      {/* Row 1: Period Management */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <form
          onSubmit={handleCreatePeriod}
          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <CalendarPlus className="w-5 h-5 text-[#0f4c81]" />
            Tạo kỳ thu mới
          </div>
          <p className="text-xs text-slate-500">
            Khi tạo kỳ mới, dư nợ hoặc số dư trả thừa cuối kỳ trước sẽ tự động chuyển sang làm <b>Nợ kỳ trước</b>.
          </p>
          <div className="flex gap-2">
            <input
              type="month"
              value={newPeriodCode}
              onChange={(e) => setNewPeriodCode(e.target.value)}
              required
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#0f4c81]"
            />
            <button
              type="submit"
              disabled={creatingPeriod}
              className="rounded-xl bg-[#0f4c81] hover:bg-[#0b3b64] text-white font-bold px-4 py-2.5 text-sm disabled:opacity-50"
            >
              {creatingPeriod ? '...' : 'Tạo kỳ'}
            </button>
          </div>
        </form>

        {/* Period List */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="font-bold text-slate-900">Danh sách các kỳ thu</div>
          {periods.length === 0 ? (
            <div className="text-sm text-slate-500 py-4">Chưa có kỳ thu nào.</div>
          ) : (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {periods.map((p) => (
                <div
                  key={p.code}
                  onClick={() => onSelectPeriod(p.code)}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 cursor-pointer transition ${
                    p.code === selectedPeriod
                      ? 'bg-sky-50 border-[#0f4c81]'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{formatPeriodLabel(p.code)}</span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          p.status === 'CLOSED'
                            ? 'bg-slate-200 text-slate-700'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {p.status === 'CLOSED' ? 'Đã chốt sổ' : 'Đang mở thu'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {p.summary.total_items} hóa đơn • Đã thu{' '}
                      <b className="text-emerald-700">{formatVnd(p.summary.total_collected)}</b> /{' '}
                      {formatVnd(p.summary.total_due)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseToggle(p);
                    }}
                    className={`inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg border ${
                      p.status === 'OPEN'
                        ? 'border-slate-300 bg-white hover:bg-slate-100 text-slate-800'
                        : 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                    }`}
                  >
                    {p.status === 'OPEN' ? (
                      <>
                        <Lock className="w-3.5 h-3.5" /> Chốt kỳ
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3.5 h-3.5" /> Mở lại
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Excel 10-Column Importer */}
      {selectedPeriod && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
              <h2 className="font-bold text-lg text-slate-900">
                Nhập Excel 10 cột chuẩn cho {formatPeriodLabel(selectedPeriod)}
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => api.downloadSampleExcel('SINH_HOAT').catch((e) => alert(e.message))}
                className="inline-flex items-center gap-1.5 text-xs font-bold bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-lg px-3 py-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Tải mẫu Sinh hoạt
              </button>
              <button
                type="button"
                onClick={() => api.downloadSampleExcel('KINH_DOANH').catch((e) => alert(e.message))}
                className="inline-flex items-center gap-1.5 text-xs font-bold bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-lg px-3 py-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Tải mẫu Kinh doanh
              </button>
            </div>
          </div>

          <div className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-200">
            <b>Cấu trúc 10 cột chuẩn (không cần thêm cột SĐT):</b>{' '}
            <span className="font-mono text-slate-800">
              1. STT | 2. Mã KH | 3. Tên Khách Hàng | 4. Địa Chỉ | 5. Chỉ số đầu | 6. Chỉ số cuối | 7. Điện TT | 8. Tiền | 9. Tiền thuế | 10. PT
            </span>
          </div>

          {isClosed ? (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900 font-medium">
              Kỳ thu {formatPeriodLabel(selectedPeriod)} đã chốt sổ. Vui lòng mở lại kỳ hoặc chọn kỳ đang mở để nhập file Excel.
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              <div className="inline-flex rounded-xl bg-slate-100 p-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setBillType('SINH_HOAT');
                    setPreview(null);
                  }}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition ${
                    billType === 'SINH_HOAT'
                      ? 'bg-white text-sky-800 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Hóa đơn Sinh hoạt
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBillType('KINH_DOANH');
                    setPreview(null);
                  }}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition ${
                    billType === 'KINH_DOANH'
                      ? 'bg-white text-purple-800 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Hóa đơn Kinh doanh
                </button>
              </div>

              <label className="flex-1 flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-sky-300 bg-sky-50/50 hover:bg-sky-50 px-4 py-3 cursor-pointer text-sm font-bold text-[#0f4c81] transition">
                <Upload className="w-5 h-5" />
                <span>
                  {uploading
                    ? 'Đang phân tích file Excel...'
                    : `Chọn file Excel ${billType === 'SINH_HOAT' ? 'Sinh hoạt' : 'Kinh doanh'} (.xlsx / .xls)`}
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {/* Excel Preview Table */}
          {preview && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-sky-50 border border-sky-200 rounded-xl p-3.5">
                <div className="text-sm space-y-1">
                  <div className="font-bold text-slate-900">
                    Xem trước file ({preview.billType === 'SINH_HOAT' ? 'Sinh hoạt' : 'Kinh doanh'}) — Nhận diện tiêu đề tại dòng {preview.detectedHeaderRow}
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs text-slate-700">
                    <span>Hợp lệ: <b className="text-emerald-700">{preview.validRows.length}</b></span>
                    <span>Thêm mới: <b>{preview.dbImpact.willInsert}</b></span>
                    <span>Cập nhật: <b>{preview.dbImpact.willUpdate}</b></span>
                    {preview.dbImpact.willSkipPaid > 0 && (
                      <span className="text-amber-800 font-bold">
                        Khóa bỏ qua (đã thu): {preview.dbImpact.willSkipPaid}
                      </span>
                    )}
                    <span>Tổng PT: <b className="text-rose-600">{formatVnd(preview.summary.totalAmountDue)}</b></span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setPreview(null)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                  >
                    Hủy
                  </button>
                  <button
                    onClick={handleCommitImport}
                    disabled={committing || preview.validRows.length === 0}
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2 text-sm shadow-sm disabled:opacity-50"
                  >
                    {committing ? 'Đang lưu...' : `Xác nhận nhập ${preview.validRows.length} hóa đơn`}
                  </button>
                </div>
              </div>

              {preview.errors.length > 0 && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-1">
                  <div className="font-bold">Dòng lỗi ({preview.errors.length}) sẽ bị bỏ qua:</div>
                  {preview.errors.slice(0, 5).map((err, i) => (
                    <div key={i}>• Dòng {err.rowNumber}: {err.message}</div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 sticky top-0 text-slate-700">
                    <tr>
                      <th className="px-2 py-2 text-left">STT</th>
                      <th className="px-2 py-2 text-left">Mã KH</th>
                      <th className="px-2 py-2 text-left">Tên Khách Hàng</th>
                      <th className="px-2 py-2 text-left">Địa Chỉ</th>
                      <th className="px-2 py-2 text-right">CS Đầu</th>
                      <th className="px-2 py-2 text-right">CS Cuối</th>
                      <th className="px-2 py-2 text-right">Điện TT</th>
                      <th className="px-2 py-2 text-right">Tiền</th>
                      <th className="px-2 py-2 text-right">Thuế</th>
                      <th className="px-2 py-2 text-right">PT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.validRows.slice(0, 50).map((r, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="px-2 py-1.5">{r.stt}</td>
                        <td className="px-2 py-1.5 font-mono font-bold">{r.customer_code}</td>
                        <td className="px-2 py-1.5 font-semibold">{r.customer_name}</td>
                        <td className="px-2 py-1.5 text-slate-500">{r.address}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{r.old_index}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{r.new_index}</td>
                        <td className="px-2 py-1.5 text-right font-bold tabular-nums">{r.consumption}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{formatVnd(r.base_amount)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{formatVnd(r.tax_amount)}</td>
                        <td className="px-2 py-1.5 text-right font-bold text-[#0f4c81] tabular-nums">
                          {formatVnd(r.amount_due)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Row 3: Manual Opening Debt Setup (for first month or adjustments) */}
      {selectedPeriod && !isClosed && (
        <form
          onSubmit={handleSaveOpeningDebt}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <WalletCards className="w-5 h-5 text-amber-600" />
            Nhập / Điều chỉnh Công nợ đầu kỳ (Kỳ {formatPeriodLabel(selectedPeriod)})
          </div>
          <p className="text-xs text-slate-500">
            Dùng cho tháng đầu tiên đưa ứng dụng vào chạy hoặc điều chỉnh số dư chuyển kỳ. Nhập <b>số dương</b> cho Nợ tháng trước, nhập <b>số âm</b> (VD: <span className="font-mono">-50000</span>) cho Khách trả thừa tháng trước.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input
              type="text"
              required
              value={debtCode}
              onChange={(e) => setDebtCode(e.target.value)}
              placeholder="Mã KH (VD: 00101)"
              className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            />
            <input
              type="text"
              value={debtName}
              onChange={(e) => setDebtName(e.target.value)}
              placeholder="Tên KH (nếu KH mới)"
              className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            />
            <input
              type="text"
              value={debtAddr}
              onChange={(e) => setDebtAddr(e.target.value)}
              placeholder="Địa chỉ (tùy chọn)"
              className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            />
            <input
              type="number"
              required
              value={debtAmount}
              onChange={(e) => setDebtAmount(e.target.value)}
              placeholder="Số tiền VNĐ (+ nợ / - thừa)"
              className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold"
            />
            <button
              type="submit"
              disabled={savingDebt}
              className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold px-4 py-2.5 text-sm disabled:opacity-50"
            >
              {savingDebt ? 'Đang lưu...' : 'Cập nhật nợ đầu kỳ'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
