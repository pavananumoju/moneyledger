import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  PieChart,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  Category,
  CurrencyCode,
  HouseholdMember,
  ScheduledOccurrence,
  Transaction,
} from '../types';
import { getTransactionPayments } from '../utils/backup';
import { formatDisplayMoney, getTransactionBalance, toISODate } from '../utils/finance';

interface AllocationItem {
  id: string;
  name: string;
  amount: number;
  budgetLimit: number;
  color: string;
  kindLabel: string;
}

export const CategoryAllocationChart: React.FC<{
  transactions: Transaction[];
  categories: Category[];
  currency: CurrencyCode;
  privacyMode?: boolean;
  onSelectCategory?: (categoryId: string) => void;
}> = ({ transactions, categories, currency, privacyMode = false, onSelectCategory }) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<'month' | 'all' | 'budget'>('all');

  const currentMonthPrefix = toISODate().slice(0, 7);

  const items = useMemo<AllocationItem[]>(() => {
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const catByName = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c]));
    const totals = new Map<
      string,
      { name: string; amount: number; budgetLimit: number; color: string; kindLabel: string }
    >();

    if (chartMode === 'budget') {
      for (const cat of categories) {
        if (cat.kind === 'income') continue;
        if (cat.budgetLimit > 0) {
          totals.set(cat.id, {
            name: cat.name,
            amount: 0,
            budgetLimit: cat.budgetLimit,
            color: cat.color || '#0D9488',
            kindLabel:
              cat.kind === 'event'
                ? 'Event Book'
                : cat.kind === 'fd'
                  ? 'Fixed Deposit'
                  : cat.kind === 'savings'
                    ? 'Savings'
                    : cat.kind === 'recurring'
                      ? 'Recurring'
                      : 'Spend',
          });
        }
      }
    }

    for (const tx of transactions) {
      if (tx.type === 'income') continue;
      if ((chartMode === 'budget' || chartMode === 'month') && !tx.date.startsWith(currentMonthPrefix)) continue;

      const cat =
        catMap.get(tx.categoryId) ||
        catByName.get((tx.categoryName || '').trim().toLowerCase());
      const resolvedId = cat?.id || tx.categoryId;
      const existing = totals.get(resolvedId);
      const kindLabel =
        tx.type === 'fd'
          ? 'Fixed Deposit'
          : tx.type === 'savings'
            ? 'Savings'
            : cat?.kind === 'event'
              ? 'Event Book'
              : cat?.kind === 'recurring'
                ? 'Recurring'
                : 'Spend';

      if (existing) {
        existing.amount += tx.amount;
      } else {
        totals.set(resolvedId, {
          name: cat?.name || tx.categoryName || 'Other',
          amount: tx.amount,
          budgetLimit: cat?.budgetLimit || 0,
          color:
            cat?.color ||
            (tx.type === 'fd' ? '#0F766E' : tx.type === 'savings' ? '#16A34A' : '#475569'),
          kindLabel,
        });
      }
    }

    return Array.from(totals.entries())
      .map(([id, val]) => ({ id, ...val }))
      .filter((item) => item.amount > 0 || item.budgetLimit > 0)
      .sort((a, b) => {
        if (chartMode === 'budget') {
          const aPct = a.budgetLimit > 0 ? a.amount / a.budgetLimit : 0;
          const bPct = b.budgetLimit > 0 ? b.amount / b.budgetLimit : 0;
          if (bPct !== aPct) return bPct - aPct;
        }
        return b.amount - a.amount;
      });
  }, [transactions, categories, chartMode, currentMonthPrefix]);

  const hasBudgets = useMemo(
    () => categories.some((c) => c.kind !== 'income' && c.budgetLimit > 0),
    [categories]
  );

  const grandTotal = useMemo(() => items.reduce((s, i) => s + i.amount, 0), [items]);
  const totalBudget = useMemo(
    () => items.reduce((s, i) => s + (i.budgetLimit > 0 ? i.budgetLimit : 0), 0),
    [items]
  );
  const activeItem = items.find((i) => i.id === hoveredId) || items[0] || null;

  const radius = 70;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    if (grandTotal <= 0) return [];
    const topItems = items.filter((i) => i.amount > 0).slice(0, 7);
    const gap = topItems.length > 1 ? 2 : 0;
    let offsetAcc = 0;
    return topItems.map((item) => {
      const fraction = item.amount / grandTotal;
      const length = fraction * circumference;
      const dashLength = gap > 0 ? Math.max(2, length - gap) : length;
      const seg = {
        ...item,
        fraction,
        dashArray: `${dashLength} ${circumference}`,
        dashOffset: -offsetAcc,
      };
      offsetAcc += length;
      return seg;
    });
  }, [items, grandTotal, circumference]);

  if (items.length === 0 && chartMode === 'all') {
    return (
      <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
        Log expenses, FDs, or savings to unlock category allocation charts.
      </div>
    );
  }

  return (
    <div className="space-y-4 min-w-0 w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`inline-grid ${hasBudgets ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800`}>
          <button
            type="button"
            onClick={() => setChartMode('month')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              chartMode === 'month'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => setChartMode('all')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              chartMode === 'all'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            All-Time
          </button>
          {hasBudgets && (
            <button
              type="button"
              onClick={() => setChartMode('budget')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                chartMode === 'budget'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              vs Budget
            </button>
          )}
        </div>
        {chartMode === 'budget' && totalBudget > 0 && (
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatDisplayMoney(grandTotal, currency, privacyMode)} /{' '}
            {formatDisplayMoney(totalBudget, currency, privacyMode)} budgeted
          </span>
        )}
      </div>

      {chartMode !== 'budget' ? (
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 sm:gap-6 items-center min-w-0 w-full">
          <div className="sm:col-span-5 min-w-0 flex items-center justify-center relative">
            <svg viewBox="0 0 200 200" className="w-48 h-48 -rotate-90 shrink-0">
              <circle
                cx="100"
                cy="100"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="20"
                className="text-slate-100 dark:text-slate-800"
              />
              {segments.map((seg) => (
                <motion.circle
                  key={seg.id}
                  cx="100"
                  cy="100"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={hoveredId === seg.id ? 24 : 20}
                  strokeDasharray={seg.dashArray}
                  strokeDashoffset={seg.dashOffset}
                  strokeLinecap="butt"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: hoveredId && hoveredId !== seg.id ? 0.45 : 1 }}
                  transition={{ duration: 0.2 }}
                  onMouseEnter={() => setHoveredId(seg.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    setHoveredId(seg.id);
                    onSelectCategory?.(seg.id);
                  }}
                  className="cursor-pointer transition-all"
                />
              ))}
            </svg>
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <button
                type="button"
                disabled={!activeItem || !onSelectCategory}
                onClick={() => activeItem && onSelectCategory?.(activeItem.id)}
                className="pointer-events-auto w-[96px] max-w-[96px] px-1 py-1 rounded-full text-center flex flex-col items-center hover:bg-slate-100/60 dark:hover:bg-slate-800/60 transition-colors disabled:pointer-events-none"
                title={activeItem ? `Open ${activeItem.name}` : undefined}
              >
                <span className="text-[11px] leading-tight font-medium text-slate-500 dark:text-slate-400 truncate w-full">
                  {activeItem ? activeItem.name : 'Total'}
                </span>
                <span className="text-xs sm:text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 truncate w-full">
                  {formatDisplayMoney(activeItem ? activeItem.amount : grandTotal, currency, privacyMode)}
                </span>
                {activeItem && grandTotal > 0 && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {Math.round((activeItem.amount / grandTotal) * 100)}%
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="sm:col-span-7 min-w-0 space-y-3">
            {items.slice(0, 6).map((item) => {
              const pct = grandTotal > 0 ? Math.round((item.amount / grandTotal) * 100) : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSelectCategory?.(item.id)}
                  className="w-full text-left group cursor-pointer min-w-0 rounded-lg p-1.5 -m-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1 min-w-0">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                        {item.name}
                      </span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0 whitespace-nowrap">
                        · {item.kindLabel}
                      </span>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 shrink-0 whitespace-nowrap inline-flex items-center gap-1">
                      {formatDisplayMoney(item.amount, currency, privacyMode)}
                      {onSelectCategory && (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors" />
                      )}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                      style={{
                        width: `${Math.max(3, pct)}%`,
                        backgroundColor: item.color,
                        transformOrigin: 'left',
                      }}
                      className="h-full rounded-full"
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          {items.slice(0, 6).map((item) => {
            const hasLimit = item.budgetLimit > 0;
            const rawPct = hasLimit ? Math.round((item.amount / item.budgetLimit) * 100) : 0;
            const barPct = hasLimit ? Math.min(100, rawPct) : item.amount > 0 ? 100 : 0;
            const isOver = hasLimit && item.amount > item.budgetLimit;
            const isNear = hasLimit && !isOver && rawPct >= 80;
            const remaining = hasLimit ? item.budgetLimit - item.amount : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectCategory?.(item.id)}
                className="w-full text-left min-w-0 rounded-xl p-2 -mx-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </span>
                    {hasLimit && (
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium shrink-0 whitespace-nowrap ${
                          isOver
                            ? 'text-rose-600 dark:text-rose-400'
                            : isNear
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {isOver || isNear ? (
                          <AlertTriangle className="w-3 h-3" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        {isOver ? `${rawPct}% · Over` : isNear ? `${rawPct}% · Near limit` : `${rawPct}% · On track`}
                      </span>
                    )}
                  </div>
                  <div className="font-mono tabular-nums text-right shrink-0 whitespace-nowrap">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatDisplayMoney(item.amount, currency, privacyMode)}
                    </span>
                    {hasLimit && (
                      <span className="text-slate-400 dark:text-slate-500">
                        {' '}
                        / {formatDisplayMoney(item.budgetLimit, currency, privacyMode)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isOver
                        ? 'bg-rose-500'
                        : isNear
                          ? 'bg-amber-500'
                          : ''
                    }`}
                    style={{
                      width: `${Math.max(item.amount > 0 ? 4 : 0, barPct)}%`,
                      ...(isOver || isNear ? {} : { backgroundColor: item.color }),
                    }}
                  />
                </div>
                {hasLimit && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {remaining >= 0
                      ? `${formatDisplayMoney(remaining, currency, privacyMode)} remaining this month`
                      : `${formatDisplayMoney(Math.abs(remaining), currency, privacyMode)} over target budget`}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface TrendBucket {
  label: string;
  subLabel?: string;
  tooltipLabel?: string;
  spends: number;
  savingsAndFd: number;
  projectedRecurring: number;
}

export const CashflowTrendChart: React.FC<{
  buckets: TrendBucket[];
  currency: CurrencyCode;
  privacyMode?: boolean;
  selectedIndex?: number | null;
  onSelectBucket?: (index: number) => void;
  alignSevenCols?: boolean;
}> = ({
  buckets,
  currency,
  privacyMode = false,
  selectedIndex = null,
  onSelectBucket,
  alignSevenCols = false,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const maxVal = useMemo(() => {
    let m = 0;
    for (const b of buckets) {
      const sum = b.spends + b.savingsAndFd + b.projectedRecurring;
      if (sum > m) m = sum;
    }
    return m || 1000;
  }, [buckets]);

  const effectiveIdx = hoveredIdx !== null ? hoveredIdx : selectedIndex;
  const activeBucket =
    effectiveIdx !== null && effectiveIdx !== undefined ? buckets[effectiveIdx] || null : null;

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" />
            Actual Spends
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
            Upcoming Recurring
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
            Savings &amp; FDs
          </span>
        </div>
        {activeBucket && (
          <div className="font-mono tabular-nums text-slate-800 dark:text-slate-200 max-w-full">
            {activeBucket.tooltipLabel || activeBucket.label}: Spend{' '}
            {formatDisplayMoney(activeBucket.spends, currency, privacyMode)} · Due{' '}
            {formatDisplayMoney(activeBucket.projectedRecurring, currency, privacyMode)} · Saved{' '}
            {formatDisplayMoney(activeBucket.savingsAndFd, currency, privacyMode)}
          </div>
        )}
      </div>

      <div
        className={
          alignSevenCols
            ? 'h-48 grid grid-cols-7 gap-1 sm:gap-1.5 items-end pt-3 border-b border-slate-200 dark:border-slate-800 pb-2 min-w-0'
            : 'h-48 flex items-end gap-1 sm:gap-2 pt-3 border-b border-slate-200 dark:border-slate-800 pb-2 min-w-0'
        }
      >
        {buckets.map((b, idx) => {
          const spendPct = (b.spends / maxVal) * 100;
          const recPct = (b.projectedRecurring / maxVal) * 100;
          const savPct = (b.savingsAndFd / maxVal) * 100;
          const isSelected = selectedIndex === idx;
          const isHovered = hoveredIdx === idx;

          return (
            <button
              key={`${b.label}-${b.subLabel || idx}`}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => {
                if (onSelectBucket) {
                  onSelectBucket(idx);
                } else {
                  setHoveredIdx(isHovered ? null : idx);
                }
              }}
              className={`${
                alignSevenCols ? 'w-full' : 'flex-1'
              } min-w-0 h-full flex flex-col justify-end items-center group focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded-xl py-1 px-0.5 transition-colors ${
                isSelected
                  ? 'bg-teal-50/80 dark:bg-teal-950/40 ring-1 ring-teal-500/40'
                  : isHovered
                    ? 'bg-slate-100/80 dark:bg-slate-800/60'
                    : ''
              }`}
            >
              <div className="w-full max-w-[34px] flex-1 flex flex-col justify-end gap-0.5 pb-1.5">
                {savPct > 0 && (
                  <motion.div
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ duration: 0.3 }}
                    style={{ height: `${Math.max(4, savPct)}%`, transformOrigin: 'bottom' }}
                    className="w-full rounded-t-sm bg-emerald-500"
                  />
                )}
                {recPct > 0 && (
                  <motion.div
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ duration: 0.3 }}
                    style={{ height: `${Math.max(4, recPct)}%`, transformOrigin: 'bottom' }}
                    className="w-full bg-amber-500/90"
                  />
                )}
                {spendPct > 0 && (
                  <motion.div
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ duration: 0.3 }}
                    style={{ height: `${Math.max(4, spendPct)}%`, transformOrigin: 'bottom' }}
                    className="w-full rounded-b-sm bg-teal-600"
                  />
                )}
                {spendPct === 0 && recPct === 0 && savPct === 0 && (
                  <div className="w-full h-1 rounded-full bg-slate-200 dark:bg-slate-800" />
                )}
              </div>
              <span
                className={`text-[10px] sm:text-[11px] font-semibold truncate max-w-full leading-tight ${
                  isSelected
                    ? 'text-teal-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {b.label}
              </span>
              {b.subLabel && (
                <span className="text-[9px] sm:text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate max-w-full leading-tight mt-0.5">
                  {b.subLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export function buildMonthlyProjectionBuckets(
  transactions: Transaction[],
  occurrences: ScheduledOccurrence[],
  year: number,
  month0: number
): TrendBucket[] {
  const daysInMonth = new Date(year, month0 + 1, 0).getDate();
  const ranges = [
    { label: '1–7', start: 1, end: 7 },
    { label: '8–14', start: 8, end: 14 },
    { label: '15–21', start: 15, end: 21 },
    { label: `22–${daysInMonth}`, start: 22, end: daysInMonth },
  ];

  const monthStr = `${year}-${String(month0 + 1).padStart(2, '0')}`;

  return ranges.map((r) => {
    let spends = 0;
    let savingsAndFd = 0;
    let projectedRecurring = 0;

    for (const tx of transactions) {
      if (!tx.date.startsWith(monthStr)) continue;
      const day = Number(tx.date.slice(8, 10));
      if (day >= r.start && day <= r.end) {
        if (tx.type === 'expense') spends += tx.amount;
        if (tx.type === 'savings' || tx.type === 'fd') savingsAndFd += tx.amount;
      }
    }

    for (const occ of occurrences) {
      if (!occ.dueDate.startsWith(monthStr)) continue;
      const day = Number(occ.dueDate.slice(8, 10));
      if (day >= r.start && day <= r.end) {
        if (occ.type === 'expense') projectedRecurring += occ.amount;
        else savingsAndFd += occ.amount;
      }
    }

    return { label: r.label, spends, savingsAndFd, projectedRecurring };
  });
}

type AnalyticsTabId = 'breakdown' | 'monthly_cashflow' | 'daily_pulse' | 'six_month_trend' | 'partners';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function shiftYm(ym: string, deltaMonths: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatYmLabel(ym: string, short = false): string {
  const [yStr, mStr] = ym.split('-');
  const mIdx = Math.max(0, Math.min(11, Number(mStr) - 1));
  return `${short ? SHORT_MONTHS[mIdx] : FULL_MONTHS[mIdx]} ${short ? yStr.slice(2) : yStr}`;
}

export const HomepageAnalyticsHub: React.FC<{
  transactions: Transaction[];
  categories: Category[];
  members: HouseholdMember[];
  currency: CurrencyCode;
  privacyMode?: boolean;
  onSelectCategory?: (categoryId: string) => void;
  onOpenBooks?: () => void;
}> = ({
  transactions,
  categories,
  members,
  currency,
  privacyMode = false,
  onSelectCategory,
  onOpenBooks,
}) => {
  const currentYm = toISODate().slice(0, 7);
  const [activeTab, setActiveTab] = useState<AnalyticsTabId>('monthly_cashflow');
  const [selectedYm, setSelectedYm] = useState<string>(currentYm);
  const [cashflowCatFilter, setCashflowCatFilter] = useState<'all' | 'income' | 'expense' | 'savings'>('all');
  const [hoveredMonthYm, setHoveredMonthYm] = useState<string | null>(null);
  const [hoveredFlowStep, setHoveredFlowStep] = useState<string | null>(null);
  const [selectedPulseDay, setSelectedPulseDay] = useState<number | null>(null);
  const [partnerScopePeriod, setPartnerScopePeriod] = useState<'month' | 'all'>('month');

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  // Aggregate monthly metrics using actual payment tranches
  const monthlyData = useMemo(() => {
    const monthTotals = new Map<
      string,
      {
        ym: string;
        income: number;
        expense: number;
        savings: number;
        shared: number;
        personal: number;
        pendingCreated: number;
        byCategory: Map<
          string,
          { id: string; name: string; color: string; amount: number; kind: 'income' | 'expense' | 'savings' }
        >;
        byMemberShared: Map<string, { uid: string; name: string; amount: number }>;
        byMemberAll: Map<string, { uid: string; name: string; amount: number }>;
      }
    >();

    const getBucket = (ym: string) => {
      let b = monthTotals.get(ym);
      if (!b) {
        b = {
          ym,
          income: 0,
          expense: 0,
          savings: 0,
          shared: 0,
          personal: 0,
          pendingCreated: 0,
          byCategory: new Map(),
          byMemberShared: new Map(),
          byMemberAll: new Map(),
        };
        monthTotals.set(ym, b);
      }
      return b;
    };

    for (const tx of transactions) {
      const cat = catMap.get(tx.categoryId);
      const pending = tx.type !== 'income' ? getTransactionBalance(tx) : 0;
      if (pending > 0) {
        const txYm = (tx.balanceDueDate || tx.date).slice(0, 7);
        getBucket(txYm).pendingCreated += pending;
      }

      const payments = getTransactionPayments(tx, members);
      const kindGroup: 'income' | 'expense' | 'savings' =
        tx.type === 'income' ? 'income' : tx.type === 'savings' || tx.type === 'fd' ? 'savings' : 'expense';

      for (const p of payments) {
        const ym = p.date.slice(0, 7);
        const bucket = getBucket(ym);
        if (kindGroup === 'income') bucket.income += p.amount;
        else if (kindGroup === 'savings') bucket.savings += p.amount;
        else bucket.expense += p.amount;

        if (tx.type !== 'income') {
          if (tx.scope === 'shared') {
            bucket.shared += p.amount;
            const prevMem = bucket.byMemberShared.get(p.paidByUid);
            if (prevMem) prevMem.amount += p.amount;
            else bucket.byMemberShared.set(p.paidByUid, { uid: p.paidByUid, name: p.paidByName, amount: p.amount });
          } else {
            bucket.personal += p.amount;
          }

          const prevAll = bucket.byMemberAll.get(p.paidByUid);
          if (prevAll) prevAll.amount += p.amount;
          else bucket.byMemberAll.set(p.paidByUid, { uid: p.paidByUid, name: p.paidByName, amount: p.amount });
        }

        const catKey = `${kindGroup}:${tx.categoryId}`;
        const prevCat = bucket.byCategory.get(catKey);
        if (prevCat) {
          prevCat.amount += p.amount;
        } else {
          bucket.byCategory.set(catKey, {
            id: tx.categoryId,
            name: cat?.name || tx.categoryName || 'Other',
            color:
              cat?.color ||
              (kindGroup === 'income' ? '#16A34A' : kindGroup === 'savings' ? '#0D9488' : '#475569'),
            amount: p.amount,
            kind: kindGroup,
          });
        }
      }
    }

    return monthTotals;
  }, [transactions, members, catMap]);

  const selectedMonthStats = useMemo(() => {
    const b = monthlyData.get(selectedYm);
    const income = Math.round((b?.income || 0) * 100) / 100;
    const expense = Math.round((b?.expense || 0) * 100) / 100;
    const savings = Math.round((b?.savings || 0) * 100) / 100;
    const totalOutflow = expense + savings;
    const netLeft = Math.round((income - totalOutflow) * 100) / 100;
    const savingsRate = income > 0 ? Math.round((savings / income) * 100) : null;
    const categoriesList = b
      ? Array.from(b.byCategory.values())
          .filter((c) => cashflowCatFilter === 'all' || c.kind === cashflowCatFilter)
          .sort((aItem, bItem) => bItem.amount - aItem.amount)
      : [];

    return {
      income,
      expense,
      savings,
      totalOutflow,
      netLeft,
      savingsRate,
      pendingDue: Math.round((b?.pendingCreated || 0) * 100) / 100,
      categoriesList,
    };
  }, [monthlyData, selectedYm, cashflowCatFilter]);

  const sixMonthSeries = useMemo(() => {
    const list: Array<{
      ym: string;
      shortLabel: string;
      fullLabel: string;
      income: number;
      expense: number;
      savings: number;
      net: number;
      savingsRate: number | null;
    }> = [];
    for (let i = -5; i <= 0; i++) {
      const ym = shiftYm(currentYm, i);
      const b = monthlyData.get(ym);
      const income = Math.round((b?.income || 0) * 100) / 100;
      const expense = Math.round((b?.expense || 0) * 100) / 100;
      const savings = Math.round((b?.savings || 0) * 100) / 100;
      list.push({
        ym,
        shortLabel: SHORT_MONTHS[Math.max(0, Math.min(11, Number(ym.slice(5, 7)) - 1))],
        fullLabel: formatYmLabel(ym, false),
        income,
        expense,
        savings,
        net: Math.round((income - expense - savings) * 100) / 100,
        savingsRate: income > 0 ? Math.round((savings / income) * 100) : null,
      });
    }
    return list;
  }, [monthlyData, currentYm]);

  const activeTrendMonth = useMemo(() => {
    const targetYm = hoveredMonthYm || selectedYm;
    return (
      sixMonthSeries.find((m) => m.ym === targetYm) ||
      sixMonthSeries[sixMonthSeries.length - 1]
    );
  }, [sixMonthSeries, hoveredMonthYm, selectedYm]);

  const partnerScopeStats = useMemo(() => {
    let shared = 0;
    let personal = 0;
    const byMemberShared = new Map<string, { uid: string; name: string; amount: number }>();
    const byMemberAll = new Map<string, { uid: string; name: string; amount: number }>();

    for (const m of members) {
      byMemberShared.set(m.uid, { uid: m.uid, name: m.displayName, amount: 0 });
      byMemberAll.set(m.uid, { uid: m.uid, name: m.displayName, amount: 0 });
    }

    const buckets =
      partnerScopePeriod === 'month'
        ? [monthlyData.get(selectedYm)].filter((x): x is NonNullable<typeof x> => Boolean(x))
        : Array.from(monthlyData.values());

    for (const b of buckets) {
      shared += b.shared;
      personal += b.personal;
      for (const [uid, entry] of b.byMemberShared) {
        const prev = byMemberShared.get(uid);
        if (prev) prev.amount += entry.amount;
        else byMemberShared.set(uid, { ...entry });
      }
      for (const [uid, entry] of b.byMemberAll) {
        const prev = byMemberAll.get(uid);
        if (prev) prev.amount += entry.amount;
        else byMemberAll.set(uid, { ...entry });
      }
    }

    const total = shared + personal;
    const sharedMembers = Array.from(byMemberShared.values()).sort((a, b) => b.amount - a.amount);
    const allMembers = Array.from(byMemberAll.values()).sort((a, b) => b.amount - a.amount);
    return { shared, personal, total, sharedMembers, allMembers };
  }, [monthlyData, partnerScopePeriod, selectedYm, members]);

  const dailyPulseStats = useMemo(() => {
    const [yStr, mStr] = selectedYm.split('-');
    const y = Number(yStr);
    const m0 = Math.max(0, Number(mStr) - 1);
    const daysInMonth = new Date(y, m0 + 1, 0).getDate();
    const daily = Array.from({ length: daysInMonth }, (_, i) => ({
      day: i + 1,
      dateStr: `${selectedYm}-${String(i + 1).padStart(2, '0')}`,
      expense: 0,
      savings: 0,
      income: 0,
      cumOutflow: 0,
      count: 0,
    }));

    for (const tx of transactions) {
      const payments = getTransactionPayments(tx, members);
      for (const p of payments) {
        if (!p.date.startsWith(selectedYm)) continue;
        const dIdx = Number(p.date.slice(8, 10)) - 1;
        if (dIdx < 0 || dIdx >= daysInMonth) continue;
        daily[dIdx].count += 1;
        if (tx.type === 'income') daily[dIdx].income += p.amount;
        else if (tx.type === 'savings' || tx.type === 'fd') daily[dIdx].savings += p.amount;
        else daily[dIdx].expense += p.amount;
      }
    }

    let running = 0;
    let peakDay = daily[0];
    let noSpendDays = 0;
    let totalExpense = 0;
    for (const d of daily) {
      running = Math.round((running + d.expense + d.savings) * 100) / 100;
      d.cumOutflow = running;
      totalExpense += d.expense;
      if (d.expense + d.savings > peakDay.expense + peakDay.savings) peakDay = d;
      if (d.expense === 0) noSpendDays += 1;
    }

    const maxDaily = Math.max(...daily.map((d) => d.expense + d.savings), 100);
    const maxCum = Math.max(running, selectedMonthStats.income, 1000);
    const avgDailyExpense = Math.round((totalExpense / Math.max(1, daysInMonth)) * 100) / 100;

    return {
      daysInMonth,
      daily,
      peakDay,
      noSpendDays,
      avgDailyExpense,
      maxDaily,
      maxCum,
      totalOutflow: running,
    };
  }, [transactions, members, selectedYm, selectedMonthStats.income]);

  const tabs: Array<{ id: AnalyticsTabId; label: string; icon: React.ReactNode }> = [
    { id: 'monthly_cashflow', label: 'Salary & Flow', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'daily_pulse', label: 'Daily Pulse', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'six_month_trend', label: '6-Month Trend', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'breakdown', label: 'Category Split', icon: <PieChart className="w-3.5 h-3.5" /> },
    { id: 'partners', label: 'Partners & Scope', icon: <Users className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4 min-w-0 w-full">
      {/* Header + Action */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Household Charts &amp; Monthly Cashflow
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track salary vs expenses &amp; savings, multi-month trends, and category splits
          </p>
        </div>
        {onOpenBooks && (
          <button
            type="button"
            onClick={onOpenBooks}
            className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0 pt-0.5"
          >
            Open Books
          </button>
        )}
      </div>

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-full">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 min-w-[110px] min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Monthly Salary vs Expenses vs Savings */}
      {activeTab === 'monthly_cashflow' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedYm((ym) => shiftYm(ym, -1))}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="min-w-[128px] text-center text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                {formatYmLabel(selectedYm, false)}
              </span>
              <button
                type="button"
                onClick={() => setSelectedYm((ym) => shiftYm(ym, 1))}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              {selectedYm !== currentYm && (
                <button
                  type="button"
                  onClick={() => setSelectedYm(currentYm)}
                  className="ml-1 px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 text-[11px] font-medium hover:underline"
                >
                  This Month
                </button>
              )}
            </div>

            {selectedMonthStats.savingsRate !== null && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold font-mono tabular-nums">
                Savings Rate: {selectedMonthStats.savingsRate}%
              </span>
            )}
          </div>

          {/* 4 Metric Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 min-w-0">
              <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 truncate">
                Salary / Income
              </p>
              <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 truncate">
                {formatDisplayMoney(selectedMonthStats.income, currency, privacyMode)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 min-w-0">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                Expenses
              </p>
              <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                {formatDisplayMoney(selectedMonthStats.expense, currency, privacyMode)}
              </p>
            </div>
            <div className="rounded-xl border border-teal-200/70 dark:border-teal-900/50 bg-teal-50/50 dark:bg-teal-950/20 p-3 min-w-0">
              <p className="text-[11px] font-medium text-teal-800 dark:text-teal-300 truncate">
                Savings &amp; FDs
              </p>
              <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-teal-700 dark:text-teal-300 truncate">
                {formatDisplayMoney(selectedMonthStats.savings, currency, privacyMode)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 min-w-0">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {selectedMonthStats.income > 0 ? 'Net Unspent' : 'Total Outflow'}
              </p>
              <p
                className={`mt-1 text-sm sm:text-base font-bold font-mono tabular-nums truncate ${
                  selectedMonthStats.income > 0
                    ? selectedMonthStats.netLeft >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {selectedMonthStats.income > 0
                  ? `${selectedMonthStats.netLeft >= 0 ? '+' : '-'}${formatDisplayMoney(
                      Math.abs(selectedMonthStats.netLeft),
                      currency,
                      privacyMode
                    )}`
                  : formatDisplayMoney(selectedMonthStats.totalOutflow, currency, privacyMode)}
              </p>
            </div>
          </div>

          {/* Interactive Salary -> Expenses -> Savings -> Net Comparison Chart */}
          {(selectedMonthStats.income > 0 || selectedMonthStats.totalOutflow > 0) && (() => {
            const denom = Math.max(selectedMonthStats.income, selectedMonthStats.totalOutflow, 1);
            const expPct = Math.round((selectedMonthStats.expense / denom) * 100);
            const savPct = Math.round((selectedMonthStats.savings / denom) * 100);
            const remPct =
              selectedMonthStats.income > selectedMonthStats.totalOutflow
                ? Math.max(0, 100 - expPct - savPct)
                : 0;

            const flowColumns = [
              {
                id: 'income',
                label: 'Salary / In',
                amount: selectedMonthStats.income,
                barClass: 'bg-emerald-500',
                badgeText: selectedMonthStats.income > 0 ? '100% baseline' : 'No income logged',
              },
              {
                id: 'expense',
                label: 'Expenses',
                amount: selectedMonthStats.expense,
                barClass: 'bg-amber-500',
                badgeText:
                  selectedMonthStats.income > 0
                    ? `${Math.round((selectedMonthStats.expense / selectedMonthStats.income) * 100)}% of income`
                    : `${expPct}% of outflow`,
              },
              {
                id: 'savings',
                label: 'Savings & FD',
                amount: selectedMonthStats.savings,
                barClass: 'bg-teal-600',
                badgeText:
                  selectedMonthStats.income > 0
                    ? `${Math.round((selectedMonthStats.savings / selectedMonthStats.income) * 100)}% of income`
                    : `${savPct}% of outflow`,
              },
              {
                id: 'net',
                label: selectedMonthStats.netLeft >= 0 ? 'Net Unspent' : 'Over Income',
                amount: Math.abs(selectedMonthStats.netLeft),
                barClass: selectedMonthStats.netLeft >= 0 ? 'bg-sky-500' : 'bg-rose-500',
                badgeText:
                  selectedMonthStats.income > 0
                    ? `${Math.round((Math.abs(selectedMonthStats.netLeft) / selectedMonthStats.income) * 100)}% ${selectedMonthStats.netLeft >= 0 ? 'left' : 'deficit'}`
                    : 'vs outflow',
              },
            ];
            const maxCol = Math.max(...flowColumns.map((c) => c.amount), 1);
            const activeFlow = flowColumns.find((c) => c.id === hoveredFlowStep) || null;

            return (
              <div className="space-y-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">
                    {selectedMonthStats.income > 0
                      ? 'Salary → Expenses → Savings Flow'
                      : 'Monthly Outflow Breakdown'}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {activeFlow
                      ? `${activeFlow.label}: ${formatDisplayMoney(activeFlow.amount, currency, privacyMode)} (${activeFlow.badgeText})`
                      : 'Hover or tap bars to inspect'}
                  </span>
                </div>

                {/* Vertical Interactive Bars */}
                <div className="h-36 grid grid-cols-4 gap-2 sm:gap-3 items-end pt-2 border-b border-slate-200/80 dark:border-slate-700/80 pb-2">
                  {flowColumns.map((col) => {
                    const hPct = col.amount > 0 ? Math.max(8, Math.round((col.amount / maxCol) * 100)) : 2;
                    const isFocused = hoveredFlowStep === col.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onMouseEnter={() => setHoveredFlowStep(col.id)}
                        onMouseLeave={() => setHoveredFlowStep(null)}
                        onClick={() => setHoveredFlowStep(isFocused ? null : col.id)}
                        className={`h-full flex flex-col justify-end items-center rounded-xl py-1 px-1 transition-colors ${
                          isFocused
                            ? 'bg-white dark:bg-slate-900 ring-1 ring-teal-500/40 shadow-sm'
                            : 'hover:bg-white/70 dark:hover:bg-slate-900/50'
                        }`}
                      >
                        <span className="text-[10px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200 truncate max-w-full mb-1">
                          {formatDisplayMoney(col.amount, currency, privacyMode)}
                        </span>
                        <div className="w-full flex-1 flex items-end justify-center pb-1">
                          <motion.div
                            initial={{ scaleY: 0 }}
                            animate={{ scaleY: 1 }}
                            transition={{ duration: 0.3 }}
                            style={{ height: `${hPct}%`, transformOrigin: 'bottom' }}
                            className={`w-full max-w-[36px] rounded-t-md ${
                              col.amount > 0 ? col.barClass : 'bg-slate-200 dark:bg-slate-700'
                            }`}
                          />
                        </div>
                        <span className="text-[10px] sm:text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate max-w-full">
                          {col.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Proportional Allocation Bar */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                        Expenses ({expPct}%)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" />
                        Savings ({savPct}%)
                      </span>
                      {remPct > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                          Remaining ({remPct}%)
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-3 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex gap-0.5">
                    {expPct > 0 && (
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${expPct}%` }}
                        transition={{ duration: 0.35 }}
                        className="h-full bg-amber-500"
                        title={`Expenses: ${formatDisplayMoney(selectedMonthStats.expense, currency, privacyMode)}`}
                      />
                    )}
                    {savPct > 0 && (
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${savPct}%` }}
                        transition={{ duration: 0.35 }}
                        className="h-full bg-teal-600"
                        title={`Savings & FDs: ${formatDisplayMoney(selectedMonthStats.savings, currency, privacyMode)}`}
                      />
                    )}
                    {remPct > 0 && (
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${remPct}%` }}
                        transition={{ duration: 0.35 }}
                        className="h-full bg-emerald-400/85"
                        title={`Remaining: ${formatDisplayMoney(selectedMonthStats.netLeft, currency, privacyMode)}`}
                      />
                    )}
                  </div>
                </div>
                {selectedMonthStats.pendingDue > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                    Note: {formatDisplayMoney(selectedMonthStats.pendingDue, currency, privacyMode)} in pending advance balances is also scheduled/tracked.
                  </p>
                )}
              </div>
            );
          })()}

          {/* Category Breakdown for Selected Month */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Top Categories in {formatYmLabel(selectedYm, true)}
              </p>
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'income', label: 'Income' },
                    { id: 'expense', label: 'Expenses' },
                    { id: 'savings', label: 'Savings' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCashflowCatFilter(f.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                      cashflowCatFilter === f.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {selectedMonthStats.categoriesList.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No {cashflowCatFilter === 'all' ? 'entries' : cashflowCatFilter} recorded in{' '}
                {formatYmLabel(selectedYm, false)}.
              </p>
            ) : (
              <div className="space-y-2.5">
                {selectedMonthStats.categoriesList.slice(0, 6).map((item) => {
                  const maxCatAmt = selectedMonthStats.categoriesList[0]?.amount || 1;
                  const barPct = Math.max(4, Math.round((item.amount / maxCatAmt) * 100));
                  return (
                    <button
                      key={`${item.kind}-${item.id}`}
                      type="button"
                      onClick={() => onSelectCategory?.(item.id)}
                      className="w-full text-left group rounded-lg p-1.5 -m-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs mb-1">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate group-hover:text-teal-600 dark:group-hover:text-teal-400">
                            {item.name}
                          </span>
                          <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                            {item.kind}
                          </span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                          {formatDisplayMoney(item.amount, currency, privacyMode)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${barPct}%`, backgroundColor: item.color }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Daily Pulse & Cumulative Spend Pace for Selected Month */}
      {activeTab === 'daily_pulse' && (() => {
        const activeDay =
          dailyPulseStats.daily.find((d) => d.day === selectedPulseDay) ||
          (dailyPulseStats.peakDay.expense + dailyPulseStats.peakDay.savings > 0
            ? dailyPulseStats.peakDay
            : dailyPulseStats.daily[0]);
        const svgW = 310;
        const svgH = 72;
        const points = dailyPulseStats.daily
          .map((d, i) => {
            const x =
              dailyPulseStats.daysInMonth > 1
                ? (i / (dailyPulseStats.daysInMonth - 1)) * svgW
                : svgW / 2;
            const y = svgH - (d.cumOutflow / Math.max(1, dailyPulseStats.maxCum)) * (svgH - 8) - 4;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ');
        const incomeLineY =
          selectedMonthStats.income > 0
            ? svgH - (selectedMonthStats.income / Math.max(1, dailyPulseStats.maxCum)) * (svgH - 8) - 4
            : null;

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYm((ym) => shiftYm(ym, -1));
                    setSelectedPulseDay(null);
                  }}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="min-w-[128px] text-center text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                  {formatYmLabel(selectedYm, false)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYm((ym) => shiftYm(ym, 1));
                    setSelectedPulseDay(null);
                  }}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  Expenses
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" />
                  Savings
                </span>
              </div>
            </div>

            {/* 3 Quick Monthly Insights */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 min-w-0">
                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">Daily Avg Spend</p>
                <p className="mt-0.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                  {formatDisplayMoney(dailyPulseStats.avgDailyExpense, currency, privacyMode)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 min-w-0">
                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">Peak Outflow Day</p>
                <p className="mt-0.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300 truncate">
                  {dailyPulseStats.peakDay.expense + dailyPulseStats.peakDay.savings > 0
                    ? `Day ${dailyPulseStats.peakDay.day} (${formatDisplayMoney(
                        dailyPulseStats.peakDay.expense + dailyPulseStats.peakDay.savings,
                        currency,
                        privacyMode
                      )})`
                    : '—'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 min-w-0">
                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">Zero-Spend Days</p>
                <p className="mt-0.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
                  {dailyPulseStats.noSpendDays} / {dailyPulseStats.daysInMonth}d
                </p>
              </div>
            </div>

            {/* Selected Day Inspector Pill */}
            {activeDay && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {SHORT_MONTHS[Math.max(0, Number(selectedYm.slice(5, 7)) - 1)]} {activeDay.day}
                </span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-[11px]">
                  <span className="text-amber-700 dark:text-amber-300">
                    Exp: {formatDisplayMoney(activeDay.expense, currency, privacyMode)}
                  </span>
                  <span className="text-teal-700 dark:text-teal-300">
                    Sav: {formatDisplayMoney(activeDay.savings, currency, privacyMode)}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300 font-semibold">
                    Cum. Outflow: {formatDisplayMoney(activeDay.cumOutflow, currency, privacyMode)}
                  </span>
                </div>
              </div>
            )}

            {/* Day-by-Day Bar Chart */}
            <div className="h-32 flex items-end gap-[2px] sm:gap-1 pt-2 border-b border-slate-200 dark:border-slate-800 pb-1.5">
              {dailyPulseStats.daily.map((d) => {
                const expH =
                  d.expense > 0 ? Math.max(6, Math.round((d.expense / dailyPulseStats.maxDaily) * 100)) : 0;
                const savH =
                  d.savings > 0 ? Math.max(6, Math.round((d.savings / dailyPulseStats.maxDaily) * 100)) : 0;
                const isSelected = activeDay?.day === d.day;
                return (
                  <button
                    key={d.day}
                    type="button"
                    onMouseEnter={() => setSelectedPulseDay(d.day)}
                    onClick={() => setSelectedPulseDay(d.day)}
                    title={`${d.dateStr}: Exp ${formatDisplayMoney(d.expense, currency, privacyMode)}`}
                    className={`flex-1 h-full flex flex-col justify-end items-center rounded-sm transition-colors ${
                      isSelected
                        ? 'bg-teal-100/70 dark:bg-teal-900/40'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="w-full flex-1 flex flex-col justify-end gap-[1px] pb-1">
                      {savH > 0 && (
                        <div
                          style={{ height: `${savH}%` }}
                          className="w-full rounded-t-[2px] bg-teal-600"
                        />
                      )}
                      {expH > 0 && (
                        <div
                          style={{ height: `${expH}%` }}
                          className="w-full rounded-t-[2px] bg-amber-500"
                        />
                      )}
                      {expH === 0 && savH === 0 && (
                        <div className="w-full h-[2px] rounded-full bg-slate-200 dark:bg-slate-800" />
                      )}
                    </div>
                    <span className="text-[8px] sm:text-[9px] font-mono text-slate-400 dark:text-slate-500 leading-none">
                      {d.day === 1 || d.day % 5 === 0 || d.day === dailyPulseStats.daysInMonth ? d.day : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Cumulative Outflow Curve vs Monthly Salary */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Cumulative Monthly Outflow Curve</span>
                {selectedMonthStats.income > 0 && (
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    Dashed = Salary ({formatDisplayMoney(selectedMonthStats.income, currency, privacyMode)})
                  </span>
                )}
              </div>
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-16 overflow-visible">
                {incomeLineY !== null && (
                  <line
                    x1="0"
                    y1={incomeLineY}
                    x2={svgW}
                    y2={incomeLineY}
                    stroke="#10B981"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                )}
                <polyline
                  fill="none"
                  stroke="#0D9488"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={points}
                />
              </svg>
            </div>
          </div>
        );
      })()}

      {/* TAB 3: 6-Month Salary vs Expenses vs Savings Trend */}
      {activeTab === 'six_month_trend' && (() => {
        const maxBarVal = Math.max(
          ...sixMonthSeries.flatMap((m) => [m.income, m.expense, m.savings]),
          1000
        );
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                  Income / Salary
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  Expenses
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" />
                  Savings &amp; FDs
                </span>
              </div>
              {activeTrendMonth && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYm(activeTrendMonth.ym);
                    setActiveTab('monthly_cashflow');
                  }}
                  className="text-[11px] font-semibold text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap"
                >
                  Inspect {activeTrendMonth.fullLabel} →
                </button>
              )}
            </div>

            {activeTrendMonth && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {activeTrendMonth.fullLabel}
                </span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-[11px]">
                  <span className="text-emerald-700 dark:text-emerald-300">
                    In: {formatDisplayMoney(activeTrendMonth.income, currency, privacyMode)}
                  </span>
                  <span className="text-amber-700 dark:text-amber-300">
                    Exp: {formatDisplayMoney(activeTrendMonth.expense, currency, privacyMode)}
                  </span>
                  <span className="text-teal-700 dark:text-teal-300">
                    Sav: {formatDisplayMoney(activeTrendMonth.savings, currency, privacyMode)}
                  </span>
                  {activeTrendMonth.savingsRate !== null && (
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      ({activeTrendMonth.savingsRate}% saved)
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="h-52 grid grid-cols-6 gap-1.5 sm:gap-3 items-end pt-3 border-b border-slate-200 dark:border-slate-800 pb-2">
              {sixMonthSeries.map((m) => {
                const incH = m.income > 0 ? Math.max(5, Math.round((m.income / maxBarVal) * 100)) : 0;
                const expH = m.expense > 0 ? Math.max(5, Math.round((m.expense / maxBarVal) * 100)) : 0;
                const savH = m.savings > 0 ? Math.max(5, Math.round((m.savings / maxBarVal) * 100)) : 0;
                const isSelected = activeTrendMonth?.ym === m.ym;
                return (
                  <button
                    key={m.ym}
                    type="button"
                    onMouseEnter={() => setHoveredMonthYm(m.ym)}
                    onMouseLeave={() => setHoveredMonthYm(null)}
                    onClick={() => {
                      setSelectedYm(m.ym);
                      setHoveredMonthYm(m.ym);
                    }}
                    className={`h-full flex flex-col justify-end items-center rounded-xl py-1.5 px-1 transition-colors ${
                      isSelected
                        ? 'bg-teal-50/80 dark:bg-teal-950/35 ring-1 ring-teal-500/40'
                        : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="w-full flex-1 flex items-end justify-center gap-0.5 sm:gap-1 pb-1.5 px-0.5">
                      <motion.div
                        initial={{ scaleY: 0 }}
                        animate={{ scaleY: 1 }}
                        transition={{ duration: 0.3 }}
                        style={{ height: `${incH || 2}%`, transformOrigin: 'bottom' }}
                        className={`flex-1 max-w-[12px] rounded-t-sm ${
                          incH > 0 ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                      <motion.div
                        initial={{ scaleY: 0 }}
                        animate={{ scaleY: 1 }}
                        transition={{ duration: 0.3 }}
                        style={{ height: `${expH || 2}%`, transformOrigin: 'bottom' }}
                        className={`flex-1 max-w-[12px] rounded-t-sm ${
                          expH > 0 ? 'bg-amber-500' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                      <motion.div
                        initial={{ scaleY: 0 }}
                        animate={{ scaleY: 1 }}
                        transition={{ duration: 0.3 }}
                        style={{ height: `${savH || 2}%`, transformOrigin: 'bottom' }}
                        className={`flex-1 max-w-[12px] rounded-t-sm ${
                          savH > 0 ? 'bg-teal-600' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                    </div>
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      {m.shortLabel}
                    </span>
                    <span className="text-[9px] font-mono text-slate-400 dark:text-slate-500">
                      {m.ym.slice(2, 4)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* TAB 3: Existing Category Allocation Donut & Budget Progress */}
      {activeTab === 'breakdown' && (
        <CategoryAllocationChart
          transactions={transactions}
          categories={categories}
          currency={currency}
          privacyMode={privacyMode}
          onSelectCategory={onSelectCategory}
        />
      )}

      {/* TAB 4: Partners & Scope Split */}
      {activeTab === 'partners' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setPartnerScopePeriod('month')}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors ${
                  partnerScopePeriod === 'month'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {formatYmLabel(selectedYm, true)}
              </button>
              <button
                type="button"
                onClick={() => setPartnerScopePeriod('all')}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors ${
                  partnerScopePeriod === 'all'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All-Time
              </button>
            </div>
            {partnerScopePeriod === 'month' && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedYm((ym) => shiftYm(ym, -1))}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedYm((ym) => shiftYm(ym, 1))}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {partnerScopeStats.total === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No outflows recorded for this period yet.
            </p>
          ) : (
            <div className="space-y-4">
              {/* Shared vs Individual Bar */}
              <div className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Shared vs Individual Outflow
                  </span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                    {formatDisplayMoney(partnerScopeStats.total, currency, privacyMode)}
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    className="h-full bg-teal-600 transition-all"
                    style={{
                      width: `${Math.round(
                        (partnerScopeStats.shared / Math.max(1, partnerScopeStats.total)) * 100
                      )}%`,
                    }}
                  />
                  <div
                    className="h-full bg-indigo-500 transition-all"
                    style={{
                      width: `${Math.round(
                        (partnerScopeStats.personal / Math.max(1, partnerScopeStats.total)) * 100
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" />
                    Shared:{' '}
                    <strong className="font-mono">
                      {formatDisplayMoney(partnerScopeStats.shared, currency, privacyMode)}
                    </strong>{' '}
                    ({Math.round((partnerScopeStats.shared / Math.max(1, partnerScopeStats.total)) * 100)}%)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" />
                    Individual:{' '}
                    <strong className="font-mono">
                      {formatDisplayMoney(partnerScopeStats.personal, currency, privacyMode)}
                    </strong>{' '}
                    ({Math.round((partnerScopeStats.personal / Math.max(1, partnerScopeStats.total)) * 100)}%)
                  </span>
                </div>
              </div>

              {/* Partner Shared Contributions */}
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Shared Household Contributions by Partner
                </p>
                {partnerScopeStats.sharedMembers.map((m, idx) => {
                  const pct =
                    partnerScopeStats.shared > 0
                      ? Math.round((m.amount / partnerScopeStats.shared) * 100)
                      : 0;
                  const barColor = idx === 0 ? '#0D9488' : idx === 1 ? '#D97706' : '#6366F1';
                  return (
                    <div key={m.uid} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {m.name}
                        </span>
                        <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                          {formatDisplayMoney(m.amount, currency, privacyMode)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${Math.max(m.amount > 0 ? 4 : 0, pct)}%`, backgroundColor: barColor }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
