import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { BillListItem } from '../types';
import { formatNumber } from '../utils/format';

interface Props {
  item: BillListItem;
  onSave: (note: string) => Promise<void>;
  onClose: () => void;
}

export const DiscrepancyModal: React.FC<Props> = ({ item, onSave, onClose }) => {
  const [note, setNote] = useState(item.discrepancy_note || '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(note);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3.5 bg-amber-600 text-white">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" />
            <h3 className="font-bold text-base">Ghi chú sai số chỉ số điện</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-white/15">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm">
            <div className="font-bold text-slate-900">
              {item.customer_name} ({item.customer_code})
            </div>
            <div className="grid grid-cols-3 gap-2 mt-2 text-center">
              <div className="bg-white rounded-lg p-2 border border-slate-200">
                <div className="text-[11px] text-slate-500">Chỉ số đầu</div>
                <div className="font-bold tabular-nums">{formatNumber(item.old_index)}</div>
              </div>
              <div className="bg-white rounded-lg p-2 border border-slate-200">
                <div className="text-[11px] text-slate-500">Chỉ số cuối</div>
                <div className="font-bold tabular-nums">{formatNumber(item.new_index)}</div>
              </div>
              <div className="bg-white rounded-lg p-2 border border-slate-200">
                <div className="text-[11px] text-slate-500">Điện TT</div>
                <div className="font-bold text-sky-700 tabular-nums">
                  {formatNumber(item.consumption)} kWh
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-500 mt-2">
              Số liệu gốc từ kế toán được khóa chỉ đọc. Ghi chú của bạn sẽ được lưu kèm hóa đơn để kế toán đối soát khi xuất báo cáo.
            </p>
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              Nội dung ghi chú thực tế
            </label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
              placeholder="VD: Đồng hồ thực tế đang là 1370 (lệch -15 số so với sổ kế toán)..."
              className="w-full rounded-xl border border-slate-300 p-3 text-base focus:outline-none focus:ring-2 focus:ring-amber-500"
              autoFocus
            />
          </div>

          <div className="flex gap-2.5 pt-1 safe-bottom">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-slate-300 py-3 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold py-3 shadow-sm disabled:opacity-50"
            >
              {saving ? 'Đang lưu...' : 'Lưu ghi chú'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
