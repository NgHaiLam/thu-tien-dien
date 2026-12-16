import React from 'react';
import { BillStatus, BillType } from '../types';

export const StatusBadge: React.FC<{ status: BillStatus; size?: 'sm' | 'md' }> = ({
  status,
  size = 'sm',
}) => {
  const pad = size === 'md' ? 'px-3 py-1 text-sm' : 'px-2.5 py-0.5 text-xs';
  if (status === 'PAID') {
    return (
      <span
        className={`inline-flex items-center rounded-full font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200 ${pad}`}
      >
        Đã thu
      </span>
    );
  }
  if (status === 'PARTIAL') {
    return (
      <span
        className={`inline-flex items-center rounded-full font-semibold bg-amber-100 text-amber-900 border border-amber-300 ${pad}`}
      >
        Nợ một phần
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-full font-semibold bg-rose-100 text-rose-800 border border-rose-200 ${pad}`}
    >
      Chưa thu
    </span>
  );
};

export const BillTypeBadge: React.FC<{ type: BillType | 'NO_CU' }> = ({ type }) => {
  if (type === 'SINH_HOAT') {
    return (
      <span className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold bg-sky-100 text-sky-800 border border-sky-200">
        Sinh hoạt
      </span>
    );
  }
  if (type === 'KINH_DOANH') {
    return (
      <span className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold bg-purple-100 text-purple-800 border border-purple-200">
        Kinh doanh
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold bg-orange-100 text-orange-800 border border-orange-200">
      Chỉ nợ cũ
    </span>
  );
};
