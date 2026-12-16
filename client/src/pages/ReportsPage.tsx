import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { BillListItem, BillingPeriod, CollectorReconciliation, SafeUser } from '../types';
import { formatNumber, formatPeriodLabel, formatVnd } from '../utils/format';

interface Props {
  user: SafeUser;
  periods: BillingPeriod[];
  selectedPeriod: string;
  onOpenBillItem: (itemKey: string) => void;
}

export const ReportsPage: React.FC<Props> = ({
  user,
  periods,
  selectedPeriod,
  onOpenBillItem,
}) => {
  const isAdmin = user.role === 'ADMIN';
  const now = new Date();
  const [exportMode, setExportMode] = useState<'MONTH' | 'QUARTER'>('MONTH');
  const [exportYear, setExportYear] = useState(now.getFullYear());
  const [exportQuarter, setExportQuarter] = useState(Math.floor(now.getMonth() / 3) + 1);

  const [filterDate, setFilterDate] = useState('');
  const [collectors, setCollectors] = useState<CollectorReconciliation[]>([]);
  const [discrepancies, setDiscrepancies] = useState<BillListItem[]>([]);

  const loadReports = async () => {
    try {
      const rec = await api.getReconciliation(
        selectedPeriod || undefined,
        filterDate || undefined
      );
      setCollectors(rec.collectors);

      if (selectedPeriod) {
        const disc = await api.getDiscrepancies(selectedPeriod);
        setDiscrepancies(disc.items);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadReports();
  }, [selectedPeriod, filterDate]);

  const handleToggleResolve = async (item: BillListItem) => {
    if (!item.bill_id) return;
    await api.resolveDiscrepancyNote(item.period_code, item.bill_id, !item.note_resolved);
    await loadReports();
  };

  const exportUrl =
    exportMode === 'MONTH'
      ? `/api/reports/export?mode=MONTH&periodCode=${encodeURIComponent(selectedPeriod)}`
      : `/api/reports/export?mode=QUARTER&year=${exportYear}&quarter=${exportQuarter}`;

  const totalCash = collectors.reduce((acc, c) => acc + c.cash_total, 0);
  const totalTransfer = collectors.reduce((acc, c) => acc + c.transfer_total, 0);
  const totalGrand = collectors.reduce((acc, c) => acc + c.grand_total, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
          Báo cáo, Đối soát Quỹ & Xuất Excel
        </h1>
        <p className="text-sm text-slate-600">
          Đối soát tiền mặt / chuyển khoản theo từng nhân viên thu, xử lý ghi chú sai số chỉ số và xuất báo cáo Tháng / Quý.
        </p>
      </div>

      {/* Excel Export Card (Admin only) */}
      {isAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 font-bold text-lg text-slate-900">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
            Xuất file báo cáo Excel (.xlsx) theo Tháng / Quý
          </div>
          <p className="text-xs text-slate-600">
            File xuất bao gồm đầy đủ <b>10 cột gốc của kế toán</b> kết hợp các cột quản lý (<i>Loại hóa đơn, Nợ kỳ trước, Tổng phải thu, Thực thu Tiền mặt/CK, Dư nợ chuyển kỳ sau, Trạng thái thu, Ghi chú sai số</i>) và Sheet <b>Đối soát quỹ theo nhân viên</b>.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setExportMode('MONTH')}
                className={`px-4 py-2 rounded-lg text-sm font-bold ${
                  exportMode === 'MONTH' ? 'bg-white text-[#0f4c81] shadow-sm' : 'text-slate-600'
                }`}
              >
                Theo Tháng
              </button>
              <button
                type="button"
                onClick={() => setExportMode('QUARTER')}
                className={`px-4 py-2 rounded-lg text-sm font-bold ${
                  exportMode === 'QUARTER' ? 'bg-white text-[#0f4c81] shadow-sm' : 'text-slate-600'
                }`}
              >
                Theo Quý (Q1 - Q4)
              </button>
            </div>

            {exportMode === 'MONTH' ? (
              <div className="text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
                Kỳ đang chọn: <b>{selectedPeriod ? formatPeriodLabel(selectedPeriod) : 'Chưa chọn'}</b>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  value={exportQuarter}
                  onChange={(e) => setExportQuarter(Number(e.target.value))}
                  className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
                >
                  <option value={1}>Quý 1 (T1 - T3)</option>
                  <option value={2}>Quý 2 (T4 - T6)</option>
                  <option value={3}>Quý 3 (T7 - T9)</option>
                  <option value={4}>Quý 4 (T10 - T12)</option>
                </select>
                <input
                  type="number"
                  value={exportYear}
                  onChange={(e) => setExportYear(Number(e.target.value))}
                  className="w-24 rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                if (exportMode === 'MONTH' && !selectedPeriod) {
                  alert('Chưa có kỳ thu nào để xuất báo cáo');
                  return;
                }
                api
                  .downloadReportExcel({
                    mode: exportMode,
                    periodCode: selectedPeriod,
                    year: exportYear,
                    quarter: exportQuarter,
                  })
                  .catch((err) => alert(err?.message || 'Lỗi xuất báo cáo'));
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2.5 text-sm shadow-sm"
            >
              <Download className="w-4 h-4" />
              Tải xuống Excel (.xlsx)
            </button>
          </div>
        </div>
      )}

      {/* Collector Cash / Transfer Reconciliation */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-lg text-slate-900">
            <Users className="w-5 h-5 text-[#0f4c81]" />
            Đối soát thu tiền theo nhân viên {selectedPeriod ? `(${formatPeriodLabel(selectedPeriod)})` : ''}
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-500">Lọc theo ngày:</label>
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            />
            {filterDate && (
              <button
                onClick={() => setFilterDate('')}
                className="text-xs font-bold text-slate-500 hover:text-slate-800"
              >
                Xóa lọc
              </button>
            )}
          </div>
        </div>

        {collectors.length === 0 ? (
          <div className="text-sm text-slate-500 py-6 text-center">
            Chưa có giao dịch thu tiền nào trong khoảng lọc này.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-3 text-left">Nhân viên thu</th>
                  <th className="px-3 py-3 text-right">Số lượt thu</th>
                  <th className="px-3 py-3 text-right">Tiền mặt (Nộp quỹ)</th>
                  <th className="px-3 py-3 text-right">Chuyển khoản (QR)</th>
                  <th className="px-3 py-3 text-right">Tổng cộng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {collectors.map((c) => (
                  <tr key={c.user_id}>
                    <td className="px-3 py-3 font-bold text-slate-900">
                      {c.full_name} <span className="text-xs text-slate-400 font-normal">(@{c.username})</span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.payment_count}</td>
                    <td className="px-3 py-3 text-right font-bold text-emerald-700 tabular-nums">
                      {formatVnd(c.cash_total)}
                    </td>
                    <td className="px-3 py-3 text-right font-bold text-sky-700 tabular-nums">
                      {formatVnd(c.transfer_total)}
                    </td>
                    <td className="px-3 py-3 text-right font-extrabold text-slate-900 tabular-nums">
                      {formatVnd(c.grand_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-100 font-extrabold">
                <tr>
                  <td className="px-3 py-3">TỔNG CỘNG</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {collectors.reduce((s, c) => s + c.payment_count, 0)}
                  </td>
                  <td className="px-3 py-3 text-right text-emerald-800 tabular-nums">
                    {formatVnd(totalCash)}
                  </td>
                  <td className="px-3 py-3 text-right text-sky-800 tabular-nums">
                    {formatVnd(totalTransfer)}
                  </td>
                  <td className="px-3 py-3 text-right text-slate-900 tabular-nums">
                    {formatVnd(totalGrand)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Discrepancy Notes Review */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div className="flex items-center gap-2 font-bold text-lg text-slate-900">
          <AlertTriangle className="w-5 h-5 text-amber-600" />
          Danh sách Ghi chú sai số chỉ số điện ({discrepancies.length})
        </div>
        {discrepancies.length === 0 ? (
          <div className="text-sm text-slate-500 py-4 text-center">
            Không có ghi chú sai số nào trong kỳ này.
          </div>
        ) : (
          <div className="space-y-2.5">
            {discrepancies.map((item) => (
              <div
                key={item.item_key}
                className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold bg-slate-900 text-white px-2 py-0.5 rounded">
                      {item.customer_code}
                    </span>
                    <button
                      onClick={() => onOpenBillItem(item.item_key)}
                      className="font-bold text-slate-900 hover:text-[#0f4c81] hover:underline"
                    >
                      {item.customer_name}
                    </button>
                    <span className="text-xs text-slate-500">
                      CS: {formatNumber(item.old_index)} → {formatNumber(item.new_index)} ({item.consumption} kWh)
                    </span>
                  </div>
                  <p className="text-sm font-medium text-amber-950">{item.discrepancy_note}</p>
                  <p className="text-xs text-slate-500">
                    Ghi bởi {item.note_by_name} • {item.note_at}
                  </p>
                </div>

                {isAdmin && (
                  <button
                    onClick={() => handleToggleResolve(item)}
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border transition ${
                      item.note_resolved
                        ? 'bg-emerald-100 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-300 hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {item.note_resolved ? 'Đã đối soát xong' : 'Đánh dấu đã đối soát'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
