import React from 'react';
import {
  BarChart3,
  FileSpreadsheet,
  LogOut,
  Settings,
  Users,
  Zap,
} from 'lucide-react';
import { BillingPeriod, SafeUser } from '../types';
import { formatPeriodLabel } from '../utils/format';

export type NavTab = 'BILLS' | 'PERIODS' | 'REPORTS' | 'SETTINGS';

interface Props {
  user: SafeUser;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  periods: BillingPeriod[];
  selectedPeriod: string;
  onChangePeriod: (code: string) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<Props> = ({
  user,
  activeTab,
  onSelectTab,
  periods,
  selectedPeriod,
  onChangePeriod,
  onLogout,
  children,
}) => {
  const isAdmin = user.role === 'ADMIN';

  const allNavItems: { id: NavTab; label: string; icon: React.ReactNode; adminOnly?: boolean }[] = [
    { id: 'BILLS', label: 'Thu tiền', icon: <Users className="w-5 h-5" /> },
    { id: 'PERIODS', label: 'Nhập Excel', icon: <FileSpreadsheet className="w-5 h-5" />, adminOnly: true },
    { id: 'REPORTS', label: 'Báo cáo', icon: <BarChart3 className="w-5 h-5" /> },
    { id: 'SETTINGS', label: 'Cài đặt', icon: <Settings className="w-5 h-5" />, adminOnly: true },
  ];
  const navItems = allNavItems.filter((n) => !n.adminOnly || isAdmin);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0f4c81] text-white shadow-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-[#0f4c81] flex items-center justify-center shrink-0 shadow">
              <Zap className="w-5 h-5 fill-current" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm sm:text-base leading-tight truncate">
                Thu Tiền Điện Nội Bộ
              </div>
              <div className="text-[11px] text-sky-200 truncate">
                {user.full_name} • {isAdmin ? 'Kế toán / Admin' : 'Nhân viên thu'}
              </div>
            </div>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1">
            {navItems.map((n) => (
              <button
                key={n.id}
                onClick={() => onSelectTab(n.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition ${
                  activeTab === n.id
                    ? 'bg-white text-[#0f4c81] shadow-sm'
                    : 'text-sky-100 hover:bg-white/10'
                }`}
              >
                {n.icon}
                {n.label}
              </button>
            ))}
          </nav>

          {/* Period Selector & Logout */}
          <div className="flex items-center gap-2 shrink-0">
            {periods.length > 0 && (
              <select
                value={selectedPeriod}
                onChange={(e) => onChangePeriod(e.target.value)}
                aria-label="Chọn kỳ thu"
                className="bg-white/15 hover:bg-white/20 text-white text-xs sm:text-sm font-semibold rounded-xl px-2.5 py-1.5 border border-white/25 focus:outline-none focus:ring-2 focus:ring-amber-300"
              >
                {periods.map((p) => (
                  <option key={p.code} value={p.code} className="text-slate-900">
                    {formatPeriodLabel(p.code)} {p.status === 'CLOSED' ? '(Đã chốt)' : ''}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={onLogout}
              title="Đăng xuất"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 pb-24 md:pb-8">
        {children}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] safe-bottom">
        <div
          className="grid"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map((n) => {
            const active = activeTab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onSelectTab(n.id)}
                className={`flex flex-col items-center justify-center py-2.5 gap-1 text-xs font-semibold transition ${
                  active ? 'text-[#0f4c81]' : 'text-slate-500'
                }`}
              >
                <div
                  className={`p-1 rounded-lg ${
                    active ? 'bg-sky-50 text-[#0f4c81]' : 'text-slate-500'
                  }`}
                >
                  {n.icon}
                </div>
                <span>{n.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
