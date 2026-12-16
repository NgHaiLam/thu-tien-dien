import React, { useEffect, useState } from 'react';
import { api } from './api/client';
import { AppSettings, BillingPeriod, SafeUser } from './types';
import { Layout, NavTab } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { BillsListPage } from './pages/BillsListPage';
import { BillDetailPage } from './pages/BillDetailPage';
import { PeriodsPage } from './pages/PeriodsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';

const FALLBACK_SETTINGS: AppSettings = {
  bank_bin: '970436',
  bank_short_name: 'Vietcombank',
  bank_account_no: '1012345678',
  bank_account_name: 'DON VI THU TIEN DIEN',
  transfer_template: 'TD {MaKH} T{Thang}',
  zalo_template: '',
  company_name: 'Đội Thu Tiền Điện Nội Bộ',
};

export function App() {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [booting, setBooting] = useState(true);

  const [activeTab, setActiveTab] = useState<NavTab>('BILLS');
  const [periods, setPeriods] = useState<BillingPeriod[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [selectedItemKey, setSelectedItemKey] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);

  const loadWorkspaceData = async (preferredPeriod?: string) => {
    const [pRes, sRes] = await Promise.all([api.listPeriods(), api.getSettings()]);
    setPeriods(pRes.periods);
    setSettings(sRes.settings);

    if (preferredPeriod && pRes.periods.some((p) => p.code === preferredPeriod)) {
      setSelectedPeriod(preferredPeriod);
    } else if (selectedPeriod && pRes.periods.some((p) => p.code === selectedPeriod)) {
      // keep current
    } else if (pRes.periods.length > 0) {
      setSelectedPeriod(pRes.periods[0].code);
    } else {
      setSelectedPeriod('');
    }
  };

  useEffect(() => {
    api
      .me()
      .then(async (res) => {
        setUser(res.user);
        await loadWorkspaceData();
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const handleLoginSuccess = async (loggedUser: SafeUser) => {
    setUser(loggedUser);
    setActiveTab('BILLS');
    setSelectedItemKey(null);
    await loadWorkspaceData();
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setSelectedItemKey(null);
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 font-semibold">
        Đang khởi động ứng dụng...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <Layout
      user={user}
      activeTab={activeTab}
      onSelectTab={(tab) => {
        setActiveTab(tab);
        setSelectedItemKey(null);
      }}
      periods={periods}
      selectedPeriod={selectedPeriod}
      onChangePeriod={(code) => {
        setSelectedPeriod(code);
        setSelectedItemKey(null);
      }}
      onLogout={handleLogout}
    >
      {activeTab === 'BILLS' &&
        (selectedItemKey ? (
          <BillDetailPage
            user={user}
            periodCode={selectedPeriod}
            itemKey={selectedItemKey}
            settings={settings}
            onBack={() => {
              setSelectedItemKey(null);
              loadWorkspaceData(selectedPeriod);
            }}
            onOpenSibling={(sibKey) => setSelectedItemKey(sibKey)}
          />
        ) : (
          <BillsListPage
            user={user}
            periodCode={selectedPeriod}
            onOpenItem={(key) => setSelectedItemKey(key)}
            onGoToPeriods={() => setActiveTab('PERIODS')}
            onDemoSeeded={(code) => {
              loadWorkspaceData(code);
            }}
          />
        ))}

      {activeTab === 'PERIODS' && user.role === 'ADMIN' && (
        <PeriodsPage
          periods={periods}
          selectedPeriod={selectedPeriod}
          onSelectPeriod={(code) => setSelectedPeriod(code)}
          onRefreshPeriods={(code) => loadWorkspaceData(code)}
        />
      )}

      {activeTab === 'REPORTS' && (
        <ReportsPage
          user={user}
          periods={periods}
          selectedPeriod={selectedPeriod}
          onOpenBillItem={(key) => {
            setSelectedItemKey(key);
            setActiveTab('BILLS');
          }}
        />
      )}

      {activeTab === 'SETTINGS' && user.role === 'ADMIN' && (
        <SettingsPage
          settings={settings}
          onSettingsUpdated={(s) => setSettings(s)}
        />
      )}
    </Layout>
  );
}

export default App;
