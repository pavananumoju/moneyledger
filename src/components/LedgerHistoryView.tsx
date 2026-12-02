import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Printer, Repeat2, Search, Trash2 } from 'lucide-react';
import { deleteTransaction } from '../services/householdService';
import type { Category, CurrencyCode, HouseholdMember, RecurringObligation, Transaction } from '../types';
import {
  exportTransactionsCSV,
  formatDayGroupLabel,
  formatDisplayMoney,
  formatShortDate,
  frequencyLabel,
  getMonthBounds,
  getTransactionBalance,
  getTransactionRecurrence,
  isCategoryActive,
  toISODate,
} from '../utils/finance';
import { CategoryIcon } from './CategoryIcon';
import { getTransactionPayerSummary, getTransactionPayments } from '../utils/backup';
import { downloadExcelWorkbook } from '../utils/excelBackup';

interface LedgerHistoryViewProps {
  householdId: string;
  householdName: string;
  currency: CurrencyCode;
  privacyMode?: boolean;
  transactions: Transaction[];
  categories: Category[];
  recurring?: RecurringObligation[];
  members: HouseholdMember[];
  initialPendingOnly?: boolean;
  onPendingFilterChange?: (val: boolean) => void;
  initialDateRange?: { from: string; to: string } | null;
  onDateRangeChange?: (range: { from: string; to: string } | null) => void;
  onEditTx: (tx: Transaction) => void;
  onRepeatTx: (tx: Transaction) => void;
  onSuccessToast: (msg: string) => void;
}

type SortMode = 'newest' | 'oldest' | 'highest' | 'lowest';

export const LedgerHistoryView: React.FC<LedgerHistoryViewProps> = ({
  householdId,
  householdName,
  currency,
  privacyMode = false,
  transactions,
  categories,
  recurring = [],
  members,
  initialPendingOnly = false,
  onPendingFilterChange,
  initialDateRange = null,
  onDateRangeChange,
  onEditTx,
  onRepeatTx,
  onSuccessToast,
}) => {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [payerFilter, setPayerFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'shared' | 'personal'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'expense' | 'savings' | 'fd' | 'income'>('all');
  const [pendingOnly, setPendingOnly] = useState(Boolean(initialPendingOnly));
  const [dateFrom, setDateFrom] = useState(initialDateRange?.from || '');
  const [dateTo, setDateTo] = useState(initialDateRange?.to || '');
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [confirmDeleteTxId, setConfirmDeleteTxId] = useState<string | null>(null);
  const [deletingTxId, setDeletingTxId] = useState<string | null>(null);

  useEffect(() => {
    setPendingOnly(Boolean(initialPendingOnly));
  }, [initialPendingOnly]);

  useEffect(() => {
    if (initialDateRange) {
      setDateFrom(initialDateRange.from);
      setDateTo(initialDateRange.to);
    } else {
      setDateFrom('');
      setDateTo('');
    }
  }, [initialDateRange]);

  const updatePendingOnly = (val: boolean) => {
    setPendingOnly(val);
    onPendingFilterChange?.(val);
  };

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const todayStr = toISODate();

  const applyDatePreset = (preset: 'all' | 'this_month' | 'last_month' | 'last_30' | 'this_year') => {
    const now = new Date();
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === 'this_month') {
      const b = getMonthBounds(now.getFullYear(), now.getMonth());
      setDateFrom(b.start);
      setDateTo(b.end);
      return;
    }
    if (preset === 'last_month') {
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const b = getMonthBounds(prev.getFullYear(), prev.getMonth());
      setDateFrom(b.start);
      setDateTo(b.end);
      return;
    }
    if (preset === 'last_30') {
      const d = new Date(now);
      d.setDate(d.getDate() - 29);
      setDateFrom(toISODate(d));
      setDateTo(todayStr);
      return;
    }
    setDateFrom(`${now.getFullYear()}-01-01`);
    setDateTo(`${now.getFullYear()}-12-31`);
  };

  const activePreset = useMemo(() => {
    if (!dateFrom && !dateTo) return 'all';
    const now = new Date();
    const tm = getMonthBounds(now.getFullYear(), now.getMonth());
    if (dateFrom === tm.start && dateTo === tm.end) return 'this_month';
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lm = getMonthBounds(prev.getFullYear(), prev.getMonth());
    if (dateFrom === lm.start && dateTo === lm.end) return 'last_month';
    const d30 = new Date(now);
    d30.setDate(d30.getDate() - 29);
    if (dateFrom === toISODate(d30) && dateTo === todayStr) return 'last_30';
    if (dateFrom === `${now.getFullYear()}-01-01` && dateTo === `${now.getFullYear()}-12-31`) return 'this_year';
    return 'custom';
  }, [dateFrom, dateTo, todayStr]);

  const getPayerMatchedAmount = (tx: Transaction): number => {
    if (payerFilter === 'all') return tx.amount;
    return Math.round(
      getTransactionPayments(tx, members)
        .filter((p) => p.paidByUid === payerFilter)
        .reduce((s, p) => s + p.amount, 0) * 100
    ) / 100;
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions
      .filter((tx) => {
        const payments = getTransactionPayments(tx, members);
        if (q) {
          const payHay = payments
            .map((p) => `${p.paidByName} ${p.label || ''} ${p.note || ''}`)
            .join(' ');
          const hay = `${tx.title} ${tx.categoryName} ${tx.paidByName} ${tx.notes} ${tx.receiptSummary || ''} ${payHay}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (catFilter !== 'all' && tx.categoryId !== catFilter) return false;
        if (payerFilter !== 'all' && !payments.some((p) => p.paidByUid === payerFilter)) return false;
        if (scopeFilter !== 'all' && tx.scope !== scopeFilter) return false;
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
        if (pendingOnly && (tx.type === 'income' || getTransactionBalance(tx) <= 0)) return false;
        if (dateFrom || dateTo) {
          const inRange = (d: string) => (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
          const matchesDate = inRange(tx.date) || payments.some((p) => inRange(p.date));
          if (!matchesDate) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'oldest') return a.date.localeCompare(b.date);
        if (sortBy === 'highest') return b.amount - a.amount || b.date.localeCompare(a.date);
        if (sortBy === 'lowest') return a.amount - b.amount || b.date.localeCompare(a.date);
        return b.date.localeCompare(a.date);
      });
  }, [transactions, members, search, catFilter, payerFilter, scopeFilter, typeFilter, pendingOnly, dateFrom, dateTo, sortBy]);

  const groupedByDate = useMemo(() => {
    if (sortBy !== 'newest' && sortBy !== 'oldest') return null;
    const groups: Array<{ date: string; txs: Transaction[]; outflow: number }> = [];
    const map = new Map<string, { date: string; txs: Transaction[]; outflow: number }>();
    for (const tx of filtered) {
      let g = map.get(tx.date);
      if (!g) {
        g = { date: tx.date, txs: [], outflow: 0 };
        map.set(tx.date, g);
        groups.push(g);
      }
      g.txs.push(tx);
      if (tx.type !== 'income') g.outflow += getPayerMatchedAmount(tx);
    }
    return groups;
  }, [filtered, sortBy, payerFilter, members]);

  const totals = useMemo(() => {
    let expenses = 0;
    let savingsFd = 0;
    let pendingBalance = 0;
    for (const tx of filtered) {
      const amt = getPayerMatchedAmount(tx);
      if (tx.type === 'expense') expenses += amt;
      if (tx.type === 'savings' || tx.type === 'fd') savingsFd += amt;
      if (tx.type !== 'income') pendingBalance += getTransactionBalance(tx);
    }
    return { expenses, savingsFd, pendingBalance };
  }, [filtered, payerFilter, members]);

  const handleExportCSV = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    exportTransactionsCSV(
      filtered,
      currency,
      `${householdName.toLowerCase().replace(/\s+/g, '-')}-ledger-export-${stamp}.csv`,
      { categories, recurring }
    );
    onSuccessToast('Filtered ledger CSV exported');
  };

  const handleExportExcel = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const slug = householdName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'moneyledger';
    const uidToEmail = new Map(
      members.filter((m) => m.email).map((m) => [m.uid, m.email!])
    );
    downloadExcelWorkbook(
      {
        schemaVersion: '1.1',
        format: 'generic-personal-finance-backup',
        exportedAt: new Date().toISOString(),
        sourceApp: 'MoneyLedger Filtered Export',
        household: {
          name: householdName,
          currency,
        },
        members: members.map((m) => ({
          uid: m.uid,
          displayName: m.displayName,
          ...(m.email ? { email: m.email } : {}),
          role: m.role,
          ...(m.photoURL ? { photoURL: m.photoURL } : {}),
          ...(m.isRestoredPending ? { isRestoredPending: true } : {}),
        })),
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          scope: c.scope,
          color: c.color,
          icon: c.icon,
          budgetLimit: c.budgetLimit,
          splitRatio: c.splitRatio,
          isTaxDeductibleDefault: Boolean(c.isTaxDeductibleDefault),
          isActive: c.isActive !== false,
          createdByUid: c.createdByUid,
        })),
        transactions: filtered.map((t) => ({
          id: t.id,
          title: t.title,
          amount: t.amount,
          ...(t.totalAmount ? { totalAmount: t.totalAmount } : {}),
          ...(t.balanceDueDate ? { balanceDueDate: t.balanceDueDate } : {}),
          ...(t.additionalAmount ? { additionalAmount: t.additionalAmount } : {}),
          ...(t.additionalNote ? { additionalNote: t.additionalNote } : {}),
          ...(t.tipAmount ? { tipAmount: t.tipAmount } : {}),
          ...(t.tipNote ? { tipNote: t.tipNote } : {}),
          type: t.type,
          scope: t.scope,
          categoryId: t.categoryId,
          categoryName: t.categoryName,
          date: t.date,
          paidByUid: t.paidByUid,
          paidByName: t.paidByName,
          ...(uidToEmail.get(t.paidByUid) ? { paidByEmail: uidToEmail.get(t.paidByUid) } : {}),
          notes: t.notes,
          isTaxDeductible: Boolean(t.isTaxDeductible),
          ...(t.recurringId ? { recurringId: t.recurringId } : {}),
          ...(getTransactionRecurrence(t, recurring)
            ? { recurringFrequency: getTransactionRecurrence(t, recurring)! }
            : {}),
          ...(t.receiptSummary ? { receiptSummary: t.receiptSummary } : {}),
          ...(t.createdByUid ? { createdByUid: t.createdByUid } : {}),
          ...(t.payments
            ? {
                payments: t.payments.map((p) => ({
                  ...p,
                  ...(uidToEmail.get(p.paidByUid) ? { paidByEmail: uidToEmail.get(p.paidByUid) } : {}),
                })),
              }
            : {}),
        })),
        recurring: recurring.map((r) => ({
          id: r.id,
          title: r.title,
          amount: r.amount,
          frequency: r.frequency,
          type: r.type,
          scope: r.scope,
          categoryId: r.categoryId,
          categoryName: r.categoryName,
          nextDueDate: r.nextDueDate,
          ownerUid: r.ownerUid,
          ownerName: r.ownerName,
          ...(uidToEmail.get(r.ownerUid) ? { ownerEmail: uidToEmail.get(r.ownerUid) } : {}),
          isTaxDeductible: Boolean(r.isTaxDeductible),
          isActive: r.isActive,
          notes: r.notes,
          ...(r.createdByUid ? { createdByUid: r.createdByUid } : {}),
        })),
      },
      `${slug}-filtered-${stamp}.xlsx`
    );
    onSuccessToast('Filtered ledger Excel (.xlsx) exported');
  };

  const renderTxRow = (tx: Transaction) => {
    const cat = catMap.get(tx.categoryId);
    const color = cat?.color || '#0D9488';
    const pending = getTransactionBalance(tx);
    const isPending = tx.type !== 'income' && pending > 0;
    const isPaidInFull = tx.type !== 'income' && pending === 0;
    const payerSummary = getTransactionPayerSummary(tx, members);
    const isZeroAdvance = tx.amount <= 0 && pending > 0;
    const payerShare =
      payerFilter !== 'all' && payerSummary.isMultiPayer
        ? getPayerMatchedAmount(tx)
        : null;
    const isBookClosed = cat ? !isCategoryActive(cat) : false;
    const recurrenceFreq = getTransactionRecurrence(tx, recurring);
    return (
      <div
        key={tx.id}
        className={`px-3.5 sm:px-6 py-3.5 flex items-start justify-between gap-2.5 sm:gap-3 transition-colors ${
          isPending
            ? 'bg-amber-50/60 dark:bg-amber-950/20 hover:bg-amber-100/60 dark:hover:bg-amber-950/35'
            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
        }`}
      >
        <button
          onClick={() => onEditTx(tx)}
          className="flex-1 min-w-0 flex items-start gap-3 text-left"
        >
          <div
            className="w-9 h-9 mt-0.5 rounded-xl flex items-center justify-center text-white shrink-0"
            style={{ backgroundColor: color }}
          >
            <CategoryIcon icon={cat?.icon || 'tag'} className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <p
                className={`text-sm font-semibold break-words leading-snug ${
                  isPending
                    ? 'text-amber-950 dark:text-amber-100'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {tx.title}
              </p>
              {recurrenceFreq && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 text-[10px] font-semibold shrink-0">
                  <Repeat2 className="w-2.5 h-2.5" />
                  {frequencyLabel(recurrenceFreq)}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug break-words">
              {formatShortDate(tx.date)} · {tx.categoryName} ·{' '}
              {isZeroAdvance ? 'Unpaid booking' : payerSummary.label} ·{' '}
              {tx.scope === 'shared' ? 'Shared' : 'Individual'}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] leading-snug">
              {isPending ? (
                <span className="text-amber-700 dark:text-amber-300 font-semibold">
                  {formatDisplayMoney(pending, currency, privacyMode)} balance due
                  {tx.balanceDueDate ? ` (due ${formatShortDate(tx.balanceDueDate)})` : ''}
                </span>
              ) : isPaidInFull ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  Paid in full
                </span>
              ) : null}
              {(tx.additionalAmount || 0) > 0 && (
                <span className="text-sky-600 dark:text-sky-400 font-medium">
                  +{formatDisplayMoney(tx.additionalAmount || 0, currency, privacyMode)} extra
                </span>
              )}
              {(tx.tipAmount || 0) > 0 && (
                <span className="text-violet-600 dark:text-violet-400 font-medium">
                  +{formatDisplayMoney(tx.tipAmount || 0, currency, privacyMode)} tip
                </span>
              )}
            </div>
            {payerSummary.isMultiPayment && (
              <p className="text-[11px] text-teal-700 dark:text-teal-300 pt-0.5 break-words font-mono tabular-nums leading-snug">
                {payerSummary.uniquePayers
                  .map(
                    (u) =>
                      `${u.name} ${formatDisplayMoney(u.amount, currency, privacyMode)}`
                  )
                  .join(' + ')}
              </p>
            )}
            {tx.notes && (
              <p className="text-xs text-slate-400 dark:text-slate-500 pt-0.5 line-clamp-2 whitespace-pre-wrap break-words">
                {tx.notes}
              </p>
            )}
          </div>
        </button>

        <div className="flex items-start gap-1 sm:gap-2 shrink-0">
          <div className="text-right mr-0.5">
            <span
              className={`block text-sm font-mono tabular-nums font-bold ${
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
            {payerShare !== null && (
              <span className="block text-[11px] font-mono tabular-nums text-teal-600 dark:text-teal-400">
                Share: {formatDisplayMoney(payerShare, currency, privacyMode)}
              </span>
            )}
            {pending > 0 && tx.totalAmount ? (
              <span className="block text-[11px] font-mono tabular-nums text-amber-700/80 dark:text-amber-400/80">
                Total: {formatDisplayMoney(tx.totalAmount, currency, privacyMode)}
              </span>
            ) : ((tx.additionalAmount || 0) > 0 || (tx.tipAmount || 0) > 0) ? (
              <span className="block text-[10px] font-medium text-teal-700 dark:text-teal-300">
                Total incl.{' '}
                {(tx.tipAmount || 0) > 0 && (tx.additionalAmount || 0) > 0
                  ? 'extra & tip'
                  : (tx.tipAmount || 0) > 0
                    ? 'tip'
                    : 'extra'}
              </span>
            ) : null}
          </div>
          {!isBookClosed && (
            <button
              onClick={() => onRepeatTx(tx)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 transition-colors no-print"
              aria-label="Repeat transaction today"
              title="Repeat today"
            >
              <Repeat2 className="w-4 h-4" />
            </button>
          )}
          {!isBookClosed &&
            (confirmDeleteTxId === tx.id ? (
              <div className="flex items-center gap-1 no-print">
                <button
                  disabled={deletingTxId === tx.id}
                  onClick={async () => {
                    setDeletingTxId(tx.id);
                    try {
                      await deleteTransaction(householdId, tx.id);
                      setConfirmDeleteTxId(null);
                      onSuccessToast('Transaction deleted');
                    } catch {
                      onSuccessToast('Unable to delete transaction right now');
                    } finally {
                      setDeletingTxId(null);
                    }
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {deletingTxId === tx.id ? '...' : 'Delete'}
                </button>
                <button
                  disabled={deletingTxId === tx.id}
                  onClick={() => setConfirmDeleteTxId(null)}
                  className="min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmDeleteTxId(tx.id)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors no-print"
                aria-label="Delete transaction"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            ))}
        </div>
      </div>
    );
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            Transaction History &amp; Export
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Search across shared events, individual entries, FDs, and export your ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            onClick={handleExportExcel}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Excel (.xlsx)
          </button>
          <button
            onClick={handleExportCSV}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            onClick={() => window.print()}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Filter Controls */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 no-print">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4 min-w-0 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search FD, MF, EMI, insurance, or notes..."
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-10 pr-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="md:col-span-3 min-w-0">
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
            >
              <option value="all">All Categories &amp; Events</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 min-w-0">
            <select
              value={payerFilter}
              onChange={(e) => setPayerFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
            >
              <option value="all">All Payers</option>
              {members.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.displayName}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 min-w-0 grid grid-cols-2 gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="all">All Types</option>
              <option value="expense">Expenses</option>
              <option value="savings">Savings</option>
              <option value="fd">FDs</option>
              <option value="income">Income</option>
            </select>
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as typeof scopeFilter)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="all">All Scopes</option>
              <option value="shared">Shared</option>
              <option value="personal">Individual</option>
            </select>
          </div>
        </div>

        {/* Quick Date Presets & Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Dates' },
                { id: 'this_month', label: 'This Month' },
                { id: 'last_month', label: 'Last Month' },
                { id: 'last_30', label: 'Last 30d' },
                { id: 'this_year', label: 'This Year' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyDatePreset(p.id)}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activePreset === p.id
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">Sort</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
              aria-label="Sort transactions"
              className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-900 dark:text-white"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="highest">Highest Amount</option>
              <option value="lowest">Lowest Amount</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto text-xs text-slate-500 dark:text-slate-400">
              <span>From</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="flex-1 sm:flex-initial min-w-0 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 font-mono text-xs text-slate-900 dark:text-white"
              />
              <span>To</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="flex-1 sm:flex-initial min-w-0 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 font-mono text-xs text-slate-900 dark:text-white"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pendingOnly}
                onChange={(e) => updatePendingOnly(e.target.checked)}
                className="w-4 h-4 rounded accent-amber-600"
              />
              Pending Balance Only
            </label>
          </div>

          {(search || catFilter !== 'all' || payerFilter !== 'all' || scopeFilter !== 'all' || typeFilter !== 'all' || pendingOnly || dateFrom || dateTo || sortBy !== 'newest') && (
            <button
              onClick={() => {
                setSearch('');
                setCatFilter('all');
                setPayerFilter('all');
                setScopeFilter('all');
                setTypeFilter('all');
                updatePendingOnly(false);
                setDateFrom('');
                setDateTo('');
                onDateRangeChange?.(null);
                setSortBy('newest');
              }}
              className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
            >
              Reset Filters
            </button>
          )}
        </div>
      </section>

      {/* Filtered Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 px-1">
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Matching Entries</p>
          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">{filtered.length}</p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Expenses Total</p>
          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
            {formatDisplayMoney(totals.expenses, currency, privacyMode)}
          </p>
          {totals.pendingBalance > 0 && (
            <p className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400 truncate">
              + {formatDisplayMoney(totals.pendingBalance, currency, privacyMode)} pending
            </p>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Savings &amp; FDs</p>
          <p className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
            {formatDisplayMoney(totals.savingsFd, currency, privacyMode)}
          </p>
        </div>
      </div>

      {/* Transaction List */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No transactions match the current search or filters.
          </div>
        ) : groupedByDate ? (
          <div>
            {groupedByDate.map((group) => (
              <div key={group.date} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <div className="px-3.5 sm:px-6 py-2 bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {formatDayGroupLabel(group.date, todayStr)}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {group.outflow > 0 ? `${formatDisplayMoney(group.outflow, currency, privacyMode)} outflow` : `${group.txs.length} entry`}
                  </span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {group.txs.map((tx) => renderTxRow(tx))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((tx) => renderTxRow(tx))}
          </div>
        )}
      </section>
    </div>
  );
};
