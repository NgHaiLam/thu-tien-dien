import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, User, Zap } from 'lucide-react';
import { api } from '../api/client';
import { AccountHint, SafeUser } from '../types';

interface Props {
  onLoginSuccess: (user: SafeUser) => void;
}

export const LoginPage: React.FC<Props> = ({ onLoginSuccess }) => {
  const [accounts, setAccounts] = useState<AccountHint[]>([]);
  const [username, setUsername] = useState('ketoan');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getAccounts()
      .then((res) => {
        setAccounts(res.accounts);
        if (res.accounts.length > 0) {
          setUsername(res.accounts[0].username);
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(username, pin);
      onLoginSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0b3559] via-[#0f4c81] to-[#1a659e] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden">
        {/* Hero */}
        <div className="bg-slate-900 text-white px-6 py-7 text-center relative overflow-hidden">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-amber-400 text-slate-900 shadow-lg mb-3">
            <Zap className="w-8 h-8 fill-current" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">Thu Tiền Điện Nội Bộ</h1>
          <p className="text-sm text-slate-300 mt-1">
            Quản lý hóa đơn • Công nợ lũy kế • VietQR & Zalo
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
              {error}
            </div>
          )}

          {/* Quick Account Chips */}
          {accounts.length > 0 && (
            <div>
              <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">
                Chọn nhanh tài khoản
              </label>
              <div className="grid grid-cols-1 gap-2">
                {accounts.map((acc) => {
                  const selected = username === acc.username;
                  return (
                    <button
                      type="button"
                      key={acc.username}
                      onClick={() => setUsername(acc.username)}
                      className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition ${
                        selected
                          ? 'bg-sky-50 border-[#0f4c81] ring-2 ring-sky-200'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                            acc.role === 'ADMIN'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {acc.role === 'ADMIN' ? (
                            <ShieldCheck className="w-4 h-4" />
                          ) : (
                            <User className="w-4 h-4" />
                          )}
                        </div>
                        <div>
                          <div className="font-bold text-sm text-slate-900">{acc.full_name}</div>
                          <div className="text-xs text-slate-500">@{acc.username}</div>
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          acc.role === 'ADMIN'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {acc.role === 'ADMIN' ? 'Kế toán' : 'Thu tiền'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              Tên đăng nhập
            </label>
            <div className="relative">
              <User className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                placeholder="Nhập tên tài khoản"
                className="w-full rounded-xl border border-slate-300 pl-11 pr-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-[#0f4c81]"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1.5">
              Mật khẩu / Mã PIN
            </label>
            <div className="relative">
              <KeyRound className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                inputMode="numeric"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
                placeholder="Nhập mật khẩu hoặc mã PIN"
                className="w-full rounded-xl border border-slate-300 pl-11 pr-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-[#0f4c81]"
                autoFocus
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#0f4c81] hover:bg-[#0b3b64] text-white font-bold py-3.5 text-base shadow-md active:scale-[0.99] transition disabled:opacity-50"
          >
            {loading ? 'Đang xác thực...' : 'Đăng nhập'}
          </button>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
            <div className="font-bold text-slate-700">Tài khoản mặc định (hãy đổi trong Cài đặt):</div>
            <div>• Kế toán / Admin: <b>ketoan</b> — PIN: <b>123456</b></div>
            <div>• Nhân viên thu 1: <b>nhanvien1</b> — PIN: <b>1111</b></div>
            <div>• Nhân viên thu 2: <b>nhanvien2</b> — PIN: <b>2222</b></div>
          </div>
        </form>
      </div>
    </div>
  );
};
