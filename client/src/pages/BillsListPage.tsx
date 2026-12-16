import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  Search,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import { api } from '../api/client';
import { BillListItem, PeriodSummary, SafeUser } from '../types';
import { formatPeriodLabel, formatVnd } from '../utils/format';
import { BillTypeBadge, StatusBadge } from '../components/StatusBadge';

interface Props {
  user: SafeUser;
  periodCode: string;
  onOpenItem: (itemKey: string) => void;
  onGoToPeriods: () => void;
  onDemoSeeded: (newPeriodCode: string) => void;
}

export const BillsListPage: React.FC<Props> = ({
  user,
  periodCode,
  onOpenItem,
  onGoToPeriods,
  onDemoSeeded,
}) => {
  const [items, setItems] = useState<BillListItem[]>([]);
  const [summary, setSummary] = useState<PeriodSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [billType, setBillType] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [seeding, setSeeding] = useState(false);

  const loadData = async () => {
    if (!periodCode) return;
    setLoading(true);
    try {
      const res = await api.listBills(periodCode, {
        search: search.trim() || undefined,
        billType,
        status: statusFilter,
      });
      setItems(res.items);
      setSummary(res.summary);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 120);
    return () => clearTimeout(timer);
  }, [periodCode, search, billType, statusFilter]);

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      const res = await api.seedDemo();
      onDemoSeeded(res.periodCode);
    } catch (err: any) {
      alert(err?.message || 'Không thể nạp dữ liệu mẫu');
    } finally {
      setSeeding(false);
    }
  };

  const progressPct = useMemo(() => {
    if (!summary || summary.total_due <= 0) return 0;
    return Math.min(100, Math.round((summary.total_collected / summary.total_due) * 100));
  }, [summary]);

  if (!periodCode) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center max-w-lg mx-auto mt-8 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-sky-100 text-[#0f4c81] flex items-center justify-center mx-auto mb-4">
          <FileSpreadsheet className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">Chưa có kỳ thu tiền điện nào</h2>
        <p className="text-slate-600 text-sm mt-2">
          {user.role === 'ADMIN'
            ? 'Hãy tạo kỳ thu mới và nhập file Excel 10 cột của kế toán, hoặc nạp nhanh 1 kỳ dữ liệu mẫu để trải nghiệm toàn bộ tính năng.'
            : 'Vui lòng chờ Kế toán tạo kỳ thu và tải lên danh sách hóa đơn tháng này.'}
        </p>
        {user.role === 'ADMIN' && (
          <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
            <button
              onClick={handleSeedDemo}
              disabled={seeding}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0f4c81] hover:bg-[#0b3b64] text-white font-bold px-5 py-3 shadow-sm disabled:opacity-50"
            >
              <Sparkles className="w-5 h-5" />
              {seeding ? 'Đang tạo dữ liệu mẫu...' : 'Nạp nhanh 1 kỳ dữ liệu mẫu'}
            </button>
            <button
              onClick={onGoToPeriods}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold px-5 py-3"
            >
              Tạo kỳ & Nhập Excel ngay
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
              <span>Tổng phải thu</span>
              <Wallet className="w-4 h-4 text-sky-600" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {formatVnd(summary.total_due)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Gồm nợ cũ: <b className="text-slate-700">{formatVnd(summary.total_old_debt)}</b>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-emerald-200 p-3.5 sm:p-4 shadow-sm">
            <div className="flex items-center justify-between text-emerald-700 text-xs font-semibold">
              <span>Đã thu ({progressPct}%)</span>
              <Banknote className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              {formatVnd(summary.total_collected)}
            </div>
            <div className="flex flex-wrap gap-x-2 text-[11px] text-slate-600 mt-1">
              <span>TM: <b>{formatVnd(summary.cash_collected)}</b></span>
              <span>CK: <b>{formatVnd(summary.transfer_collected)}</b></span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-rose-200 p-3.5 sm:p-4 shadow-sm">
            <div className="flex items-center justify-between text-rose-700 text-xs font-semibold">
              <span>Còn phải thu</span>
              <CreditCard className="w-4 h-4 text-rose-600" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold text-rose-600 mt-1 tabular-nums">
              {formatVnd(summary.total_remaining)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {formatPeriodLabel(periodCode)}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
              <span>Khách chưa thu đủ</span>
              <Users className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {summary.not_fully_paid_count}
              <span className="text-sm font-semibold text-slate-400"> / {summary.total_items}</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Đã thu: <b className="text-emerald-700">{summary.paid_count}</b>
              {summary.note_count > 0 && (
                <>
                  {' '}• Sai số: <b className="text-amber-700">{summary.note_count}</b>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm space-y-3">
        <div className="relative">
          <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm Mã KH, Tên khách hàng, Địa chỉ (hỗ trợ gõ không dấu)..."
            className="w-full rounded-xl border border-slate-300 pl-11 pr-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-[#0f4c81]"
          />
        </div>

        {/* Filter Chips */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Bill Type */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            {[
              { id: 'ALL', label: 'Tất cả loại' },
              { id: 'SINH_HOAT', label: 'Sinh hoạt' },
              { id: 'KINH_DOANH', label: 'Kinh doanh' },
              { id: 'NO_CU', label: 'Chỉ nợ cũ' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setBillType(t.id)}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
                  billType === t.id
                    ? 'bg-[#0f4c81] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            {[
              { id: 'ALL', label: 'Mọi trạng thái' },
              { id: 'UNPAID', label: 'Chưa thu' },
              { id: 'PARTIAL', label: 'Nợ một phần' },
              { id: 'PAID', label: 'Đã thu' },
              { id: 'HAS_NOTE', label: 'Có ghi chú sai số' },
            ].map((s) => (
              <button
                key={s.id}
                onClick={() => setStatusFilter(s.id)}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
                  statusFilter === s.id
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Results List */}
      {loading && items.length === 0 ? (
        <div className="text-center py-12 text-slate-500">Đang tải danh sách khách hàng...</div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
          Không tìm thấy khách hàng nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <>
          {/* Mobile & Tablet Cards */}
          <div className="grid grid-cols-1 md:hidden gap-3">
            {items.map((item) => (
              <button
                key={item.item_key}
                onClick={() => onOpenItem(item.item_key)}
                className="w-full text-left bg-white rounded-2xl border border-slate-200 p-4 shadow-sm active:scale-[0.99] active:bg-slate-50 transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                        {item.customer_code}
                      </span>
                      <BillTypeBadge type={item.bill_type} />
                      <StatusBadge status={item.status} />
                    </div>
                    <h3 className="font-bold text-base text-slate-900 mt-1.5 leading-snug">
                      {item.customer_name}
                    </h3>
                    {item.address && (
                      <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{item.address}</p>
                    )}
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 mt-1" />
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 flex items-end justify-between gap-2">
                  <div className="text-xs text-slate-600 space-y-0.5">
                    {item.kind === 'BILL' && (
                      <div>
                        Điện TT: <b className="text-slate-800">{item.consumption} kWh</b> ({item.old_index} → {item.new_index})
                      </div>
                    )}
                    {item.opening_debt_shown > 0 && !item.old_debt_paid_off && (
                      <div className="text-rose-600 font-semibold">
                        Nợ cũ: +{formatVnd(item.remaining_old_debt)}
                      </div>
                    )}
                    {item.old_debt_paid_off && (
                      <div className="text-emerald-700 font-semibold">
                        ✓ Đã thanh toán hết nợ tháng trước
                      </div>
                    )}
                    {item.opening_credit_shown > 0 && (
                      <div className="text-sky-700 font-semibold">
                        Trừ trả thừa kỳ trước: -{formatVnd(item.opening_credit_shown)}
                      </div>
                    )}
                    {item.old_debt_attached_elsewhere && (
                      <div className="text-slate-400 italic">
                        (Nợ cũ gộp tại hóa đơn Sinh hoạt)
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-[11px] text-slate-500">
                      {item.status === 'PAID' ? 'Đã thu đủ' : 'Cần thu'}
                    </div>
                    <div
                      className={`text-lg font-extrabold tabular-nums ${
                        item.status === 'PAID' ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {formatVnd(
                        item.status === 'PAID' ? item.total_paid_on_item || item.total_due_initial : item.total_remaining
                      )}
                    </div>
                  </div>
                </div>

                {item.discrepancy_note && (
                  <div className="mt-2.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                    <span className="line-clamp-2">{item.discrepancy_note}</span>
                  </div>
                )}
              </button>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Mã KH / Khách hàng</th>
                    <th className="px-3 py-3 text-left">Loại</th>
                    <th className="px-3 py-3 text-right">Chỉ số (Đầu→Cuối)</th>
                    <th className="px-3 py-3 text-right">Tiền tháng này</th>
                    <th className="px-3 py-3 text-right">Nợ cũ / Trả thừa</th>
                    <th className="px-3 py-3 text-right">Còn phải thu</th>
                    <th className="px-3 py-3 text-center">Trạng thái</th>
                    <th className="px-3 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item) => (
                    <tr
                      key={item.item_key}
                      onClick={() => onOpenItem(item.item_key)}
                      className="hover:bg-sky-50/50 cursor-pointer transition"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold bg-slate-100 px-2 py-0.5 rounded text-slate-700">
                            {item.customer_code}
                          </span>
                          <span className="font-bold text-slate-900">{item.customer_name}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">{item.address}</div>
                        {item.discrepancy_note && (
                          <div className="mt-1 inline-flex items-center gap-1 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                            <AlertTriangle className="w-3 h-3" />
                            {item.discrepancy_note}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <BillTypeBadge type={item.bill_type} />
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                        {item.kind === 'BILL' ? (
                          <div>
                            <span className="font-bold text-slate-800">{item.consumption} kWh</span>
                            <div className="text-xs text-slate-500">
                              {item.old_index} → {item.new_index}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums whitespace-nowrap">
                        {formatVnd(item.amount_due)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                        {item.opening_debt_shown > 0 ? (
                          <div>
                            <span className="font-bold text-rose-600">
                              +{formatVnd(item.opening_debt_shown)}
                            </span>
                            {item.old_debt_paid_off && (
                              <div className="text-[11px] text-emerald-700 font-semibold">
                                Đã trả hết nợ cũ
                              </div>
                            )}
                          </div>
                        ) : item.opening_credit_shown > 0 ? (
                          <span className="font-bold text-sky-700">
                            -{formatVnd(item.opening_credit_shown)}
                          </span>
                        ) : item.old_debt_attached_elsewhere ? (
                          <span className="text-xs text-slate-400 italic">Gộp ở Sinh hoạt</span>
                        ) : (
                          <span className="text-slate-400">0 đ</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-extrabold tabular-nums whitespace-nowrap">
                        <span
                          className={
                            item.total_remaining > 0 ? 'text-rose-600' : 'text-emerald-700'
                          }
                        >
                          {formatVnd(item.total_remaining)}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <StatusBadge status={item.status} />
                        {item.last_collector_name && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {item.last_collector_name} (
                            {item.last_payment_method === 'TRANSFER' ? 'CK' : 'TM'})
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0f4c81]">
                          Chi tiết <ChevronRight className="w-4 h-4" />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
