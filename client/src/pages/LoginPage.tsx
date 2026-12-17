import React, { useState } from 'react';
import { KeyRound, User, Zap } from 'lucide-react';
import { api } from '../api/client';
import { SafeUser } from '../types';

interface Props {
  onLoginSuccess: (user: SafeUser) => void;
}

export const LoginPage: React.FC<Props> = ({ onLoginSuccess }) => {
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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
                autoComplete="username"
                placeholder="Nhập tên tài khoản"
                className="w-full rounded-xl border border-slate-300 pl-11 pr-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-[#0f4c81]"
                autoFocus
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
                autoComplete="current-password"
                placeholder="Nhập mật khẩu hoặc mã PIN"
                className="w-full rounded-xl border border-slate-300 pl-11 pr-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-[#0f4c81]"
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
        </form>
      </div>
    </div>
  );
};
