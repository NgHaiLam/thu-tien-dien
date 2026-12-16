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

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      ...(options?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options?.headers || {}),
    },
    ...options,
  });

  if (!res.ok) {
    let msg = `Lỗi máy chủ (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore json parse error
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // Auth
  getAccounts: () => request<{ accounts: AccountHint[] }>('/api/auth/accounts'),
  me: () => request<{ user: SafeUser }>('/api/auth/me'),
  login: (username: string, pin: string) =>
    request<{ user: SafeUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, pin }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Periods
  listPeriods: () => request<{ periods: BillingPeriod[] }>('/api/periods'),
  createPeriod: (code: string) =>
    request<{ period: BillingPeriod; carriedOverCount: number }>('/api/periods', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  closePeriod: (code: string) =>
    request<{ period: BillingPeriod }>(`/api/periods/${encodeURIComponent(code)}/close`, {
      method: 'POST',
    }),
  reopenPeriod: (code: string) =>
    request<{ period: BillingPeriod }>(`/api/periods/${encodeURIComponent(code)}/reopen`, {
      method: 'POST',
    }),
  setOpeningDebt: (
    periodCode: string,
    payload: { customer_code: string; full_name?: string; address?: string; opening_debt: number }
  ) =>
    request(`/api/periods/${encodeURIComponent(periodCode)}/opening-debt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  seedDemo: (code?: string) =>
    request<{ ok: boolean; periodCode: string }>('/api/periods/seed-demo', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  // Excel Import
  previewExcel: (periodCode: string, billType: BillType, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('billType', billType);
    return request<ExcelPreviewResponse>(
      `/api/periods/${encodeURIComponent(periodCode)}/import/preview`,
      { method: 'POST', body: fd }
    );
  },
  commitExcel: (periodCode: string, billType: BillType, rows: ExcelBillRowInput[]) =>
    request<{
      inserted: number;
      updated: number;
      skippedPaid: number;
      skippedDetails: { customer_code: string; customer_name: string; reason: string }[];
    }>(`/api/periods/${encodeURIComponent(periodCode)}/import/commit`, {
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
      `/api/bills/${encodeURIComponent(periodCode)}${suffix}`
    );
  },
  getBillItem: (periodCode: string, itemKey: string) =>
    request<{
      item: BillListItem;
      payments: PaymentRecord[];
      siblingItems: BillListItem[];
    }>(`/api/bills/${encodeURIComponent(periodCode)}/item/${encodeURIComponent(itemKey)}`),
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
    }>(`/api/bills/${encodeURIComponent(periodCode)}/pay`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  voidPayment: (paymentId: number, reason: string) =>
    request<{ payment: PaymentRecord; billItem: BillListItem | null }>(
      `/api/bills/payments/${paymentId}/void`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
  saveDiscrepancyNote: (periodCode: string, billId: number, note: string) =>
    request<{ item: BillListItem }>(
      `/api/bills/${encodeURIComponent(periodCode)}/bills/${billId}/note`,
      {
        method: 'POST',
        body: JSON.stringify({ note }),
      }
    ),
  resolveDiscrepancyNote: (periodCode: string, billId: number, resolved: boolean) =>
    request<{ item: BillListItem }>(
      `/api/bills/${encodeURIComponent(periodCode)}/bills/${billId}/note/resolve`,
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
      `/api/reports/reconciliation?${qs.toString()}`
    );
  },
  getDiscrepancies: (periodCode: string) =>
    request<{ items: BillListItem[] }>(
      `/api/reports/discrepancies/${encodeURIComponent(periodCode)}`
    ),

  // Admin & Settings
  getSettings: () => request<{ settings: AppSettings }>('/api/admin/settings'),
  updateSettings: (settings: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  listUsers: () => request<{ users: SafeUser[] }>('/api/admin/users'),
  createUser: (payload: { username: string; full_name: string; pin: string; role: UserRole }) =>
    request<{ user: SafeUser }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: number,
    payload: { full_name?: string; pin?: string; role?: UserRole; is_active?: boolean }
  ) =>
    request<{ user: SafeUser }>(`/api/admin/users/${id}`, {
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
    }>(`/api/admin/audit-logs?limit=${limit}`),
  listBackups: () =>
    request<{ backups: { filename: string; sizeBytes: number; createdAt: string }[] }>(
      '/api/admin/backups'
    ),
  createBackup: () =>
    request<{ filename: string; backups: { filename: string; sizeBytes: number; createdAt: string }[] }>(
      '/api/admin/backups/create',
      { method: 'POST' }
    ),
};
