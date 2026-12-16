export type UserRole = 'ADMIN' | 'COLLECTOR';
export type BillType = 'SINH_HOAT' | 'KINH_DOANH';
export type BillStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
export type PeriodStatus = 'OPEN' | 'CLOSED';
export type PaymentMethod = 'CASH' | 'TRANSFER';

export interface SafeUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface AccountHint {
  username: string;
  full_name: string;
  role: UserRole;
}

export interface PeriodSummary {
  period_code: string;
  total_items: number;
  total_due: number;
  total_old_debt: number;
  total_collected: number;
  cash_collected: number;
  transfer_collected: number;
  total_remaining: number;
  unpaid_count: number;
  partial_count: number;
  paid_count: number;
  not_fully_paid_count: number;
  note_count: number;
}

export interface BillingPeriod {
  code: string;
  year: number;
  month: number;
  status: PeriodStatus;
  closed_at: string | null;
  created_at: string;
  summary: PeriodSummary;
}

export interface BillListItem {
  item_key: string;
  kind: 'BILL' | 'DEBT_ONLY';
  bill_id: number | null;
  period_code: string;
  period_status: PeriodStatus;
  customer_code: string;
  customer_name: string;
  address: string;
  bill_type: BillType | 'NO_CU';
  stt: number;
  old_index: number;
  new_index: number;
  consumption: number;
  base_amount: number;
  tax_amount: number;
  amount_due: number;
  opening_debt_shown: number;
  opening_credit_shown: number;
  opening_debt_total: number;
  remaining_old_debt: number;
  old_debt_paid_off: boolean;
  old_debt_attached_elsewhere: boolean;
  attached_other_bill_type: BillType | null;
  paid_current: number;
  credit_applied: number;
  total_paid_on_item: number;
  total_due_initial: number;
  total_remaining: number;
  closing_debt_customer: number;
  status: BillStatus;
  discrepancy_note: string;
  note_by_name: string | null;
  note_at: string | null;
  note_resolved: boolean;
  last_payment_method: PaymentMethod | null;
  last_collector_name: string | null;
  last_collected_at: string | null;
}

export interface PaymentRecord {
  id: number;
  period_code: string;
  customer_code: string;
  bill_id: number | null;
  total_received: number;
  applied_to_old_debt: number;
  applied_to_current: number;
  overpayment_credit: number;
  method: PaymentMethod;
  note: string;
  collected_by: number;
  collected_at: string;
  collector_name: string;
  is_voided: number;
  void_reason: string;
  voided_by: number | null;
  voided_by_name: string | null;
  voided_at: string | null;
}

export interface AppSettings {
  bank_bin: string;
  bank_short_name: string;
  bank_account_no: string;
  bank_account_name: string;
  transfer_template: string;
  zalo_template: string;
  company_name: string;
}

export interface ExcelBillRowInput {
  stt: number;
  customer_code: string;
  customer_name: string;
  address: string;
  old_index: number;
  new_index: number;
  consumption: number;
  base_amount: number;
  tax_amount: number;
  amount_due: number;
}

export interface ExcelPreviewResponse {
  billType: BillType;
  periodCode: string;
  detectedHeaderRow: number;
  totalRawRows: number;
  validRows: ExcelBillRowInput[];
  warnings: { rowNumber: number; message: string }[];
  errors: { rowNumber: number; message: string }[];
  duplicateInFile: string[];
  summary: {
    totalConsumption: number;
    totalBaseAmount: number;
    totalTaxAmount: number;
    totalAmountDue: number;
  };
  dbImpact: {
    willInsert: number;
    willUpdate: number;
    willSkipPaid: number;
  };
}

export interface CollectorReconciliation {
  user_id: number;
  full_name: string;
  username: string;
  payment_count: number;
  cash_total: number;
  transfer_total: number;
  grand_total: number;
}
