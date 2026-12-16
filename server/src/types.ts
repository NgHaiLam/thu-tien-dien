export type UserRole = 'ADMIN' | 'COLLECTOR';
export type BillType = 'SINH_HOAT' | 'KINH_DOANH';
export type BillStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
export type PeriodStatus = 'OPEN' | 'CLOSED';
export type PaymentMethod = 'CASH' | 'TRANSFER';

export interface UserRow {
  id: number;
  username: string;
  full_name: string;
  pin_hash: string;
  role: UserRole;
  is_active: number;
  created_at: string;
}

export interface SafeUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface BillingPeriodRow {
  code: string;
  year: number;
  month: number;
  status: PeriodStatus;
  closed_at: string | null;
  created_at: string;
}

export interface CustomerRow {
  customer_code: string;
  full_name: string;
  address: string;
  search_text: string;
  updated_at: string;
}

export interface BillRow {
  id: number;
  period_code: string;
  customer_code: string;
  bill_type: BillType;
  stt: number;
  old_index: number;
  new_index: number;
  consumption: number;
  base_amount: number;
  tax_amount: number;
  amount_due: number;
  paid_current: number;
  credit_applied: number;
  status: BillStatus;
  discrepancy_note: string;
  note_by: number | null;
  note_at: string | null;
  note_resolved: number;
  created_at: string;
  updated_at: string;
}

export interface CustomerPeriodDebtRow {
  id: number;
  period_code: string;
  customer_code: string;
  opening_debt: number;
  opening_debt_paid: number;
  overpayment_credit_used: number;
  new_overpayment: number;
  attached_bill_id: number | null;
  closing_debt: number;
  updated_at: string;
}

export interface PaymentRow {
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
  is_voided: number;
  void_reason: string;
  voided_by: number | null;
  voided_at: string | null;
}

export interface PaymentWithCollector extends PaymentRow {
  collector_name: string;
  voided_by_name: string | null;
}

export interface BillListItem {
  item_key: string; // "bill:<id>" or "debt:<customer_code>"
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
  amount_due: number; // PT tháng này
  opening_debt_shown: number; // >0: nợ cũ gắn vào hóa đơn này; 0 nếu không gắn
  opening_credit_shown: number; // >0: số dư trả thừa kỳ trước được khấu trừ ở hóa đơn này
  opening_debt_total: number; // tổng nợ cũ kỳ này của KH (để tham khảo)
  remaining_old_debt: number; // nợ cũ còn lại chưa trả
  old_debt_paid_off: boolean; // đã thanh toán hết nợ tháng trước
  old_debt_attached_elsewhere: boolean; // nợ cũ đã gắn sang hóa đơn khác (VD Sinh hoạt)
  attached_other_bill_type: BillType | null;
  paid_current: number;
  credit_applied: number;
  total_paid_on_item: number; // tổng thực thu (tiền mặt + CK) cho mục này
  total_due_initial: number; // tổng ban đầu cần thu của mục này
  total_remaining: number; // số tiền còn phải thu hiện tại (>= 0)
  closing_debt_customer: number; // dư nợ cuối kỳ của toàn KH
  status: BillStatus;
  discrepancy_note: string;
  note_by_name: string | null;
  note_at: string | null;
  note_resolved: boolean;
  last_payment_method: PaymentMethod | null;
  last_collector_name: string | null;
  last_collected_at: string | null;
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

export interface AppSettings {
  bank_bin: string;
  bank_short_name: string;
  bank_account_no: string;
  bank_account_name: string;
  transfer_template: string;
  zalo_template: string;
  company_name: string;
}
