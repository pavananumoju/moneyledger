import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import {
  AlertTriangle,
  ArrowUp,
  BellRing,
  CheckCircle2,
  Lock,
  Pencil,
  Plus,
  Repeat2,
  Scale,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  createCategory,
  deleteCategory,
  updateCategory,
} from '../services/householdService';
import type {
  Category,
  CategoryKind,
  CurrencyCode,
  HouseholdMember,
  RecurringObligation,
  Transaction,
  TransactionScope,
} from '../types';
import {
  formatDisplayMoney,
  formatShortDate,
  frequencyLabel,
  getCategoryScope,
  getTransactionBalance,
  getTransactionRecurrence,
  isCategoryActive,
} from '../utils/finance';
import {
  CATEGORY_COLOR_OPTIONS,
  CATEGORY_ICON_OPTIONS,
  CategoryIcon,
} from './CategoryIcon';
import { getTransactionPayerSummary, getTransactionPayments } from '../utils/backup';
import type { NudgeTargetContext } from './NudgePartnerModal';

interface EventBooksViewProps {
  householdId: string;
  currentUid: string;
  currency: CurrencyCode;
  privacyMode?: boolean;
  categories: Category[];
  transactions: Transaction[];
  recurring?: RecurringObligation[];
  members: HouseholdMember[];
  initialCategoryId?: string | null;
  onAddTxForCategory: (categoryId: string) => void;
  onOpenNudge: (target: NudgeTargetContext) => void;
  onSettleUp: (opts: {
    categoryId: string;
    categoryName: string;
    fromUid: string;
    toName: string;
    amount: number;
  }) => void;
  onEditTx: (tx: Transaction) => void;
  onSuccessToast: (msg: string) => void;
}

export const EventBooksView: React.FC<EventBooksViewProps> = ({
  householdId,
  currentUid,
  currency,
  privacyMode = false,
  categories,
  transactions,
  recurring = [],
  members,
  initialCategoryId,
  onAddTxForCategory,
  onOpenNudge,
  onSettleUp,
  onEditTx,
  onSuccessToast,
}) => {
  const [selectedBookId, setSelectedBookId] = useState<string | null>(initialCategoryId || null);
  const [kindFilter, setKindFilter] = useState<'all' | 'event' | 'expense' | 'savings' | 'recurring'>('all');
  const [bookEntrySearch, setBookEntrySearch] = useState('');
  const [selectedMonthYm, setSelectedMonthYm] = useState<string | null>(null);
  const [bookPendingOnly, setBookPendingOnly] = useState(false);
  const booksListRef = React.useRef<HTMLDivElement | null>(null);
  const detailCardRef = React.useRef<HTMLDivElement | null>(null);
  const entriesListRef = React.useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = React.useRef<number | null>(null);

  const scrollToTarget = React.useCallback(
    (el: HTMLElement | null, delayMs = 80, block: ScrollLogicalPosition = 'start') => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = null;
        window.requestAnimationFrame(() => {
          el?.scrollIntoView({ behavior: 'smooth', block });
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

  React.useEffect(() => {
    if (initialCategoryId) {
      setSelectedBookId(initialCategoryId);
      setKindFilter('all');
      setSelectedMonthYm(null);
      setBookEntrySearch('');
      setBookPendingOnly(false);
      scrollToTarget(detailCardRef.current, 140, 'start');
    }
  }, [initialCategoryId, scrollToTarget]);
  const [showBookModal, setShowBookModal] = useState(false);
  const [editingBook, setEditingBook] = useState<Category | null>(null);

  const [bookName, setBookName] = useState('');
  const [bookKind, setBookKind] = useState<CategoryKind>('event');
  const [bookScope, setBookScope] = useState<TransactionScope>('shared');
  const [bookColor, setBookColor] = useState(CATEGORY_COLOR_OPTIONS[0]);
  const [bookIcon, setBookIcon] = useState('heart-pulse');
  const [bookBudget, setBookBudget] = useState('50000');
  const [bookSplit, setBookSplit] = useState('50');
  const [bookIsActive, setBookIsActive] = useState(true);
  const [savingBook, setSavingBook] = useState(false);
  const [togglingActiveId, setTogglingActiveId] = useState<string | null>(null);

  const [confirmDeleteBookId, setConfirmDeleteBookId] = useState<string | null>(null);
  const [deletingBook, setDeletingBook] = useState(false);

  useModalScrollLock(showBookModal);

  const filteredCategories = useMemo(() => {
    if (kindFilter === 'all') return categories;
    if (kindFilter === 'savings') {
      return categories.filter((c) => c.kind === 'savings' || c.kind === 'fd');
    }
    return categories.filter((c) => c.kind === kindFilter);
  }, [categories, kindFilter]);

  const activeBook = useMemo(
    () =>
      filteredCategories.find((c) => c.id === selectedBookId) ||
      filteredCategories[0] ||
      categories[0] ||
      null,
    [filteredCategories, categories, selectedBookId]
  );

  const bookSummaries = useMemo(() => {
    return categories.map((cat) => {
      const txs = transactions.filter((t) => t.categoryId === cat.id);
      const total = txs.reduce((s, t) => s + t.amount, 0);

      // Compute fair-share split strictly across shared non-income entries
      const sharedTxs = txs.filter((t) => t.scope === 'shared' && t.type !== 'income');
      const sharedTotal = sharedTxs.reduce((s, t) => s + t.amount, 0);
      const byMember = new Map<string, { name: string; amount: number; role?: 'owner' | 'partner' }>();

      for (const m of members) {
        byMember.set(m.uid, { name: m.displayName, amount: 0, role: m.role });
      }
      for (const tx of sharedTxs) {
        const payments = getTransactionPayments(tx, members);
        for (const p of payments) {
          const prev = byMember.get(p.paidByUid);
          if (prev) prev.amount += p.amount;
          else byMember.set(p.paidByUid, { name: p.paidByName, amount: p.amount, role: p.role });
        }
      }

      const contributions = Array.from(byMember.entries()).map(([uid, v]) => ({ uid, ...v }));
      const splitRatio = Math.min(100, Math.max(0, Number(cat.splitRatio ?? 50)));

      let settlement: {
        fromUid: string;
        fromName: string;
        toName: string;
        amount: number;
        splitLabel: string;
      } | null = null;

      if (sharedTotal > 0 && contributions.length === 2) {
        const ownerEntry = contributions.find((c) => c.role === 'owner') || contributions[0];
        const partnerEntry = contributions.find((c) => c.uid !== ownerEntry.uid)!;
        const ownerTarget = (sharedTotal * splitRatio) / 100;
        const ownerDiff = Math.round(ownerEntry.amount - ownerTarget);
        const splitLabel = `${splitRatio}/${100 - splitRatio}`;

        if (ownerDiff > 0) {
          settlement = {
            fromUid: partnerEntry.uid,
            fromName: partnerEntry.name,
            toName: ownerEntry.name,
            amount: ownerDiff,
            splitLabel,
          };
        } else if (ownerDiff < 0) {
          settlement = {
            fromUid: ownerEntry.uid,
            fromName: ownerEntry.name,
            toName: partnerEntry.name,
            amount: Math.abs(ownerDiff),
            splitLabel,
          };
        }
      } else if (sharedTotal > 0 && contributions.length > 2) {
        const fairShare = sharedTotal / contributions.length;
        const sorted = [...contributions].sort((a, b) => b.amount - a.amount);
        const leader = sorted[0];
        const trailing = sorted[sorted.length - 1];
        const gap = Math.max(0, Math.round(fairShare - trailing.amount));
        if (gap > 0 && leader.uid !== trailing.uid) {
          settlement = {
            fromUid: trailing.uid,
            fromName: trailing.name,
            toName: leader.name,
            amount: gap,
            splitLabel: 'Equal',
          };
        }
      }

      const pendingBalance = txs
        .filter((t) => t.type !== 'income')
        .reduce((s, t) => s + getTransactionBalance(t), 0);
      const committedTotal = total + pendingBalance;

      const isSharedBook = getCategoryScope(cat) === 'shared';
      const isActiveBook = isCategoryActive(cat);

      return {
        category: cat,
        txs: txs.sort((a, b) => b.date.localeCompare(a.date)),
        total,
        pendingBalance,
        committedTotal,
        sharedTotal,
        contributions,
        settlement,
        isSharedBook,
        isActiveBook,
      };
    });
  }, [categories, transactions, members]);

  const filteredBookSummaries = useMemo(() => {
    const ids = new Set(filteredCategories.map((c) => c.id));
    return bookSummaries.filter((b) => ids.has(b.category.id));
  }, [bookSummaries, filteredCategories]);

  const activeSummary = useMemo(
    () => bookSummaries.find((b) => b.category.id === activeBook?.id) || null,
    [bookSummaries, activeBook]
  );

  const activeBookPendingCount = useMemo(() => {
    if (!activeSummary) return 0;
    return activeSummary.txs.filter((tx) => tx.type !== 'income' && getTransactionBalance(tx) > 0).length;
  }, [activeSummary]);

  const visibleBookTxs = useMemo(() => {
    if (!activeSummary) return [];
    const q = bookEntrySearch.trim().toLowerCase();
    return activeSummary.txs.filter((tx) => {
      if (bookPendingOnly && (tx.type === 'income' || getTransactionBalance(tx) <= 0)) {
        return false;
      }
      if (selectedMonthYm) {
        const payments = getTransactionPayments(tx, members);
        const matchesMonth =
          tx.date.startsWith(selectedMonthYm) ||
          payments.some((p) => p.date.startsWith(selectedMonthYm));
        if (!matchesMonth) return false;
      }
      if (q) {
        const paymentHay = (tx.payments || [])
          .map((p) => `${p.paidByName} ${p.label || ''} ${p.note || ''}`)
          .join(' ');
        const hay = `${tx.title} ${tx.paidByName} ${tx.notes} ${paymentHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeSummary, selectedMonthYm, bookEntrySearch, bookPendingOnly, members]);

  const householdSharedBalance = useMemo(() => {
    const sharedTxs = transactions.filter((t) => t.scope === 'shared' && t.type !== 'income');
    const sharedTotal = sharedTxs.reduce((s, t) => s + t.amount, 0);
    if (sharedTotal <= 0 || members.length < 2) return null;
    const byMember = new Map<string, { name: string; amount: number }>();
    for (const m of members) byMember.set(m.uid, { name: m.displayName, amount: 0 });
    for (const tx of sharedTxs) {
      for (const p of getTransactionPayments(tx, members)) {
        const prev = byMember.get(p.paidByUid);
        if (prev) prev.amount += p.amount;
        else byMember.set(p.paidByUid, { name: p.paidByName, amount: p.amount });
      }
    }
    const list = Array.from(byMember.values()).sort((a, b) => b.amount - a.amount);
    const fairShare = sharedTotal / list.length;
    const gap = Math.round(fairShare - list[list.length - 1].amount);
    return {
      sharedTotal,
      leader: list[0],
      trailing: list[list.length - 1],
      gap: Math.max(0, gap),
    };
  }, [transactions, members]);

  const monthlySeries = useMemo(() => {
    if (!activeSummary) return [];
    const map = new Map<string, number>();
    for (const tx of activeSummary.txs) {
      for (const p of getTransactionPayments(tx, members)) {
        const ym = p.date.slice(0, 7);
        map.set(ym, (map.get(ym) || 0) + p.amount);
      }
    }
    const entries = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const max = Math.max(...entries.map((e) => e[1]), 1);
    return entries.map(([ym, amt]) => {
      const [y, m] = ym.split('-');
      const label = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit',
      });
      return { ym, label, amount: amt, pct: Math.round((amt / max) * 100) };
    });
  }, [activeSummary, members]);

  const openCreateBook = () => {
    setEditingBook(null);
    setBookName('');
    setBookKind('event');
    setBookScope('shared');
    setBookColor(CATEGORY_COLOR_OPTIONS[0]);
    setBookIcon('gift');
    setBookBudget('50000');
    setBookSplit('50');
    setBookIsActive(true);
    setShowBookModal(true);
  };

  const openEditBook = (cat: Category) => {
    setEditingBook(cat);
    setBookName(cat.name);
    setBookKind(cat.kind);
    setBookScope(getCategoryScope(cat));
    setBookColor(cat.color);
    setBookIcon(cat.icon);
    setBookBudget(String(cat.budgetLimit));
    setBookSplit(String(cat.splitRatio));
    setBookIsActive(isCategoryActive(cat));
    setShowBookModal(true);
  };

  const handleToggleBookActive = async (cat: Category) => {
    const nextActive = !isCategoryActive(cat);
    setTogglingActiveId(cat.id);
    try {
      await updateCategory(householdId, cat.id, { isActive: nextActive });
      onSuccessToast(
        nextActive
          ? `"${cat.name}" re-opened as Active`
          : `"${cat.name}" marked Completed & locked read-only`
      );
    } catch {
      onSuccessToast('Unable to update book status right now');
    } finally {
      setTogglingActiveId(null);
    }
  };

  const handleSaveBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookName.trim()) return;
    setSavingBook(true);
    try {
      if (editingBook) {
        await updateCategory(householdId, editingBook.id, {
          name: bookName.trim(),
          kind: bookKind,
          scope: bookScope,
          color: bookColor,
          icon: bookIcon,
          budgetLimit: Number(bookBudget) || 0,
          splitRatio: Number(bookSplit) || 50,
          isTaxDeductibleDefault: false,
          isActive: bookIsActive,
        });
        onSuccessToast('Book updated');
      } else {
        const id = await createCategory(householdId, currentUid, {
          name: bookName.trim(),
          kind: bookKind,
          scope: bookScope,
          color: bookColor,
          icon: bookIcon,
          budgetLimit: Number(bookBudget) || 0,
          splitRatio: Number(bookSplit) || 50,
          isTaxDeductibleDefault: false,
          isActive: bookIsActive,
        });
        setSelectedBookId(id);
        onSuccessToast('New category/event book created');
        scrollToTarget(detailCardRef.current, 140, 'start');
      }
      setShowBookModal(false);
    } catch {
      onSuccessToast('Unable to save book right now');
    } finally {
      setSavingBook(false);
    }
  };

  const handleDeleteBook = async (catId: string) => {
    setDeletingBook(true);
    try {
      await deleteCategory(householdId, catId);
      setConfirmDeleteBookId(null);
      setSelectedBookId(null);
      onSuccessToast('Category removed');
    } catch {
      onSuccessToast('Unable to delete book right now');
    } finally {
      setDeletingBook(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            Event Books &amp; Custom Categories
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track multi-month goals like Family Events, Home Renovation, or Mutual Funds together.
          </p>
        </div>
        <button
          onClick={openCreateBook}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Book / Category
        </button>
      </div>

      {householdSharedBalance && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <Scale className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>
              All-time shared household spend:{' '}
              <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                {formatDisplayMoney(householdSharedBalance.sharedTotal, currency, privacyMode)}
              </strong>
            </span>
          </div>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {householdSharedBalance.gap > 0
              ? `${householdSharedBalance.trailing.name} is ${formatDisplayMoney(
                  householdSharedBalance.gap,
                  currency,
                  privacyMode
                )} behind ${householdSharedBalance.leader.name}`
              : 'All shared entries are settled evenly'}
          </span>
        </div>
      )}

      {/* Book Kind Filter Bar */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-full sm:w-fit">
        {(
          [
            { id: 'all', label: `All (${categories.length})` },
            { id: 'event', label: 'Events' },
            { id: 'savings', label: 'Savings & FD' },
            { id: 'recurring', label: 'Recurring' },
            { id: 'expense', label: 'Daily' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setKindFilter(tab.id)}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              kindFilter === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div
          ref={booksListRef}
          className="lg:col-span-5 min-w-0 scroll-mt-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden"
        >
          {filteredBookSummaries.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No books match this filter.
            </div>
          ) : (
            filteredBookSummaries.map(({ category, total, pendingBalance, txs, isSharedBook, isActiveBook }) => {
              const isSelected = activeBook?.id === category.id;
              const pct =
                category.budgetLimit > 0
                  ? Math.min(100, Math.round((total / category.budgetLimit) * 100))
                  : 0;

              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => {
                    setSelectedBookId(category.id);
                    setSelectedMonthYm(null);
                    setBookEntrySearch('');
                    setBookPendingOnly(false);
                    scrollToTarget(detailCardRef.current, 80, 'start');
                  }}
                  className={`w-full p-4 text-left transition-colors flex items-center justify-between gap-3 ${
                    isSelected
                      ? 'bg-teal-50/70 dark:bg-teal-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  } ${!isActiveBook ? 'opacity-75' : ''}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: category.color }}
                    >
                      <CategoryIcon icon={category.icon} className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {category.name}
                        </p>
                        {isSharedBook && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 text-[10px] font-medium shrink-0"
                            title="Shared with household / collaborators"
                          >
                            <Users className="w-3 h-3" />
                            <span>Shared</span>
                          </span>
                        )}
                        {!isActiveBook && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] font-medium shrink-0"
                            title="Completed & locked read-only"
                          >
                            <Lock className="w-2.5 h-2.5" />
                            <span>Closed</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {category.kind === 'event'
                          ? 'Event Book'
                          : category.kind === 'fd'
                            ? 'Fixed Deposit'
                            : category.kind === 'savings'
                              ? 'Savings'
                              : category.kind === 'recurring'
                                ? 'Recurring'
                                : category.kind === 'income'
                                  ? 'Income'
                                  : 'Category'}{' '}
                        · {txs.length} {txs.length === 1 ? 'entry' : 'entries'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatDisplayMoney(total, currency, privacyMode)}
                    </p>
                    {pendingBalance > 0 ? (
                      <p className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400">
                        + {formatDisplayMoney(pendingBalance, currency, privacyMode)} due
                      </p>
                    ) : (
                      category.budgetLimit > 0 && (
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {pct}% of {formatDisplayMoney(category.budgetLimit, currency, privacyMode)}
                        </p>
                      )
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div ref={detailCardRef} className="lg:col-span-7 min-w-0 scroll-mt-20">
          {activeSummary ? (
            <motion.div
              key={activeSummary.category.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-6"
            >
              <div className="lg:hidden flex items-center justify-between -mt-1 pb-2 border-b border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => scrollToTarget(booksListRef.current, 0, 'start')}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  All Books
                </button>
                <button
                  type="button"
                  onClick={() => scrollToTarget(entriesListRef.current, 0, 'start')}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-teal-600 dark:hover:text-teal-400"
                >
                  Jump to entries ({visibleBookTxs.length}) ↓
                </button>
              </div>
              <div className="space-y-3">
                {/* Book Header Row: Icon + Name + Shared Badge + Active Toggle */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm"
                      style={{ backgroundColor: activeSummary.category.color }}
                    >
                      <CategoryIcon icon={activeSummary.category.icon} className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                      <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white break-words">
                        {activeSummary.category.name}
                      </h3>
                      {activeSummary.isSharedBook && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-xs font-semibold">
                          <Users className="w-3.5 h-3.5" />
                          Shared
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Active / Completed (Read-Only) Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={activeSummary.isActiveBook}
                    disabled={togglingActiveId === activeSummary.category.id}
                    onClick={() => handleToggleBookActive(activeSummary.category)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors shrink-0 disabled:opacity-60 ${
                      activeSummary.isActiveBook
                        ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                    }`}
                    title={
                      activeSummary.isActiveBook
                        ? 'Book is active & shown on Home. Tap to mark completed and lock read-only.'
                        : 'Book is completed & locked read-only. Tap to re-open as active.'
                    }
                  >
                    <span
                      className={`w-8 h-4.5 rounded-full p-0.5 flex items-center transition-colors ${
                        activeSummary.isActiveBook
                          ? 'bg-emerald-500 justify-end'
                          : 'bg-slate-400 dark:bg-slate-600 justify-start'
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-white shadow-sm" />
                    </span>
                    <span>{activeSummary.isActiveBook ? 'Active' : 'Closed'}</span>
                  </button>
                </div>

                {!activeSummary.isActiveBook && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>
                      Completed &amp; locked read-only (hidden from Home). Turn <strong>Active</strong> on above to add or edit entries.
                    </span>
                  </div>
                )}

                {/* Subtitle / summary info spanning FULL width directly below header row */}
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All-time total across all months ·{' '}
                  <button
                    type="button"
                    onClick={() => scrollToTarget(entriesListRef.current, 0, 'start')}
                    className="font-medium text-teal-600 dark:text-teal-400 hover:underline"
                  >
                    {activeSummary.txs.length} {activeSummary.txs.length === 1 ? 'transaction' : 'transactions'} ↓
                  </button>
                </p>

                {/* Collaborators list spanning FULL width with clean container (no left indent) */}
                {activeSummary.isSharedBook && members.length > 0 && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 p-2.5 sm:p-3 space-y-1.5">
                    <p className="text-xs font-semibold text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" />
                      Collaborators / Shared with:
                    </p>
                    <ul className="space-y-1">
                      {members.map((m) => (
                        <li
                          key={m.uid}
                          className="text-xs text-slate-900 dark:text-white flex flex-wrap items-center gap-x-1.5"
                        >
                          <span className="font-semibold">{m.displayName}</span>
                          {m.email && (
                            <span className="text-slate-500 dark:text-slate-400 break-all">
                              ({m.email})
                            </span>
                          )}
                          {m.isRestoredPending && (
                            <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                              · invite pending
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() =>
                      onOpenNudge({
                        id: activeSummary.category.id,
                        name: activeSummary.category.name,
                        budgetLimit: activeSummary.category.budgetLimit,
                        splitRatio: activeSummary.category.splitRatio,
                        totalSpent: activeSummary.total,
                        settlementGap: activeSummary.settlement?.amount ?? null,
                      })
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    Nudge Partner
                  </button>
                  {activeSummary.isActiveBook && (
                    <button
                      onClick={() => onAddTxForCategory(activeSummary.category.id)}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Expense
                    </button>
                  )}
                  <button
                    onClick={() => openEditBook(activeSummary.category)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    aria-label="Edit book"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {categories.length > 1 && (
                    confirmDeleteBookId === activeSummary.category.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingBook}
                          onClick={() => handleDeleteBook(activeSummary.category.id)}
                          className="min-h-[40px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                        >
                          {deletingBook ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingBook}
                          onClick={() => setConfirmDeleteBookId(null)}
                          className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteBookId(activeSummary.category.id)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        aria-label="Delete book"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Total & Partner Contribution Split + Fair-Share Settlement */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="min-w-0">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Cumulative Paid Total
                  </p>
                  <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                    {formatDisplayMoney(activeSummary.total, currency, privacyMode)}
                  </p>
                  {activeSummary.pendingBalance > 0 && (
                    <p className="mt-1 text-xs font-mono tabular-nums text-amber-700 dark:text-amber-300">
                      Pending balance: {formatDisplayMoney(activeSummary.pendingBalance, currency, privacyMode)} · Committed:{' '}
                      {formatDisplayMoney(activeSummary.committedTotal, currency, privacyMode)}
                    </p>
                  )}
                  {activeSummary.category.budgetLimit > 0 && (() => {
                    const paidPct = Math.round(
                      (activeSummary.total / activeSummary.category.budgetLimit) * 100
                    );
                    const committedPct = Math.round(
                      (activeSummary.committedTotal / activeSummary.category.budgetLimit) * 100
                    );
                    const isOver = activeSummary.committedTotal > activeSummary.category.budgetLimit;
                    const isNear = !isOver && committedPct >= 80;
                    const paidWidth = Math.min(100, paidPct);
                    const pendingWidth = Math.max(0, Math.min(100 - paidWidth, committedPct - paidPct));
                    return (
                      <div className="mt-2.5 space-y-1.5">
                        <div className="flex justify-between items-center text-xs text-slate-500 dark:text-slate-400 gap-2">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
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
                            {isOver ? 'Over target' : isNear ? 'Near target' : 'On track'} ({committedPct}%)
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatDisplayMoney(activeSummary.category.budgetLimit, currency, privacyMode)}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                          <div
                            className={`h-full transition-all ${
                              isOver ? 'bg-rose-500' : isNear ? 'bg-amber-500' : ''
                            }`}
                            style={{
                              width: `${paidWidth}%`,
                              ...(isOver || isNear
                                ? {}
                                : { backgroundColor: activeSummary.category.color }),
                            }}
                          />
                          {pendingWidth > 0 && (
                            <div
                              className="h-full bg-amber-400/85 dark:bg-amber-500/75 transition-all"
                              style={{ width: `${pendingWidth}%` }}
                              title="Pending advance balance"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="min-w-0 space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Shared Partner Contributions &amp; Fair-Share
                  </p>
                  {activeSummary.sharedTotal === 0 && activeSummary.total > 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Entries in this book are marked Individual (no shared split required).
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {activeSummary.contributions.map((c) => {
                        const pct =
                          activeSummary.sharedTotal > 0
                            ? Math.round((c.amount / activeSummary.sharedTotal) * 100)
                            : 0;
                        return (
                          <div key={c.uid} className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate pr-2">
                              {c.name}
                            </span>
                            <span className="font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                              {formatDisplayMoney(c.amount, currency, privacyMode)} ({pct}%)
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {activeSummary.settlement && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-teal-700 dark:text-teal-300">
                      <div className="flex items-center gap-2">
                        <Scale className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {activeSummary.settlement.splitLabel} split:{' '}
                          <strong>{activeSummary.settlement.fromName}</strong> owes{' '}
                          <strong className="font-mono tabular-nums">
                            {formatDisplayMoney(activeSummary.settlement.amount, currency, privacyMode)}
                          </strong>{' '}
                          to {activeSummary.settlement.toName}
                        </span>
                      </div>
                      {activeSummary.isActiveBook && (
                        <button
                          type="button"
                          onClick={() =>
                            onSettleUp({
                              categoryId: activeSummary.category.id,
                              categoryName: activeSummary.category.name,
                              fromUid: activeSummary.settlement!.fromUid,
                              toName: activeSummary.settlement!.toName,
                              amount: activeSummary.settlement!.amount,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-[11px] font-semibold hover:bg-teal-700 transition-colors whitespace-nowrap"
                        >
                          Settle Up
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {monthlySeries.length > 0 && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Monthly Spend Across Time (tap a month to filter)
                    </p>
                    {selectedMonthYm && (
                      <button
                        type="button"
                        onClick={() => setSelectedMonthYm(null)}
                        className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap"
                      >
                        Show all months
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto pb-1">
                    <div className="h-32 flex items-end gap-2 min-w-full w-max">
                      {monthlySeries.map((m) => {
                        const activeMonth = selectedMonthYm === m.ym;
                        return (
                          <button
                            key={m.ym}
                            type="button"
                            onClick={() => {
                              const nextYm = activeMonth ? null : m.ym;
                              setSelectedMonthYm(nextYm);
                              if (nextYm) {
                                scrollToTarget(entriesListRef.current, 60, 'nearest');
                              }
                            }}
                            className={`min-w-[66px] flex-1 h-full flex flex-col justify-end items-center gap-1 rounded-xl px-1 py-1 transition-colors ${
                              activeMonth
                                ? 'bg-teal-50/80 dark:bg-teal-950/40 ring-1 ring-teal-500/40'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate max-w-full">
                              {formatDisplayMoney(m.amount, currency, privacyMode)}
                            </span>
                            <motion.div
                              initial={{ scaleY: 0 }}
                              animate={{ scaleY: 1 }}
                              transition={{ duration: 0.3 }}
                              style={{
                                height: `${Math.max(12, m.pct * 0.62)}%`,
                                backgroundColor: activeSummary.category.color,
                                transformOrigin: 'bottom',
                              }}
                              className="w-full max-w-[36px] rounded-t-md"
                            />
                            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {m.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div
                ref={entriesListRef}
                className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3 scroll-mt-20"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Entries in {activeSummary.category.name} ({visibleBookTxs.length})
                    </p>
                    {activeSummary.txs.length > 0 && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={bookPendingOnly}
                        onClick={() => setBookPendingOnly((v) => !v)}
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          bookPendingOnly
                            ? 'border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                            : activeBookPendingCount > 0
                              ? 'border-amber-200/80 dark:border-amber-900/60 bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 hover:bg-amber-50/70 dark:hover:bg-amber-950/30'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            bookPendingOnly
                              ? 'bg-amber-500'
                              : activeBookPendingCount > 0
                                ? 'bg-amber-400'
                                : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        />
                        <span>
                          Pending Balance Only{activeBookPendingCount > 0 ? ` (${activeBookPendingCount})` : ''}
                        </span>
                      </button>
                    )}
                  </div>
                  {activeSummary.txs.length > 3 && (
                    <div className="relative w-full sm:w-56">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={bookEntrySearch}
                        onChange={(e) => setBookEntrySearch(e.target.value)}
                        placeholder="Filter book entries..."
                        className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-3 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  )}
                </div>
                {visibleBookTxs.length === 0 ? (
                  <div className="py-6 text-center space-y-2">
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      {activeSummary.txs.length === 0
                        ? 'No entries logged yet. Tap "Add Expense" to record the first milestone.'
                        : bookPendingOnly && activeBookPendingCount === 0
                          ? 'All entries in this book are paid in full!'
                          : 'No entries match your current filters.'}
                    </p>
                    {bookPendingOnly && (
                      <button
                        type="button"
                        onClick={() => setBookPendingOnly(false)}
                        className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                      >
                        Show all entries
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleBookTxs.map((tx) => {
                      const pending = getTransactionBalance(tx);
                      const isPending = tx.type !== 'income' && pending > 0;
                      const isPaidInFull = tx.type !== 'income' && pending === 0;
                      const payerSummary = getTransactionPayerSummary(tx, members);
                      const isZeroAdvance = tx.amount <= 0 && pending > 0;
                      const recurrenceFreq = getTransactionRecurrence(tx, recurring);
                      return (
                        <button
                          key={tx.id}
                          type="button"
                          onClick={() => onEditTx(tx)}
                          className={`w-full py-3 flex items-start justify-between gap-2.5 text-left px-2 -mx-2 rounded-xl transition-colors ${
                            isPending
                              ? 'bg-amber-50/70 dark:bg-amber-950/20 hover:bg-amber-100/70 dark:hover:bg-amber-950/35'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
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
                              {recurrenceFreq && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 text-[10px] font-semibold shrink-0">
                                  <Repeat2 className="w-2.5 h-2.5" />
                                  {frequencyLabel(recurrenceFreq)}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug">
                              <span>{formatShortDate(tx.date)}</span>
                              <span>·</span>
                              <span>
                                {isZeroAdvance
                                  ? 'Unpaid booking'
                                  : `Paid by ${payerSummary.label}`}
                              </span>
                              <span>·</span>
                              <span>{tx.scope === 'shared' ? 'Shared' : 'Individual'}</span>
                            </p>
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs leading-snug">
                              {isPending ? (
                                <span className="font-semibold text-amber-700 dark:text-amber-300">
                                  Balance due: {formatDisplayMoney(pending, currency, privacyMode)}
                                  {tx.balanceDueDate ? ` (due ${formatShortDate(tx.balanceDueDate)})` : ''}
                                </span>
                              ) : isPaidInFull ? (
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  Paid in full
                                </span>
                              ) : null}
                              {tx.additionalAmount && tx.additionalAmount > 0 && (
                                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                  +{formatDisplayMoney(tx.additionalAmount, currency, privacyMode)} extra
                                  {tx.additionalNote ? ` (${tx.additionalNote})` : ''}
                                </span>
                              )}
                              {tx.tipAmount && tx.tipAmount > 0 && (
                                <span className="text-[11px] font-medium text-teal-700 dark:text-teal-300">
                                  +{formatDisplayMoney(tx.tipAmount, currency, privacyMode)} tip
                                  {tx.tipNote ? ` (${tx.tipNote})` : ''}
                                </span>
                              )}
                            </div>
                            {payerSummary.isMultiPayment && (
                              <p className="text-[11px] text-teal-700 dark:text-teal-300 break-words font-mono tabular-nums">
                                {payerSummary.uniquePayers
                                  .map(
                                    (u) =>
                                      `${u.name} ${formatDisplayMoney(u.amount, currency, privacyMode)}`
                                  )
                                  .join(' + ')}
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0 pt-0.5">
                            <span
                              className={`block text-sm font-mono tabular-nums font-semibold ${
                                isPending
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              {formatDisplayMoney(tx.amount, currency, privacyMode)}
                            </span>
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
                            {isPending && (
                              <span className="mt-1 inline-block px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-semibold">
                                Pay Balance
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          ) : null}
        </div>
      </div>

      {/* Create / Edit Category Modal */}
      <AnimatePresence>
        {showBookModal && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4 overflow-hidden touch-none overscroll-none"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowBookModal(false);
              }
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="w-full max-w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden overscroll-none touch-pan-y"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-6 pt-5 pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingBook ? 'Edit Book / Category' : 'New Event Book or Category'}
                </h3>
                <button
                  onClick={() => setShowBookModal(false)}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveBook} className="flex-1 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain p-6 space-y-4 touch-pan-y">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={50}
                    value={bookName}
                    onChange={(e) => setBookName(e.target.value)}
                    placeholder="e.g. Family Vacation, Home Upgrade, Mutual Funds"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Book Type
                    </label>
                    <select
                      value={bookKind}
                      onChange={(e) => {
                        const nextKind = e.target.value as CategoryKind;
                        setBookKind(nextKind);
                        if (!editingBook) {
                          setBookScope(nextKind === 'event' ? 'shared' : 'personal');
                        }
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      <option value="event">Event / Goal Book</option>
                      <option value="expense">Regular Expense</option>
                      <option value="recurring">Recurring Bills</option>
                      <option value="savings">Savings</option>
                      <option value="fd">Fixed Deposit (FD)</option>
                      <option value="income">Income</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Target Budget
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={bookBudget}
                      onChange={(e) => setBookBudget(e.target.value)}
                      placeholder="e.g. 85000"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Visibility Scope
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setBookScope('shared')}
                      className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                        bookScope === 'shared'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Shared Household
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookScope('personal')}
                      className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                        bookScope === 'personal'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Individual Only
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Icon
                    </label>
                    <select
                      value={bookIcon}
                      onChange={(e) => setBookIcon(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      {CATEGORY_ICON_OPTIONS.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Target Split (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={bookSplit}
                      onChange={(e) => setBookSplit(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Color
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {CATEGORY_COLOR_OPTIONS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setBookColor(c)}
                        style={{ backgroundColor: c }}
                        className={`w-6 h-6 rounded-full transition-transform ${
                          bookColor === c
                            ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110'
                            : ''
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={bookIsActive}
                    onChange={(e) => setBookIsActive(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded accent-teal-600 shrink-0"
                  />
                  <div className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Active / Ongoing Book
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Turn off when finished to hide from Home and lock all entries read-only.
                    </span>
                  </div>
                </label>

                <button
                  type="submit"
                  disabled={savingBook}
                  className="w-full min-h-[46px] rounded-xl bg-teal-600 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                >
                  {savingBook ? 'Saving...' : editingBook ? 'Save Changes' : 'Create Book'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
