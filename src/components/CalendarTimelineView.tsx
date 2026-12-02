import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUp, ArrowUpRight, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Plus, Repeat2 } from 'lucide-react';
import type {
  Category,
  CurrencyCode,
  RecurringObligation,
  TimeViewMode,
  Transaction,
} from '../types';
import {
  formatDisplayMoney,
  formatShortDate,
  frequencyLabel,
  getMonthBounds,
  getTransactionBalance,
  getTransactionRecurrence,
  getWeekBounds,
  getYearBounds,
  projectRecurringInRange,
  toISODate,
} from '../utils/finance';
import {
  buildMonthlyProjectionBuckets,
  CashflowTrendChart,
  type TrendBucket,
} from './InteractiveCharts';
import { getTransactionPayments } from '../utils/backup';

interface CalendarTimelineViewProps {
  transactions: Transaction[];
  recurring: RecurringObligation[];
  categories: Category[];
  currency: CurrencyCode;
  privacyMode?: boolean;
  onAddOnDate: (dateStr: string) => void;
  onEditTx: (tx: Transaction) => void;
  onOpenMonthInLedger?: (year: number, monthIndex0: number) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const CalendarTimelineView: React.FC<CalendarTimelineViewProps> = ({
  transactions,
  recurring,
  currency,
  privacyMode = false,
  onAddOnDate,
  onEditTx,
  onOpenMonthInLedger,
}) => {
  const [mode, setMode] = useState<TimeViewMode>('monthly');
  const [monthlySubView, setMonthlySubView] = useState<'grid' | 'trend'>('grid');
  const [monthlyInspectorScope, setMonthlyInspectorScope] = useState<'day' | 'month'>('day');
  const [anchor, setAnchor] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => toISODate());
  const [selectedYearMonthIdx, setSelectedYearMonthIdx] = useState<number>(() =>
    new Date().getMonth()
  );

  const calendarTopRef = useRef<HTMLElement | null>(null);
  const dayInspectorRef = useRef<HTMLDivElement | null>(null);
  const yearMonthInspectorRef = useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = useRef<number | null>(null);

  const scrollToRef = useCallback(
    (
      ref: React.RefObject<HTMLElement | null>,
      delayMs = 60,
      block: ScrollLogicalPosition = 'start'
    ) => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = null;
        window.requestAnimationFrame(() => {
          ref.current?.scrollIntoView({ behavior: 'smooth', block });
        });
      }, delayMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const year = anchor.getFullYear();
  const month0 = anchor.getMonth();
  const todayIso = toISODate();

  const shiftPeriod = (dir: -1 | 1) => {
    const next = new Date(anchor);
    if (mode === 'weekly') {
      next.setDate(next.getDate() + dir * 7);
      const nextWeek = getWeekBounds(next);
      setSelectedDay(nextWeek.days.includes(todayIso) ? todayIso : nextWeek.start);
    } else if (mode === 'yearly') {
      next.setFullYear(next.getFullYear() + dir);
    } else {
      next.setMonth(next.getMonth() + dir);
      const nextPrefix = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
      setSelectedDay(todayIso.startsWith(nextPrefix) ? todayIso : `${nextPrefix}-01`);
    }
    setAnchor(next);
  };

  const isViewingCurrentPeriod = useMemo(() => {
    const now = new Date();
    if (mode === 'yearly') {
      return year === now.getFullYear() && selectedYearMonthIdx === now.getMonth();
    }
    if (mode === 'weekly') {
      const w = getWeekBounds(anchor);
      return (
        todayIso >= w.start &&
        todayIso <= w.end &&
        (w.days.includes(selectedDay) ? selectedDay === todayIso : true)
      );
    }
    return year === now.getFullYear() && month0 === now.getMonth() && selectedDay === todayIso;
  }, [mode, anchor, year, month0, selectedDay, todayIso, selectedYearMonthIdx]);

  const jumpToToday = () => {
    const now = new Date();
    setAnchor(now);
    setSelectedDay(todayIso);
    setSelectedYearMonthIdx(now.getMonth());
  };

  const bounds = useMemo(() => {
    if (mode === 'weekly') {
      const w = getWeekBounds(anchor);
      return { start: w.start, end: w.end, days: w.days };
    }
    if (mode === 'yearly') {
      const y = getYearBounds(year);
      return { start: y.start, end: y.end, days: [] as string[] };
    }
    const m = getMonthBounds(year, month0);
    return { start: m.start, end: m.end, days: [] as string[] };
  }, [mode, anchor, year, month0]);

  const calendarEntries = useMemo<Array<Transaction & { _sourceTx: Transaction; _entryKey: string }>>(
    () =>
      transactions.flatMap((tx) => {
        if (Array.isArray(tx.payments) && tx.payments.length > 1) {
          const tranches = getTransactionPayments(tx);
          return tranches.map((p, idx) => ({
            ...tx,
            title: p.label ? `${tx.title} (${p.label})` : tx.title,
            amount: p.amount,
            date: p.date,
            paidByUid: p.paidByUid,
            paidByName: p.paidByName,
            totalAmount: undefined,
            balanceDueDate: undefined,
            _sourceTx: tx,
            _entryKey: `${tx.id}_${p.id || idx}`,
          }));
        }
        return [{ ...tx, _sourceTx: tx, _entryKey: tx.id }];
      }),
    [transactions]
  );

  const periodTxs = useMemo(
    () =>
      calendarEntries
        .filter((t) => t.date >= bounds.start && t.date <= bounds.end)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [calendarEntries, bounds]
  );

  const periodOccurrences = useMemo(
    () => projectRecurringInRange(recurring, bounds.start, bounds.end),
    [recurring, bounds]
  );

  const periodTotals = useMemo(() => {
    let spent = 0;
    let saved = 0;
    let income = 0;
    for (const tx of periodTxs) {
      if (tx.type === 'expense') spent += tx.amount;
      else if (tx.type === 'savings' || tx.type === 'fd') saved += tx.amount;
      else if (tx.type === 'income') income += tx.amount;
    }
    const upcomingRecurring = periodOccurrences.reduce((s, o) => s + o.amount, 0);
    return { spent, saved, income, upcomingRecurring };
  }, [periodTxs, periodOccurrences]);

  const trendBuckets = useMemo<TrendBucket[]>(() => {
    if (mode === 'weekly') {
      return bounds.days.map((dStr) => {
        const dayDate = new Date(dStr + 'T00:00:00');
        const label = dayDate.toLocaleDateString('en-US', { weekday: 'short' });
        const shortDate = formatShortDate(dStr);
        const spends = periodTxs
          .filter((t) => t.date === dStr && t.type === 'expense')
          .reduce((s, t) => s + t.amount, 0);
        const savingsAndFd = periodTxs
          .filter((t) => t.date === dStr && (t.type === 'savings' || t.type === 'fd'))
          .reduce((s, t) => s + t.amount, 0);
        const projectedRecurring = periodOccurrences
          .filter((o) => o.dueDate === dStr)
          .reduce((s, o) => s + o.amount, 0);
        return {
          label,
          subLabel: shortDate,
          tooltipLabel: `${label}, ${shortDate}`,
          spends,
          savingsAndFd,
          projectedRecurring,
        };
      });
    }

    if (mode === 'yearly') {
      return MONTH_NAMES.map((mName, idx) => {
        const prefix = `${year}-${String(idx + 1).padStart(2, '0')}`;
        const spends = periodTxs
          .filter((t) => t.date.startsWith(prefix) && t.type === 'expense')
          .reduce((s, t) => s + t.amount, 0);
        const savingsAndFd = periodTxs
          .filter((t) => t.date.startsWith(prefix) && (t.type === 'savings' || t.type === 'fd'))
          .reduce((s, t) => s + t.amount, 0);
        const projectedRecurring = periodOccurrences
          .filter((o) => o.dueDate.startsWith(prefix))
          .reduce((s, o) => s + o.amount, 0);
        return {
          label: mName.slice(0, 3),
          tooltipLabel: `${mName} ${year}`,
          spends,
          savingsAndFd,
          projectedRecurring,
        };
      });
    }

    return buildMonthlyProjectionBuckets(periodTxs, periodOccurrences, year, month0);
  }, [mode, bounds, periodTxs, periodOccurrences, year, month0]);

  const calendarCells = useMemo(() => {
    const firstDayOfWeek = new Date(year, month0, 1).getDay();
    const daysInMonth = new Date(year, month0 + 1, 0).getDate();
    const cells: Array<{ dateStr: string | null; dayNum?: number }> = [];
    for (let i = 0; i < firstDayOfWeek; i++) cells.push({ dateStr: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateStr, dayNum: d });
    }
    return cells;
  }, [year, month0]);

  const activeSelectedDay = useMemo(() => {
    if (mode === 'weekly' && bounds.days.length > 0) {
      if (bounds.days.includes(selectedDay)) return selectedDay;
      return bounds.days.includes(todayIso) ? todayIso : bounds.days[0];
    }
    return selectedDay;
  }, [mode, bounds.days, selectedDay, todayIso]);

  const selectedWeekDayIdx = useMemo(() => {
    if (mode !== 'weekly') return null;
    const idx = bounds.days.indexOf(activeSelectedDay);
    return idx >= 0 ? idx : 0;
  }, [mode, bounds.days, activeSelectedDay]);

  const selectedDayTxs = useMemo(
    () => periodTxs.filter((t) => t.date === activeSelectedDay),
    [periodTxs, activeSelectedDay]
  );
  const selectedDayDue = useMemo(
    () => periodOccurrences.filter((o) => o.dueDate === activeSelectedDay),
    [periodOccurrences, activeSelectedDay]
  );
  const selectedDayBalancesDue = useMemo(
    () =>
      transactions.filter(
        (t) =>
          t.type !== 'income' &&
          t.balanceDueDate === activeSelectedDay &&
          getTransactionBalance(t) > 0
      ),
    [transactions, activeSelectedDay]
  );

  const selectedYearMonthSummary = useMemo(() => {
    if (mode !== 'yearly') return null;
    const prefix = `${year}-${String(selectedYearMonthIdx + 1).padStart(2, '0')}`;
    const monthTxs = periodTxs.filter((t) => t.date.startsWith(prefix));
    const monthOccs = periodOccurrences.filter((o) => o.dueDate.startsWith(prefix));
    let spent = 0;
    let saved = 0;
    let income = 0;
    const byCat = new Map<string, number>();

    for (const tx of monthTxs) {
      if (tx.type === 'expense') {
        spent += tx.amount;
        byCat.set(tx.categoryName, (byCat.get(tx.categoryName) || 0) + tx.amount);
      } else if (tx.type === 'savings' || tx.type === 'fd') {
        saved += tx.amount;
      } else if (tx.type === 'income') {
        income += tx.amount;
      }
    }
    const scheduled = monthOccs.reduce((s, o) => s + o.amount, 0);
    const topCategories = Array.from(byCat.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);

    return {
      monthName: MONTH_NAMES[selectedYearMonthIdx],
      txCount: monthTxs.length,
      monthTxs,
      spent,
      saved,
      income,
      scheduled,
      topCategories,
    };
  }, [mode, year, selectedYearMonthIdx, periodTxs, periodOccurrences]);

  const weekRangeLabel = useMemo(() => {
    const startYear = bounds.start.slice(0, 4);
    const endYear = bounds.end.slice(0, 4);
    const currentYear = String(new Date().getFullYear());
    if (startYear !== endYear) {
      return `${formatShortDate(bounds.start)}, ${startYear} – ${formatShortDate(bounds.end)}, ${endYear}`;
    }
    if (endYear !== currentYear) {
      return `${formatShortDate(bounds.start)} – ${formatShortDate(bounds.end)}, ${endYear}`;
    }
    return `${formatShortDate(bounds.start)} – ${formatShortDate(bounds.end)}`;
  }, [bounds.start, bounds.end]);

  const periodHeading = useMemo(() => {
    if (mode === 'weekly') return weekRangeLabel;
    if (mode === 'yearly') return `${year}`;
    return `${MONTH_NAMES[month0]} ${year}`;
  }, [mode, weekRangeLabel, year, month0]);

  const renderInspectorTxRow = (
    tx: Transaction & { _sourceTx: Transaction; _entryKey: string },
    includeDate: boolean
  ) => {
    const pending = getTransactionBalance(tx._sourceTx);
    const isPending = tx.type !== 'income' && pending > 0;
    const isPaidInFull = tx.type !== 'income' && pending === 0;
    const isZeroAdv = tx.amount <= 0 && pending > 0;
    const freq = getTransactionRecurrence(tx._sourceTx, recurring);
    return (
      <button
        key={tx._entryKey}
        type="button"
        onClick={() => onEditTx(tx._sourceTx)}
        className={`w-full py-2.5 flex items-start justify-between gap-2 text-left rounded-lg px-2 -mx-2 transition-colors ${
          isPending
            ? 'bg-amber-50/60 dark:bg-amber-950/20 hover:bg-amber-100/60 dark:hover:bg-amber-950/35'
            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
        }`}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <p
              className={`text-sm font-medium break-words leading-snug ${
                isPending
                  ? 'text-amber-950 dark:text-amber-100'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {tx.title}
            </p>
            {freq && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 text-[10px] font-semibold shrink-0">
                <Repeat2 className="w-2.5 h-2.5" />
                {frequencyLabel(freq)}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 break-words leading-snug">
            {includeDate ? `${formatShortDate(tx.date)} · ` : ''}
            {tx.categoryName} · {isZeroAdv ? 'Unpaid booking' : tx.paidByName}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
            {isPending ? (
              <span className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                {formatDisplayMoney(pending, currency, privacyMode)} balance due
              </span>
            ) : isPaidInFull ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                Paid in full
              </span>
            ) : null}
            {(tx._sourceTx.additionalAmount || 0) > 0 && (
              <span className="text-[11px] text-sky-600 dark:text-sky-400 font-medium">
                +{formatDisplayMoney(tx._sourceTx.additionalAmount || 0, currency, privacyMode)} extra
              </span>
            )}
            {(tx._sourceTx.tipAmount || 0) > 0 && (
              <span className="text-[11px] text-violet-600 dark:text-violet-400 font-medium">
                +{formatDisplayMoney(tx._sourceTx.tipAmount || 0, currency, privacyMode)} tip
              </span>
            )}
          </div>
        </div>
        <div className="text-right shrink-0">
          <span
            className={`block text-sm font-mono tabular-nums font-semibold ${
              isPending
                ? 'text-amber-700 dark:text-amber-300'
                : tx.type === 'income'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : tx.type === 'savings' || tx.type === 'fd'
                    ? 'text-teal-600 dark:text-teal-400'
                    : 'text-slate-900 dark:text-white'
            }`}
          >
            {tx.type === 'income' ? '+' : ''}
            {formatDisplayMoney(tx.amount, currency, privacyMode)}
          </span>
          {pending > 0 && tx._sourceTx.totalAmount ? (
            <span className="block text-[10px] font-mono tabular-nums text-amber-700/80 dark:text-amber-400/80">
              Total: {formatDisplayMoney(tx._sourceTx.totalAmount, currency, privacyMode)}
            </span>
          ) : ((tx._sourceTx.additionalAmount || 0) > 0 || (tx._sourceTx.tipAmount || 0) > 0) ? (
            <span className="block text-[10px] font-medium text-teal-700 dark:text-teal-300">
              Total incl.{' '}
              {(tx._sourceTx.tipAmount || 0) > 0 && (tx._sourceTx.additionalAmount || 0) > 0
                ? 'extra & tip'
                : (tx._sourceTx.tipAmount || 0) > 0
                  ? 'tip'
                  : 'extra'}
            </span>
          ) : null}
        </div>
      </button>
    );
  };

  const renderDayInspector = (showWeekdayPrefix: boolean, allowMonthToggle = false) => {
    const showMonthList = allowMonthToggle && monthlyInspectorScope === 'month';
    return (
      <div
        ref={dayInspectorRef}
        className="lg:col-span-5 min-w-0 scroll-mt-20 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-6 flex flex-col justify-between space-y-4"
      >
        <div className="space-y-3">
          <div className="lg:hidden flex items-center justify-end -mb-1">
            <button
              type="button"
              onClick={() => scrollToRef(calendarTopRef, 0, 'start')}
              className="text-[11px] font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
            >
              <ArrowUp className="w-3 h-3" />
              Back to {mode === 'weekly' ? 'Week' : 'Calendar'}
            </button>
          </div>
          {allowMonthToggle && (
            <div className="flex items-center justify-between gap-2">
              <div className="inline-grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setMonthlyInspectorScope('day')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    !showMonthList
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Selected Day
                </button>
                <button
                  type="button"
                  onClick={() => setMonthlyInspectorScope('month')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    showMonthList
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Month ({periodTxs.length})
                </button>
              </div>
              {showMonthList && onOpenMonthInLedger && (
                <button
                  type="button"
                  onClick={() => onOpenMonthInLedger(year, month0)}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  Open in Ledger
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {showMonthList ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {MONTH_NAMES[month0]} {year} Transactions
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {periodTxs.length} {periodTxs.length === 1 ? 'entry' : 'entries'} logged this month
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onAddOnDate(activeSelectedDay)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 active:scale-[0.98] transition-all inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Entry
                </button>
              </div>

              {periodTxs.length > 0 ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[360px] overflow-y-auto overscroll-contain pr-1">
                  {periodTxs.map((tx) => renderInspectorTxRow(tx, true))}
                </div>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No transactions logged in {MONTH_NAMES[month0]} {year}.
                  </p>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {showWeekdayPrefix
                      ? `${new Date(activeSelectedDay + 'T00:00:00').toLocaleDateString('en-US', {
                          weekday: 'short',
                        })}, ${formatShortDate(activeSelectedDay)}`
                      : formatShortDate(activeSelectedDay)}
                    {activeSelectedDay === todayIso ? ' · Today' : ''}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedDayTxs.length} logged · {selectedDayDue.length + selectedDayBalancesDue.length} scheduled
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onAddOnDate(activeSelectedDay)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 active:scale-[0.98] transition-all inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Entry
                </button>
              </div>

              {selectedDayBalancesDue.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    Balance Payments Due
                  </p>
                  {selectedDayBalancesDue.map((tx) => {
                    const pending = getTransactionBalance(tx);
                    return (
                      <button
                        key={`bal-${tx.id}`}
                        type="button"
                        onClick={() => onEditTx(tx)}
                        className="w-full flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-1.5 -mx-1.5 transition-colors"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {tx.title} (Balance Due)
                          </p>
                          <p className="text-slate-500 dark:text-slate-400 truncate">
                            {tx.categoryName} · Paid {formatDisplayMoney(tx.amount, currency, privacyMode)} of{' '}
                            {formatDisplayMoney(tx.totalAmount || tx.amount, currency, privacyMode)} · Tap to pay
                          </p>
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                          {formatDisplayMoney(pending, currency, privacyMode)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedDayDue.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    Scheduled Deductions
                  </p>
                  {selectedDayDue.map((occ) => (
                    <div
                      key={`${occ.recurringId}-${occ.dueDate}`}
                      className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 text-xs"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {occ.title}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 truncate">
                          {frequencyLabel(occ.frequency)} · {occ.categoryName} · {occ.ownerName}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                        {formatDisplayMoney(occ.amount, currency, privacyMode)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {selectedDayTxs.length > 0 ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedDayTxs.map((tx) => renderInspectorTxRow(tx, false))}
                </div>
              ) : (
                selectedDayDue.length === 0 &&
                selectedDayBalancesDue.length === 0 && (
                  <div className="py-6 text-center space-y-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No transactions or scheduled obligations on {formatShortDate(activeSelectedDay)}.
                    </p>
                    <button
                      type="button"
                      onClick={() => onAddOnDate(activeSelectedDay)}
                      className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                    >
                      Log entry for {formatShortDate(activeSelectedDay)}
                    </button>
                  </div>
                )
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <section
      ref={calendarTopRef}
      className="w-full min-w-0 scroll-mt-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
          <button
            type="button"
            onClick={() => shiftPeriod(-1)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Previous period"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white min-w-0 sm:min-w-[160px] text-center truncate">
            {periodHeading}
          </h3>
          <button
            type="button"
            onClick={() => shiftPeriod(1)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Next period"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {!isViewingCurrentPeriod && (
            <button
              type="button"
              onClick={jumpToToday}
              className="min-h-[36px] px-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 text-xs font-semibold hover:bg-teal-100/70 dark:hover:bg-teal-900/40 transition-colors whitespace-nowrap shrink-0"
            >
              Today
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-full sm:w-auto">
          {(
            [
              { id: 'weekly', label: 'Weekly' },
              { id: 'monthly', label: 'Monthly' },
              { id: 'yearly', label: 'Yearly' },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`relative min-h-[36px] px-2.5 sm:px-3.5 rounded-lg text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="timelineModePill"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Period metrics strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3 border-y border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Actual Spent</p>
          <p className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
            {formatDisplayMoney(periodTotals.spent, currency, privacyMode)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Scheduled Obligations</p>
          <p className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 truncate">
            {formatDisplayMoney(periodTotals.upcomingRecurring, currency, privacyMode)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Savings &amp; FDs</p>
          <p className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
            {formatDisplayMoney(periodTotals.saved, currency, privacyMode)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Income Logged</p>
          <p className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
            {formatDisplayMoney(periodTotals.income, currency, privacyMode)}
          </p>
        </div>
      </div>

      {mode === 'monthly' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMonthlyInspectorScope((prev) => (prev === 'month' ? 'day' : 'month'));
                  scrollToRef(dayInspectorRef, 60, 'start');
                }}
                className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-300 transition-colors"
                title="Click to toggle month entries list"
              >
                <CalendarDays className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <span className="font-semibold text-slate-900 dark:text-white">
                  {MONTH_NAMES[month0]} {year}
                </span>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="underline decoration-dotted underline-offset-2">
                  {periodTxs.length} {periodTxs.length === 1 ? 'entry' : 'entries'}
                </span>
              </button>

              <div className="inline-grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setMonthlySubView('grid')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    monthlySubView === 'grid'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Calendar Grid
                </button>
                <button
                  type="button"
                  onClick={() => setMonthlySubView('trend')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    monthlySubView === 'trend'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Weekly Pace
                </button>
              </div>
            </div>

            {monthlySubView === 'grid' ? (
              <div>
                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                    <div key={d} className="py-1">
                      {d}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {calendarCells.map((cell, idx) => {
                    if (!cell.dateStr) {
                      return <div key={`empty-${idx}`} className="h-14 sm:h-16" />;
                    }
                    const dayTxSum = periodTxs
                      .filter((t) => t.date === cell.dateStr && t.type === 'expense')
                      .reduce((s, t) => s + t.amount, 0);
                    const daySavedSum = periodTxs
                      .filter(
                        (t) =>
                          t.date === cell.dateStr && (t.type === 'savings' || t.type === 'fd')
                      )
                      .reduce((s, t) => s + t.amount, 0);
                    const dayDueCount =
                      periodOccurrences.filter((o) => o.dueDate === cell.dateStr).length +
                      transactions.filter(
                        (t) =>
                          t.type !== 'income' &&
                          t.balanceDueDate === cell.dateStr &&
                          getTransactionBalance(t) > 0
                      ).length;
                    const isSelected = activeSelectedDay === cell.dateStr;
                    const isToday = cell.dateStr === todayIso;

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() => {
                          setSelectedDay(cell.dateStr!);
                          setMonthlyInspectorScope('day');
                          scrollToRef(dayInspectorRef, 60, 'start');
                        }}
                        className={`min-w-0 overflow-hidden h-14 sm:h-16 rounded-xl border p-1 sm:p-1.5 flex flex-col justify-between items-start text-left transition-all ${
                          isSelected
                            ? 'border-teal-600 bg-teal-50/80 dark:bg-teal-950/50 dark:border-teal-500'
                            : isToday
                              ? 'border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/50'
                              : 'border-slate-100 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <span
                          className={`text-xs font-mono font-medium ${
                            isToday
                              ? 'text-teal-700 dark:text-teal-300 font-bold'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {cell.dayNum}
                        </span>
                        <div className="w-full min-w-0 space-y-0.5">
                          {dayTxSum > 0 ? (
                            <div className="text-[9px] sm:text-[10px] font-mono text-teal-700 dark:text-teal-300 truncate w-full">
                              {formatDisplayMoney(dayTxSum, currency, privacyMode)}
                            </div>
                          ) : (
                            daySavedSum > 0 && (
                              <div className="text-[9px] sm:text-[10px] font-mono text-emerald-600 dark:text-emerald-400 truncate w-full">
                                +{formatDisplayMoney(daySavedSum, currency, privacyMode)}
                              </div>
                            )
                          )}
                          {dayDueCount > 0 && (
                            <div className="text-[9px] sm:text-[10px] font-medium text-amber-600 dark:text-amber-400 truncate w-full">
                              {dayDueCount} due
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="pt-2">
                <CashflowTrendChart
                  buckets={trendBuckets}
                  currency={currency}
                  privacyMode={privacyMode}
                />
              </div>
            )}
          </div>

          {renderDayInspector(false, true)}
        </div>
      ) : mode === 'weekly' ? (
        <motion.div
          key={mode + periodHeading}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2 }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          {/* Left 7-column aligned Weekly Header + Date Strip + Trend Chart */}
          <div className="lg:col-span-7 min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs">
                <CalendarDays className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <span className="font-semibold text-slate-900 dark:text-white">
                  Week: {weekRangeLabel}
                </span>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {periodTxs.length} {periodTxs.length === 1 ? 'entry' : 'entries'} ·{' '}
                {periodOccurrences.length} due
              </span>
            </div>

            {/* 7-column day cards directly aligned above the 7 chart columns */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {bounds.days.map((dStr) => {
                const dayDate = new Date(dStr + 'T00:00:00');
                const weekday = dayDate.toLocaleDateString('en-US', { weekday: 'short' });
                const monthShort = dayDate.toLocaleDateString('en-US', { month: 'short' });
                const dayNum = dayDate.getDate();
                const dayTxSum = periodTxs
                  .filter((t) => t.date === dStr && t.type === 'expense')
                  .reduce((s, t) => s + t.amount, 0);
                const daySavedSum = periodTxs
                  .filter(
                    (t) => t.date === dStr && (t.type === 'savings' || t.type === 'fd')
                  )
                  .reduce((s, t) => s + t.amount, 0);
                const dayDueCount =
                  periodOccurrences.filter((o) => o.dueDate === dStr).length +
                  transactions.filter(
                    (t) =>
                      t.type !== 'income' &&
                      t.balanceDueDate === dStr &&
                      getTransactionBalance(t) > 0
                  ).length;
                const isSelected = activeSelectedDay === dStr;
                const isToday = dStr === todayIso;

                return (
                  <button
                    key={dStr}
                    type="button"
                    onClick={() => {
                      setSelectedDay(dStr);
                      scrollToRef(dayInspectorRef, 60, 'start');
                    }}
                    className={`min-w-0 overflow-hidden rounded-xl border p-1.5 sm:p-2 flex flex-col justify-between items-start text-left transition-all min-h-[78px] sm:min-h-[86px] ${
                      isSelected
                        ? 'border-teal-600 bg-teal-50/80 dark:bg-teal-950/50 dark:border-teal-500'
                        : isToday
                          ? 'border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/50'
                          : 'border-slate-100 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="w-full min-w-0">
                      <span
                        className={`block text-[10px] sm:text-[11px] font-medium truncate ${
                          isSelected
                            ? 'text-teal-700 dark:text-teal-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {weekday}
                      </span>
                      <div className="flex flex-wrap items-baseline gap-x-1 leading-tight mt-0.5">
                        <span
                          className={`text-xs sm:text-sm font-mono font-bold ${
                            isToday
                              ? 'text-teal-700 dark:text-teal-300'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {dayNum}
                        </span>
                        <span className="text-[9px] sm:text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          {monthShort}
                        </span>
                      </div>
                    </div>
                    <div className="w-full min-w-0 space-y-0.5 mt-1">
                      {dayTxSum > 0 ? (
                        <div className="text-[9px] sm:text-[10px] font-mono text-teal-700 dark:text-teal-300 truncate w-full">
                          {formatDisplayMoney(dayTxSum, currency, privacyMode)}
                        </div>
                      ) : (
                        daySavedSum > 0 && (
                          <div className="text-[9px] sm:text-[10px] font-mono text-emerald-600 dark:text-emerald-400 truncate w-full">
                            +{formatDisplayMoney(daySavedSum, currency, privacyMode)}
                          </div>
                        )
                      )}
                      {dayDueCount > 0 && (
                        <div className="text-[9px] sm:text-[10px] font-medium text-amber-600 dark:text-amber-400 truncate w-full">
                          {dayDueCount} due
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <CashflowTrendChart
              buckets={trendBuckets}
              currency={currency}
              privacyMode={privacyMode}
              selectedIndex={selectedWeekDayIdx}
              onSelectBucket={(idx) => {
                const targetDay = bounds.days[idx];
                if (targetDay) {
                  setSelectedDay(targetDay);
                  scrollToRef(dayInspectorRef, 60, 'start');
                }
              }}
              alignSevenCols
            />
          </div>

          {renderDayInspector(true)}
        </motion.div>
      ) : (
        <motion.div
          key={mode + periodHeading}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2 }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          <div className="lg:col-span-7 min-w-0">
            <CashflowTrendChart
              buckets={trendBuckets}
              currency={currency}
              privacyMode={privacyMode}
              selectedIndex={selectedYearMonthIdx}
              onSelectBucket={(idx) => {
                setSelectedYearMonthIdx(idx);
                scrollToRef(yearMonthInspectorRef, 60, 'start');
              }}
            />
          </div>

          {selectedYearMonthSummary && (
            <div
              ref={yearMonthInspectorRef}
              className="lg:col-span-5 min-w-0 scroll-mt-20 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-6 space-y-4"
            >
              <div className="lg:hidden flex items-center justify-end -mb-1">
                <button
                  type="button"
                  onClick={() => scrollToRef(calendarTopRef, 0, 'start')}
                  className="text-[11px] font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                >
                  <ArrowUp className="w-3 h-3" />
                  Back to Chart
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {selectedYearMonthSummary.monthName} {year}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedYearMonthSummary.txCount}{' '}
                    {selectedYearMonthSummary.txCount === 1 ? 'entry' : 'entries'} logged
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onOpenMonthInLedger && (
                    <button
                      type="button"
                      onClick={() => onOpenMonthInLedger(year, selectedYearMonthIdx)}
                      className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      Ledger
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const targetMonth = new Date(year, selectedYearMonthIdx, 1);
                      setAnchor(targetMonth);
                      setSelectedDay(
                        `${year}-${String(selectedYearMonthIdx + 1).padStart(2, '0')}-01`
                      );
                      setMonthlyInspectorScope('month');
                      setMode('monthly');
                      scrollToRef(dayInspectorRef, 120, 'start');
                    }}
                    className="min-h-[36px] px-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    Calendar
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Spent</p>
                  <p className="mt-1 text-sm font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                    {formatDisplayMoney(selectedYearMonthSummary.spent, currency, privacyMode)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Saved &amp; FDs</p>
                  <p className="mt-1 text-sm font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                    {formatDisplayMoney(selectedYearMonthSummary.saved, currency, privacyMode)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Scheduled Due</p>
                  <p className="mt-1 text-sm font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
                    {formatDisplayMoney(selectedYearMonthSummary.scheduled, currency, privacyMode)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Income</p>
                  <p className="mt-1 text-sm font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                    {formatDisplayMoney(selectedYearMonthSummary.income, currency, privacyMode)}
                  </p>
                </div>
              </div>

              {selectedYearMonthSummary.topCategories.length > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Top Categories
                  </p>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedYearMonthSummary.topCategories.map(([catName, amt]) => (
                      <div
                        key={catName}
                        className="py-2 flex items-center justify-between text-xs gap-2"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {catName}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                          {formatDisplayMoney(amt, currency, privacyMode)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Transactions in {selectedYearMonthSummary.monthName} ({selectedYearMonthSummary.monthTxs.length})
                </p>
                {selectedYearMonthSummary.monthTxs.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No transactions logged in {selectedYearMonthSummary.monthName} {year}.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[260px] overflow-y-auto overscroll-contain pr-1">
                    {selectedYearMonthSummary.monthTxs.map((tx) => renderInspectorTxRow(tx, true))}
                  </div>
                )}
              </div>
            </div>
          )}
        </motion.div>
      )}
    </section>
  );
};
