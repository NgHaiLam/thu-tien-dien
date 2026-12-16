import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  History,
  Landmark,
  Plus,
  QrCode,
  Save,
  Shield,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { AppSettings, SafeUser, UserRole } from '../types';
import { VIET_BANKS, generateVietQrCardImage } from '../utils/vietqr';

interface Props {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
}

export const SettingsPage: React.FC<Props> = ({ settings, onSettingsUpdated }) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);
  const [previewQr, setPreviewQr] = useState('');
  const [msg, setMsg] = useState('');

  // Users state
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [newUser, setNewUser] = useState({
    username: '',
    full_name: '',
    pin: '',
    role: 'COLLECTOR' as UserRole,
  });

  // Backups & Audit logs
  const [backups, setBackups] = useState<{ filename: string; sizeBytes: number; createdAt: string }[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    {
      id: number;
      action: string;
      entity_type: string;
      entity_id: string;
      details_json: string;
      created_at: string;
      actor_name: string | null;
    }[]
  >([]);

  const loadAdminData = async () => {
    const [uRes, bRes, aRes] = await Promise.all([
      api.listUsers(),
      api.listBackups(),
      api.getAuditLogs(40),
    ]);
    setUsers(uRes.users);
    setBackups(bRes.backups);
    setAuditLogs(aRes.logs);
  };

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    loadAdminData().catch(() => {});
  }, []);

  useEffect(() => {
    generateVietQrCardImage({
      bankBin: form.bank_bin,
      bankShortName: form.bank_short_name,
      accountNo: form.bank_account_no,
      accountName: form.bank_account_name,
      amount: 453600,
      addInfo: 'TD 00101 T12',
      customerName: 'Nguyễn Văn An (Mẫu)',
      customerCode: '00101',
      periodLabel: 'Tháng 12/2026',
      companyName: form.company_name,
    })
      .then((r) => setPreviewQr(r.dataUrl))
      .catch(() => {});
  }, [form.bank_bin, form.bank_short_name, form.bank_account_no, form.bank_account_name, form.company_name]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setMsg('');
    try {
      const res = await api.updateSettings(form);
      onSettingsUpdated(res.settings);
      setMsg('Đã lưu cấu hình VietQR và mẫu tin nhắn Zalo.');
    } catch (err: any) {
      alert(err?.message || 'Lỗi lưu cấu hình');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createUser(newUser);
      setNewUser({ username: '', full_name: '', pin: '', role: 'COLLECTOR' });
      await loadAdminData();
      setMsg('Đã tạo tài khoản nhân viên mới.');
    } catch (err: any) {
      alert(err?.message || 'Không thể tạo tài khoản');
    }
  };

  const handleToggleUser = async (u: SafeUser) => {
    try {
      await api.updateUser(u.id, { is_active: !u.is_active });
      await loadAdminData();
    } catch (err: any) {
      alert(err?.message || 'Không thể cập nhật trạng thái');
    }
  };

  const handleResetPin = async (u: SafeUser) => {
    const newPin = window.prompt(`Nhập mật khẩu / mã PIN mới (tối thiểu 4 ký tự) cho ${u.full_name}:`);
    if (!newPin || newPin.trim().length < 4) return;
    try {
      await api.updateUser(u.id, { pin: newPin.trim() });
      setMsg(`Đã đổi mật khẩu/PIN cho ${u.full_name}.`);
    } catch (err: any) {
      alert(err?.message || 'Lỗi đổi mã PIN');
    }
  };

  const handleCreateBackup = async () => {
    try {
      const res = await api.createBackup();
      setBackups(res.backups);
      setMsg(`Đã tạo bản sao lưu mới: ${res.filename}`);
    } catch (err: any) {
      alert(err?.message || 'Lỗi tạo bản sao lưu');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
          Cài đặt Hệ thống, VietQR, Tài khoản & Sao lưu
        </h1>
        <p className="text-sm text-slate-600">
          Cấu hình tài khoản ngân hàng nhận tiền điện, mẫu tin nhắn Zalo, quản lý nhân viên thu và sao lưu CSDL SQLite.
        </p>
      </div>

      {msg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          {msg}
        </div>
      )}

      {/* 1. VietQR & Zalo Template */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-5"
      >
        <div className="flex items-center gap-2 font-bold text-lg text-slate-900">
          <Landmark className="w-5 h-5 text-[#0f4c81]" />
          Cấu hình Ngân hàng VietQR & Mẫu tin nhắn Zalo
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Tên đơn vị hiển thị</label>
                <input
                  type="text"
                  value={form.company_name}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Ngân hàng nhận tiền (VietQR)</label>
                <select
                  value={form.bank_bin}
                  onChange={(e) => {
                    const bank = VIET_BANKS.find((b) => b.bin === e.target.value);
                    setForm({
                      ...form,
                      bank_bin: e.target.value,
                      bank_short_name: bank?.shortName || form.bank_short_name,
                    });
                  }}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold"
                >
                  {VIET_BANKS.map((b) => (
                    <option key={b.bin} value={b.bin}>
                      {b.shortName} ({b.bin}) - {b.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Số tài khoản</label>
                <input
                  type="text"
                  value={form.bank_account_no}
                  onChange={(e) => setForm({ ...form, bank_account_no: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Tên chủ tài khoản (không dấu)
                </label>
                <input
                  type="text"
                  value={form.bank_account_name}
                  onChange={(e) => setForm({ ...form, bank_account_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Mẫu nội dung chuyển khoản (biến: {'{MaKH}'}, {'{TenKH}'}, {'{Thang}'}, {'{KyThu}'})
                </label>
                <input
                  type="text"
                  value={form.transfer_template}
                  onChange={(e) => setForm({ ...form, transfer_template: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Mẫu tin nhắn Zalo tự động copy
              </label>
              <textarea
                rows={7}
                value={form.zalo_template}
                onChange={(e) => setForm({ ...form, zalo_template: e.target.value })}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm leading-relaxed"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Biến hỗ trợ: {'{TenKH}'}, {'{MaKH}'}, {'{DiaChi}'}, {'{LoaiHoaDon}'}, {'{KyThu}'}, {'{ChiSoDau}'}, {'{ChiSoCuoi}'}, {'{DienTT}'}, {'{TienThangNay}'}, {'{DongNoCu}'}, {'{TongThanhToan}'}
              </p>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0f4c81] hover:bg-[#0b3b64] text-white font-bold px-5 py-3 text-sm shadow-sm"
            >
              <Save className="w-4 h-4" />
              {savingSettings ? 'Đang lưu...' : 'Lưu cấu hình VietQR & Zalo'}
            </button>
          </div>

          {/* Live VietQR Card Preview */}
          <div className="flex flex-col items-center justify-center bg-slate-50 rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600 mb-2">
              <QrCode className="w-4 h-4 text-[#0f4c81]" /> Xem trước ảnh VietQR (Chuẩn EMVCo)
            </div>
            {previewQr && (
              <img
                src={previewQr}
                alt="Preview VietQR"
                className="w-full max-w-[230px] rounded-xl shadow border border-slate-200"
              />
            )}
          </div>
        </div>
      </form>

      {/* 2. Users Management */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2 font-bold text-lg text-slate-900">
          <Users className="w-5 h-5 text-[#0f4c81]" />
          Quản lý Tài khoản Kế toán & Nhân viên thu tiền
        </div>

        <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
          <input
            type="text"
            required
            value={newUser.username}
            onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
            placeholder="Tên đăng nhập"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
          />
          <input
            type="text"
            required
            value={newUser.full_name}
            onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
            placeholder="Họ và tên"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
          />
          <input
            type="password"
            required
            minLength={4}
            value={newUser.pin}
            onChange={(e) => setNewUser({ ...newUser, pin: e.target.value })}
            placeholder="Mật khẩu / PIN (>=4 ký tự)"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
          />
          <select
            value={newUser.role}
            onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold"
          >
            <option value="COLLECTOR">Nhân viên thu tiền</option>
            <option value="ADMIN">Kế toán / Admin</option>
          </select>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold px-4 py-2.5 text-sm"
          >
            <Plus className="w-4 h-4" /> Thêm tài khoản
          </button>
        </form>

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
          {users.map((u) => (
            <div
              key={u.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-white"
            >
              <div className="flex items-center gap-2.5">
                <Shield
                  className={`w-4 h-4 ${u.role === 'ADMIN' ? 'text-amber-600' : 'text-sky-600'}`}
                />
                <div>
                  <div className="font-bold text-sm text-slate-900">
                    {u.full_name}{' '}
                    <span className="font-mono text-xs text-slate-400">@{u.username}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {u.role === 'ADMIN' ? 'Kế toán / Quản trị viên' : 'Nhân viên thu tiền'} •{' '}
                    {u.is_active ? 'Đang hoạt động' : 'Đã khóa'}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => handleResetPin(u)}
                  className="text-xs font-bold border border-slate-300 rounded-lg px-3 py-1.5 hover:bg-slate-50"
                >
                  Đổi PIN
                </button>
                <button
                  onClick={() => handleToggleUser(u)}
                  className={`text-xs font-bold rounded-lg px-3 py-1.5 border ${
                    u.is_active
                      ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                      : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                  }`}
                >
                  {u.is_active ? 'Khóa' : 'Mở khóa'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. SQLite Backup & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Backups */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Database className="w-5 h-5 text-emerald-600" />
              Sao lưu CSDL SQLite (Tự động hàng ngày)
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleCreateBackup}
                className="text-xs font-bold bg-slate-900 text-white rounded-lg px-3 py-1.5 hover:bg-slate-800"
              >
                Sao lưu ngay
              </button>
              <button
                type="button"
                onClick={() => api.downloadBackup().catch((e) => alert(e.message))}
                className="inline-flex items-center gap-1 text-xs font-bold bg-emerald-600 text-white rounded-lg px-3 py-1.5 hover:bg-emerald-700"
              >
                <Download className="w-3.5 h-3.5" /> Tải mới nhất
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
            {backups.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">Chưa có bản sao lưu nào.</div>
            ) : (
              backups.map((b) => (
                <div key={b.filename} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div>
                    <div className="font-mono font-semibold text-slate-800">{b.filename}</div>
                    <div className="text-slate-500">{Math.round(b.sizeBytes / 1024)} KB</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => api.downloadBackup(b.filename).catch((e) => alert(e.message))}
                    className="font-bold text-[#0f4c81] hover:underline"
                  >
                    Tải về
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Audit Logs */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <History className="w-5 h-5 text-slate-600" />
            Nhật ký thao tác hệ thống (Audit Log)
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
            {auditLogs.map((log) => (
              <div key={log.id} className="px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">{log.action}</span>
                  <span className="text-slate-400">{log.created_at}</span>
                </div>
                <div className="text-slate-600">
                  {log.actor_name || 'Hệ thống'} • {log.entity_type} #{log.entity_id}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
