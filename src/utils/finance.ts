import type {
  Category,
  CurrencyCode,
  RecurringFrequency,
  RecurringObligation,
  ScheduledOccurrence,
  Transaction,
  TransactionScope,
} from '../types';

export function getCategoryScope(
  cat: Pick<Category, 'id' | 'name' | 'kind' | 'scope'>
): TransactionScope {
  if (cat.scope === 'personal') return 'personal';
  if (cat.scope === 'shared') return 'shared';
  if (cat.id.startsWith('cat_ft_')) return 'personal';
  const lower = (cat.name || '').toLowerCase();
  const isExplicitShared =
    cat.kind === 'event' ||
    lower.includes('pregnancy') ||
    lower.includes('baby shower') ||
    lower.includes('babyshower');
  return isExplicitShared ? 'shared' : 'personal';
}

export function isCategoryActive(
  cat?: Pick<Category, 'isActive'> | null
): boolean {
  return cat?.isActive !== false;
}

export function getCurrencySymbol(_currency: CurrencyCode = 'INR'): string {
  return '₹';
}

export function formatMoney(amount: number, _currency: CurrencyCode = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function formatDisplayMoney(
  amount: number,
  currency: CurrencyCode = 'INR',
  hidden = false
): string {
  if (hidden) return '₹••••';
  return formatMoney(amount, currency);
}

export function getTransactionBalance(
  tx: Pick<Transaction, 'amount' | 'totalAmount'>
): number {
  if (!tx.totalAmount || !Number.isFinite(tx.totalAmount) || tx.totalAmount <= tx.amount) {
    return 0;
  }
  return Math.round((tx.totalAmount - tx.amount) * 100) / 100;
}

export function getPendingBalancesSummary(transactions: Transaction[]): {
  count: number;
  pendingTotal: number;
  items: Transaction[];
} {
  const items = transactions
    .filter((tx) => tx.type !== 'income' && getTransactionBalance(tx) > 0)
    .sort((a, b) => {
      const ad = a.balanceDueDate || '9999-99-99';
      const bd = b.balanceDueDate || '9999-99-99';
      if (ad !== bd) return ad.localeCompare(bd);
      return b.date.localeCompare(a.date);
    });
  const pendingTotal = items.reduce((s, tx) => s + getTransactionBalance(tx), 0);
  return { count: items.length, pendingTotal, items };
}

export function formatDayGroupLabel(dateStr: string, todayStr: string = toISODate()): string {
  if (dateStr === todayStr) return 'Today';
  const diff = diffDays(dateStr, todayStr);
  if (diff === 1) return 'Yesterday';
  if (diff === -1) return 'Tomorrow';
  const d = parseISODate(dateStr);
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function toISODate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseISODate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatShortDate(dateStr: string): string {
  const d = parseISODate(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatFullDate(dateStr: string): string {
  const d = parseISODate(dateStr);
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const a = parseISODate(fromDateStr).getTime();
  const b = parseISODate(toDateStr).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function addMonthsClamped(date: Date, months: number): Date {
  const year = date.getFullYear();
  const month = date.getMonth() + months;
  const day = date.getDate();
  const targetFirst = new Date(year, month, 1);
  const lastDayOfTargetMonth = new Date(
    targetFirst.getFullYear(),
    targetFirst.getMonth() + 1,
    0
  ).getDate();
  return new Date(
    targetFirst.getFullYear(),
    targetFirst.getMonth(),
    Math.min(day, lastDayOfTargetMonth)
  );
}

export function addFrequency(dateStr: string, frequency: RecurringFrequency): string {
  const d = parseISODate(dateStr);
  switch (frequency) {
    case 'weekly':
      d.setDate(d.getDate() + 7);
      return toISODate(d);
    case 'monthly':
      return toISODate(addMonthsClamped(d, 1));
    case 'quarterly':
      return toISODate(addMonthsClamped(d, 3));
    case 'half_yearly':
      return toISODate(addMonthsClamped(d, 6));
    case 'yearly':
      return toISODate(addMonthsClamped(d, 12));
  }
}

export function frequencyLabel(freq: RecurringFrequency): string {
  switch (freq) {
    case 'weekly':
      return 'Weekly';
    case 'monthly':
      return 'Monthly';
    case 'quarterly':
      return 'Quarterly';
    case 'half_yearly':
      return 'Half-Yearly';
    case 'yearly':
      return 'Yearly';
  }
}

export function getTransactionRecurrence(
  tx: Pick<Transaction, 'title' | 'categoryId' | 'recurringId' | 'notes'>,
  recurringList: RecurringObligation[] = []
): RecurringFrequency | null {
  if (tx.recurringId) {
    const byId = recurringList.find((r) => r.id === tx.recurringId);
    if (byId) return byId.frequency;
  }

  const notesLower = (tx.notes || '').toLowerCase();
  const scheduledMatch = notesLower.match(
    /\bscheduled\s+(weekly|monthly|quarterly|half_yearly|half-yearly|yearly)\b/
  );
  if (scheduledMatch) {
    const raw = scheduledMatch[1].replace(/-/g, '_') as RecurringFrequency;
    return raw;
  }

  const cleanTitle = (tx.title || '').trim().toLowerCase();
  if (cleanTitle && recurringList.length > 0) {
    const exactMatch = recurringList.find(
      (r) =>
        r.title.trim().toLowerCase() === cleanTitle &&
        (!tx.categoryId || r.categoryId === tx.categoryId)
    );
    if (exactMatch) return exactMatch.frequency;

    const titleOnly = recurringList.filter((r) => r.title.trim().toLowerCase() === cleanTitle);
    if (titleOnly.length === 1) return titleOnly[0].frequency;
  }

  return null;
}

export function projectRecurringInRange(
  recurringList: RecurringObligation[],
  startDateStr: string,
  endDateStr: string,
  referenceTodayStr: string = toISODate()
): ScheduledOccurrence[] {
  const occurrences: ScheduledOccurrence[] = [];

  for (const rec of recurringList) {
    if (!rec.isActive || !rec.nextDueDate) continue;
    let cursor = rec.nextDueDate;
    let guard = 0;

    // Roll forward if cursor is strictly before startDateStr
    while (cursor < startDateStr && guard < 120) {
      cursor = addFrequency(cursor, rec.frequency);
      guard++;
    }

    while (cursor <= endDateStr && guard < 240) {
      occurrences.push({
        recurringId: rec.id,
        title: rec.title,
        amount: rec.amount,
        dueDate: cursor,
        frequency: rec.frequency,
        type: rec.type,
        scope: rec.scope,
        categoryId: rec.categoryId,
        categoryName: rec.categoryName,
        ownerName: rec.ownerName,
        isTaxDeductible: rec.isTaxDeductible,
        daysUntilDue: diffDays(referenceTodayStr, cursor),
      });
      cursor = addFrequency(cursor, rec.frequency);
      guard++;
    }
  }

  return occurrences.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function getOverdueRecurring(
  recurringList: RecurringObligation[],
  referenceTodayStr: string = toISODate()
): ScheduledOccurrence[] {
  return recurringList
    .filter((rec) => rec.isActive && rec.nextDueDate && rec.nextDueDate < referenceTodayStr)
    .map((rec) => ({
      recurringId: rec.id,
      title: rec.title,
      amount: rec.amount,
      dueDate: rec.nextDueDate,
      frequency: rec.frequency,
      type: rec.type,
      scope: rec.scope,
      categoryId: rec.categoryId,
      categoryName: rec.categoryName,
      ownerName: rec.ownerName,
      isTaxDeductible: rec.isTaxDeductible,
      daysUntilDue: diffDays(referenceTodayStr, rec.nextDueDate),
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function getWeekBounds(anchorDate: Date): { start: string; end: string; days: string[] } {
  const start = new Date(anchorDate);
  const day = start.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diffToMon);
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    days.push(toISODate(d));
  }
  return { start: days[0], end: days[6], days };
}

export function getMonthBounds(year: number, monthIndex0: number): { start: string; end: string } {
  const first = new Date(year, monthIndex0, 1);
  const last = new Date(year, monthIndex0 + 1, 0);
  return { start: toISODate(first), end: toISODate(last) };
}

export function getYearBounds(year: number): { start: string; end: string } {
  return { start: `${year}-01-01`, end: `${year}-12-31` };
}

export function exportTransactionsCSV(
  transactions: Transaction[],
  _currency: CurrencyCode,
  filename: string,
  options?: {
    categories?: Category[];
    recurring?: RecurringObligation[];
  }
): void {
  const catMap = new Map((options?.categories || []).map((c) => [c.id, c]));
  const catByName = new Map(
    (options?.categories || []).map((c) => [c.name.trim().toLowerCase(), c])
  );
  const recurringList = options?.recurring || [];
  const recMap = new Map(recurringList.map((r) => [r.id, r]));

  const headers = [
    'Date',
    'Title',
    'Type',
    'Category / Event Book',
    'Category Kind',
    'Category Scope',
    'Category Active',
    'Category Closed (Read-Only)',
    'Category Budget Limit (INR)',
    'Category Split Ratio (%)',
    'Scope',
    'Payment Status',
    'Paid in Full Toggle',
    'Pending Balance Toggle',
    'Is Advance / Pay-Later',
    'Is Zero-Advance Booking',
    'Is Multi-Payer / Split',
    'Has Additional Charges',
    'Has Tip',
    'Is Recurring',
    'Paid By',
    'All Payers',
    'Payment Count',
    'Paid Amount (INR)',
    'Base Amount (INR)',
    'Total Bill (INR)',
    'Additional Charges (INR)',
    'Additional Note',
    'Tip (INR)',
    'Tip Note',
    'Pending Balance (INR)',
    'Balance Due Date',
    'Recurrence Frequency',
    'Recurring Rule Name',
    'Recurring Rule ID',
    'Tax Deductible',
    'Payment Breakdown',
    'Notes',
    'Receipt Summary',
    'Entry ID',
    'Category ID',
    'Paid By UID',
    'Created By UID',
  ];

  const escapeCsv = (val: string | number | boolean | undefined): string => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = transactions.map((tx) => {
    const pending = getTransactionBalance(tx);
    const cat =
      catMap.get(tx.categoryId) ||
      catByName.get((tx.categoryName || '').trim().toLowerCase());
    const rec = tx.recurringId ? recMap.get(tx.recurringId) : undefined;
    const freq = getTransactionRecurrence(tx, recurringList);
    const paymentsArr = Array.isArray(tx.payments) ? tx.payments : [];
    const isMultiPayer = paymentsArr.length > 1;
    const isZeroAdvance = tx.type !== 'income' && tx.amount <= 0 && pending > 0;
    const isAdvance = Boolean(tx.totalAmount && (tx.totalAmount > tx.amount || pending > 0));
    const isPaidInFull = tx.type !== 'income' && pending === 0;
    const hasPending = tx.type !== 'income' && pending > 0;
    const hasExtra = Boolean(tx.additionalAmount && tx.additionalAmount > 0);
    const hasTip = Boolean(tx.tipAmount && tx.tipAmount > 0);
    const isRecurring = Boolean(freq || tx.recurringId);
    const totalBill = tx.totalAmount && tx.totalAmount > 0 ? Math.max(tx.totalAmount, tx.amount) : tx.amount;
    const extras = (tx.additionalAmount || 0) + (tx.tipAmount || 0);
    const baseAmount = Math.max(0, Math.round((totalBill - extras) * 100) / 100);
    const paymentStatus =
      tx.type === 'income'
        ? 'Received'
        : isZeroAdvance
          ? 'Unpaid (₹0 Advance)'
          : pending > 0
            ? 'Pending Balance'
            : 'Paid in Full';

    const breakdown =
      paymentsArr.length > 0
        ? paymentsArr
            .map(
              (p) =>
                `${p.paidByName}: ${p.amount} (${p.date}${p.label ? ` · ${p.label}` : ''}${p.note ? ` · ${p.note}` : ''})`
            )
            .join(' | ')
        : '';
    const allPayers =
      paymentsArr.length > 1
        ? Array.from(new Set(paymentsArr.map((p) => p.paidByName))).join(' + ')
        : tx.paidByName;
    const paymentCount = paymentsArr.length > 0 ? paymentsArr.length : tx.amount > 0 ? 1 : 0;

    return [
      escapeCsv(tx.date),
      escapeCsv(tx.title),
      escapeCsv(tx.type.toUpperCase()),
      escapeCsv(tx.categoryName),
      escapeCsv(cat ? cat.kind : ''),
      escapeCsv(cat ? getCategoryScope(cat) : ''),
      escapeCsv(cat ? (isCategoryActive(cat) ? 'Yes' : 'No') : ''),
      escapeCsv(cat ? (isCategoryActive(cat) ? 'No' : 'Yes') : ''),
      escapeCsv(cat ? cat.budgetLimit : ''),
      escapeCsv(cat ? cat.splitRatio : ''),
      escapeCsv(tx.scope),
      escapeCsv(paymentStatus),
      escapeCsv(isPaidInFull ? 'Yes' : 'No'),
      escapeCsv(hasPending ? 'Yes' : 'No'),
      escapeCsv(isAdvance ? 'Yes' : 'No'),
      escapeCsv(isZeroAdvance ? 'Yes' : 'No'),
      escapeCsv(isMultiPayer ? 'Yes' : 'No'),
      escapeCsv(hasExtra ? 'Yes' : 'No'),
      escapeCsv(hasTip ? 'Yes' : 'No'),
      escapeCsv(isRecurring ? 'Yes' : 'No'),
      escapeCsv(allPayers),
      escapeCsv(allPayers),
      escapeCsv(paymentCount),
      escapeCsv(tx.amount),
      escapeCsv(baseAmount),
      escapeCsv(totalBill),
      escapeCsv(tx.additionalAmount || 0),
      escapeCsv(tx.additionalNote || ''),
      escapeCsv(tx.tipAmount || 0),
      escapeCsv(tx.tipNote || ''),
      escapeCsv(pending),
      escapeCsv(pending > 0 ? tx.balanceDueDate || '' : ''),
      escapeCsv(freq ? frequencyLabel(freq) : 'One-Time'),
      escapeCsv(rec?.title || ''),
      escapeCsv(tx.recurringId || ''),
      escapeCsv(tx.isTaxDeductible ? 'Yes' : 'No'),
      escapeCsv(breakdown),
      escapeCsv(tx.notes),
      escapeCsv(tx.receiptSummary || ''),
      escapeCsv(tx.id),
      escapeCsv(tx.categoryId),
      escapeCsv(tx.paidByUid),
      escapeCsv(tx.createdByUid || ''),
    ];
  });

  const csvContent =
    '\uFEFF' + [headers.map(escapeCsv).join(','), ...rows.map((r) => r.join(','))].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const STARTER_CATEGORIES = [
  {
    name: 'SIPs',
    kind: 'savings' as const,
    color: '#0D9488',
    icon: 'piggy-bank',
    budgetLimit: 100000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'Family Events & Milestones',
    kind: 'event' as const,
    color: '#D97706',
    icon: 'gift',
    budgetLimit: 75000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'EMIs & Loans',
    kind: 'recurring' as const,
    color: '#2563EB',
    icon: 'landmark',
    budgetLimit: 45000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'Insurance',
    kind: 'recurring' as const,
    color: '#059669',
    icon: 'shield',
    budgetLimit: 60000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'FDs & Savings',
    kind: 'fd' as const,
    color: '#0F766E',
    icon: 'piggy-bank',
    budgetLimit: 50000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'Subscriptions',
    kind: 'recurring' as const,
    color: '#7C3AED',
    icon: 'receipt',
    budgetLimit: 30000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'Daily Living & Groceries',
    kind: 'expense' as const,
    color: '#475569',
    icon: 'shopping-bag',
    budgetLimit: 25000,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
  {
    name: 'Salary & Household Income',
    kind: 'income' as const,
    color: '#16A34A',
    icon: 'wallet',
    budgetLimit: 0,
    splitRatio: 50,
    isTaxDeductibleDefault: false,
  },
];

export function triggerHaptic(ms: number = 10): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore unsupported environments
    }
  }
}

export function formatRelativeTime(ts: unknown): string {
  if (!ts) return 'Just now';
  let ms = 0;
  if (typeof ts === 'number') {
    ms = ts;
  } else if (ts instanceof Date) {
    ms = ts.getTime();
  } else if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    ms = (ts as { toMillis: () => number }).toMillis();
  } else if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    ms = (ts as { seconds: number }).seconds * 1000;
  }
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function getMonthPaceComparison(transactions: Transaction[], today: Date = new Date()): {
  thisMonthToDate: number;
  lastMonthSamePeriod: number;
  deltaAmount: number;
  deltaPct: number | null;
} {
  const y = today.getFullYear();
  const m = today.getMonth();
  const day = today.getDate();

  const curPrefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  const curEnd = toISODate(today);

  const prevDate = new Date(y, m - 1, 1);
  const prevY = prevDate.getFullYear();
  const prevM = prevDate.getMonth();
  const prevDaysInMonth = new Date(prevY, prevM + 1, 0).getDate();
  const prevClampedDay = Math.min(day, prevDaysInMonth);
  const prevStart = `${prevY}-${String(prevM + 1).padStart(2, '0')}-01`;
  const prevEnd = `${prevY}-${String(prevM + 1).padStart(2, '0')}-${String(prevClampedDay).padStart(2, '0')}`;

  let thisMonthToDate = 0;
  let lastMonthSamePeriod = 0;

  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    const tranches =
      Array.isArray(tx.payments) && tx.payments.length > 0
        ? tx.payments.map((p) => ({ date: p.date || tx.date, amount: p.amount }))
        : [{ date: tx.date, amount: tx.amount }];
    for (const p of tranches) {
      if (p.date >= `${curPrefix}-01` && p.date <= curEnd) {
        thisMonthToDate += p.amount;
      } else if (p.date >= prevStart && p.date <= prevEnd) {
        lastMonthSamePeriod += p.amount;
      }
    }
  }

  const deltaAmount = thisMonthToDate - lastMonthSamePeriod;
  const deltaPct =
    lastMonthSamePeriod > 0 ? Math.round((deltaAmount / lastMonthSamePeriod) * 100) : null;

  return { thisMonthToDate, lastMonthSamePeriod, deltaAmount, deltaPct };
}

