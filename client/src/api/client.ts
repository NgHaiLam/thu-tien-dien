import {
  AccountHint,
  AppSettings,
  BillListItem,
  BillType,
  BillingPeriod,
  CollectorReconciliation,
  ExcelBillRowInput,
  ExcelPreviewResponse,
  PaymentMethod,
  PaymentRecord,
  PeriodSummary,
  SafeUser,
  UserRole,
} from '../types';

export const API_BASE = (import.meta.env.VITE_API_BASE || '/api').replace(/\/+$/, '');
const TOKEN_KEY = 'ttd_auth_token';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function buildUrl(path: string): string {
  const cleanPath = path.startsWith('/api') ? path.slice(4) : path;
  return `${API_BASE}${cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`}`;
}

function authHeaders(extra?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = {};
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((v, k) => {
        headers[k] = v;
      });
    } else if (Array.isArray(extra)) {
      for (const [k, v] of extra) headers[k] = v;
    } else {
      Object.assign(headers, extra);
    }
  }
  const token = getAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = authHeaders(options?.headers);
  if (!(options?.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(buildUrl(path), {
    credentials: API_BASE.startsWith('http') ? 'omit' : 'include',
    ...options,
    headers,
  });

  if (!res.ok) {
    let msg = `Lỗi máy chủ (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore json parse error
    }
    if (res.status === 401 && path !== '/auth/login') {
      setAuthToken(null);
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(buildUrl(path), {
    credentials: API_BASE.startsWith('http') ? 'omit' : 'include',
    headers: authHeaders(),
  });
  if (!res.ok) {
    let msg = `Không thể tải file (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const disp = res.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/i.exec(disp);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  // Auth
  getAccounts: () => request<{ accounts: AccountHint[] }>('/auth/accounts'),
  me: () => request<{ user: SafeUser }>('/auth/me'),
  login: async (username: string, pin: string) => {
    const res = await request<{ user: SafeUser; token?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, pin }),
    });
    if (res.token) setAuthToken(res.token);
    return res;
  },
  logout: async () => {
    setAuthToken(null);
    try {
      return await request<{ ok: boolean }>('/auth/logout', { method: 'POST' });
    } catch {
      return { ok: true };
    }
  },

  // Periods
  listPeriods: () => request<{ periods: BillingPeriod[] }>('/periods'),
  createPeriod: (code: string) =>
    request<{ period: BillingPeriod; carriedOverCount: number }>('/periods', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  closePeriod: (code: string) =>
    request<{ period: BillingPeriod }>(`/periods/${encodeURIComponent(code)}/close`, {
      method: 'POST',
    }),
  reopenPeriod: (code: string) =>
    request<{ period: BillingPeriod }>(`/periods/${encodeURIComponent(code)}/reopen`, {
      method: 'POST',
    }),
  setOpeningDebt: (
    periodCode: string,
    payload: { customer_code: string; full_name?: string; address?: string; opening_debt: number }
  ) =>
    request(`/periods/${encodeURIComponent(periodCode)}/opening-debt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  seedDemo: (code?: string) =>
    request<{ ok: boolean; periodCode: string }>('/periods/seed-demo', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  downloadSampleExcel: (billType: BillType) =>
    downloadAuthenticatedFile(
      `/periods/sample-excel/${billType}`,
      billType === 'SINH_HOAT' ? 'Mau_Excel_10Cot_SinhHoat.xlsx' : 'Mau_Excel_10Cot_KinhDoanh.xlsx'
    ),

  // Excel Import
  previewExcel: (periodCode: string, billType: BillType, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('billType', billType);
    return request<ExcelPreviewResponse>(
      `/periods/${encodeURIComponent(periodCode)}/import/preview`,
      { method: 'POST', body: fd }
    );
  },
  commitExcel: (periodCode: string, billType: BillType, rows: ExcelBillRowInput[]) =>
    request<{
      inserted: number;
      updated: number;
      skippedPaid: number;
      skippedDetails: { customer_code: string; customer_name: string; reason: string }[];
    }>(`/periods/${encodeURIComponent(periodCode)}/import/commit`, {
      method: 'POST',
      body: JSON.stringify({ billType, rows }),
    }),

  // Bills & Payments
  listBills: (
    periodCode: string,
    params?: { search?: string; billType?: string; status?: string }
  ) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.billType && params.billType !== 'ALL') qs.set('billType', params.billType);
    if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ items: BillListItem[]; summary: PeriodSummary }>(
      `/bills/${encodeURIComponent(periodCode)}${suffix}`
    );
  },
  getBillItem: (periodCode: string, itemKey: string) =>
    request<{
      item: BillListItem;
      payments: PaymentRecord[];
      siblingItems: BillListItem[];
    }>(`/bills/${encodeURIComponent(periodCode)}/item/${encodeURIComponent(itemKey)}`),
  recordPayment: (
    periodCode: string,
    payload: {
      customer_code: string;
      bill_id: number | null;
      amount_received: number;
      method: PaymentMethod;
      note?: string;
    }
  ) =>
    request<{
      payment: PaymentRecord;
      billItem: BillListItem;
      payments: PaymentRecord[];
      confirmationMessage: string;
    }>(`/bills/${encodeURIComponent(periodCode)}/pay`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  voidPayment: (paymentId: number, reason: string) =>
    request<{ payment: PaymentRecord; billItem: BillListItem | null }>(
      `/bills/payments/${paymentId}/void`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
  saveDiscrepancyNote: (periodCode: string, billId: number, note: string) =>
    request<{ item: BillListItem }>(
      `/bills/${encodeURIComponent(periodCode)}/bills/${billId}/note`,
      {
        method: 'POST',
        body: JSON.stringify({ note }),
      }
    ),
  resolveDiscrepancyNote: (periodCode: string, billId: number, resolved: boolean) =>
    request<{ item: BillListItem }>(
      `/bills/${encodeURIComponent(periodCode)}/bills/${billId}/note/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ resolved }),
      }
    ),

  // Reports
  getReconciliation: (periodCode?: string, date?: string) => {
    const qs = new URLSearchParams();
    if (periodCode) qs.set('periodCode', periodCode);
    if (date) qs.set('date', date);
    return request<{ collectors: CollectorReconciliation[] }>(
      `/reports/reconciliation?${qs.toString()}`
    );
  },
  getDiscrepancies: (periodCode: string) =>
    request<{ items: BillListItem[] }>(
      `/reports/discrepancies/${encodeURIComponent(periodCode)}`
    ),
  downloadReportExcel: (params: {
    mode: 'MONTH' | 'QUARTER';
    periodCode?: string;
    year?: number;
    quarter?: number;
  }) => {
    const path =
      params.mode === 'MONTH'
        ? `/reports/export?mode=MONTH&periodCode=${encodeURIComponent(params.periodCode || '')}`
        : `/reports/export?mode=QUARTER&year=${params.year}&quarter=${params.quarter}`;
    const fname =
      params.mode === 'MONTH'
        ? `BaoCao_ThuTienDien_${params.periodCode}.xlsx`
        : `BaoCao_ThuTienDien_Q${params.quarter}_${params.year}.xlsx`;
    return downloadAuthenticatedFile(path, fname);
  },

  // Admin & Settings
  getSettings: () => request<{ settings: AppSettings }>('/admin/settings'),
  updateSettings: (settings: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  listUsers: () => request<{ users: SafeUser[] }>('/admin/users'),
  createUser: (payload: { username: string; full_name: string; pin: string; role: UserRole }) =>
    request<{ user: SafeUser }>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: number,
    payload: { full_name?: string; pin?: string; role?: UserRole; is_active?: boolean }
  ) =>
    request<{ user: SafeUser }>(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getAuditLogs: (limit = 60) =>
    request<{
      logs: {
        id: number;
        action: string;
        entity_type: string;
        entity_id: string;
        details_json: string;
        created_at: string;
        actor_name: string | null;
        actor_username: string | null;
      }[];
    }>(`/admin/audit-logs?limit=${limit}`),
  listBackups: () =>
    request<{ backups: { filename: string; sizeBytes: number; createdAt: string }[] }>(
      '/admin/backups'
    ),
  createBackup: () =>
    request<{ filename: string; backups: { filename: string; sizeBytes: number; createdAt: string }[] }>(
      '/admin/backups/create',
      { method: 'POST' }
    ),
  downloadBackup: (filename?: string) =>
    downloadAuthenticatedFile(
      filename
        ? `/admin/backups/download?filename=${encodeURIComponent(filename)}`
        : '/admin/backups/download',
      filename || 'thu-tien-dien-backup.json'
    ),
};
