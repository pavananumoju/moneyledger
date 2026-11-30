import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pause,
  Pencil,
  Play,
  Plus,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import {
  createRecurringObligation,
  deleteRecurringObligation,
  markRecurringPaid,
  updateHouseholdSettings,
  updateRecurringObligation,
} from '../services/householdService';
import type {
  Category,
  CurrencyCode,
  Household,
  HouseholdMember,
  RecurringFrequency,
  RecurringObligation,
  Transaction,
  TransactionScope,
} from '../types';
import {
  addFrequency,
  formatDisplayMoney,
  formatShortDate,
  frequencyLabel,
  getCategoryScope,
  getCurrencySymbol,
  getMonthBounds,
  getOverdueRecurring,
  getTransactionBalance,
  isCategoryActive,
  projectRecurringInRange,
  toISODate,
} from '../utils/finance';
import { CategoryIcon } from './CategoryIcon';

interface RecurringCashflowViewProps {
  household: Household;
  currentUid: string;
  currentName: string;
  privacyMode?: boolean;
  members: HouseholdMember[];
  categories: Category[];
  recurring: RecurringObligation[];
  transactions?: Transaction[];
  initialScheduleWindow?: 5 | 15 | 30;
  onScheduleWindowChange?: (days: 5 | 15 | 30) => void;
  onSuccessToast: (msg: string) => void;
}

export const RecurringCashflowView: React.FC<RecurringCashflowViewProps> = ({
  household,
  currentUid,
  currentName,
  privacyMode = false,
  members,
  categories,
  recurring,
  transactions = [],
  initialScheduleWindow = 30,
  onScheduleWindowChange,
  onSuccessToast,
}) => {
  const hasSavedBalance = (household.bankBalance ?? 0) > 0;
  const [showBalanceCheck, setShowBalanceCheck] = useState(hasSavedBalance);
  const [balanceInput, setBalanceInput] = useState(
    hasSavedBalance ? String(household.bankBalance) : ''
  );
  const [savingBalance, setSavingBalance] = useState(false);
  const [ruleFilter, setRuleFilter] = useState<'all' | 'active' | 'paused' | 'monthly' | 'annual'>('all');
  const [scheduleWindowDays, setScheduleWindowDays] = useState<5 | 15 | 30>(initialScheduleWindow);
  const [skippingId, setSkippingId] = useState<string | null>(null);
  const balanceCheckRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setScheduleWindowDays(initialScheduleWindow);
  }, [initialScheduleWindow]);

  const updateScheduleWindow = (days: 5 | 15 | 30) => {
    setScheduleWindowDays(days);
    onScheduleWindowChange?.(days);
  };

  const [showModal, setShowModal] = useState(false);
  const [editingRec, setEditingRec] = useState<RecurringObligation | null>(null);

  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [type, setType] = useState<'expense' | 'savings' | 'fd'>('expense');
  const [scope, setScope] = useState<TransactionScope>('personal');
  const [categoryId, setCategoryId] = useState('');
  const [nextDueDate, setNextDueDate] = useState(toISODate());
  const [ownerUid, setOwnerUid] = useState(currentUid);
  const [notes, setNotes] = useState('');
  const [savingRec, setSavingRec] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [confirmDeleteRecId, setConfirmDeleteRecId] = useState<string | null>(null);

  const scopedCategories = useMemo(
    () =>
      categories.filter((c) => {
        if (getCategoryScope(c) !== scope) return false;
        if (isCategoryActive(c)) return true;
        return Boolean(editingRec && c.id === editingRec.categoryId);
      }),
    [categories, scope, editingRec]
  );

  useEffect(() => {
    setBalanceInput((household.bankBalance ?? 0) > 0 ? String(household.bankBalance) : '');
  }, [household.bankBalance]);

  const todayStr = toISODate();
  const { monthEnd, next30End } = useMemo(() => {
    const [yStr, mStr, dStr] = todayStr.split('-');
    const y = Number(yStr);
    const m0 = Number(mStr) - 1;
    const d = Number(dStr);
    return {
      monthEnd: getMonthBounds(y, m0).end,
      next30End: toISODate(new Date(y, m0, d + 30)),
    };
  }, [todayStr]);

  const overdueOccurrences = useMemo(
    () => getOverdueRecurring(recurring, todayStr),
    [recurring, todayStr]
  );

  const remainingMonthOccurrences = useMemo(
    () => projectRecurringInRange(recurring, todayStr, monthEnd, todayStr),
    [recurring, todayStr, monthEnd]
  );

  const next30Occurrences = useMemo(
    () => projectRecurringInRange(recurring, todayStr, next30End, todayStr),
    [recurring, todayStr, next30End]
  );

  const visibleScheduleOccurrences = useMemo(
    () => next30Occurrences.filter((o) => o.daysUntilDue <= scheduleWindowDays),
    [next30Occurrences, scheduleWindowDays]
  );

  const upcoming7DaysTotal = useMemo(
    () =>
      next30Occurrences
        .filter((o) => o.daysUntilDue <= 7)
        .reduce((s, o) => s + o.amount, 0),
    [next30Occurrences]
  );

  const remainingMonthTotal = useMemo(
    () => remainingMonthOccurrences.reduce((s, o) => s + o.amount, 0),
    [remainingMonthOccurrences]
  );

  const upcoming15DaysOccurrences = useMemo(
    () => next30Occurrences.filter((o) => o.daysUntilDue <= 15),
    [next30Occurrences]
  );

  const upcoming15DaysTotal = useMemo(
    () => upcoming15DaysOccurrences.reduce((s, o) => s + o.amount, 0),
    [upcoming15DaysOccurrences]
  );

  const next15End = useMemo(() => {
    const [yStr, mStr, dStr] = todayStr.split('-');
    return toISODate(new Date(Number(yStr), Number(mStr) - 1, Number(dStr) + 15));
  }, [todayStr]);

  const pendingAdvanceDueNext15 = useMemo(
    () =>
      transactions
        .filter(
          (tx) =>
            tx.type !== 'income' &&
            tx.balanceDueDate &&
            tx.balanceDueDate >= todayStr &&
            tx.balanceDueDate <= next15End &&
            getTransactionBalance(tx) > 0
        )
        .reduce((s, tx) => s + getTransactionBalance(tx), 0),
    [transactions, todayStr, next15End]
  );

  const totalOutflowNext15 = upcoming15DaysTotal + pendingAdvanceDueNext15;

  const annualObligationTotal = useMemo(() => {
    return recurring
      .filter((r) => r.isActive)
      .reduce((sum, r) => {
        const mult =
          r.frequency === 'weekly'
            ? 52
            : r.frequency === 'monthly'
              ? 12
              : r.frequency === 'quarterly'
                ? 4
                : r.frequency === 'half_yearly'
                  ? 2
                  : 1;
        return sum + r.amount * mult;
      }, 0);
  }, [recurring]);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const filteredRules = useMemo(() => {
    return recurring.filter((r) => {
      if (ruleFilter === 'active') return r.isActive;
      if (ruleFilter === 'paused') return !r.isActive;
      if (ruleFilter === 'monthly') return r.frequency === 'monthly' || r.frequency === 'weekly';
      if (ruleFilter === 'annual') {
        return r.frequency === 'quarterly' || r.frequency === 'half_yearly' || r.frequency === 'yearly';
      }
      return true;
    });
  }, [recurring, ruleFilter]);

  const afterMonthBalance = (household.bankBalance ?? 0) - totalOutflowNext15;

  const handleSaveBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBalance(true);
    try {
      await updateHouseholdSettings(household.id, {
        bankBalance: Number(balanceInput) || 0,
      });
      onSuccessToast(Number(balanceInput) > 0 ? 'Bank balance check updated' : 'Bank balance cleared');
    } catch {
      onSuccessToast('Unable to update balance right now');
    } finally {
      setSavingBalance(false);
    }
  };

  const openCreateModal = () => {
    setEditingRec(null);
    const personalCats = categories.filter(
      (c) => getCategoryScope(c) === 'personal' && isCategoryActive(c)
    );
    const defaultCat =
      personalCats.find((c) => c.kind === 'recurring') || personalCats[0] || categories[0];
    setTitle('');
    setAmount('');
    setFrequency('monthly');
    setType('expense');
    setScope('personal');
    setCategoryId(defaultCat?.id || '');
    setNextDueDate(toISODate());
    setOwnerUid(currentUid);
    setNotes('');
    setShowModal(true);
  };

  useModalScrollLock(showModal);

  const openEditModal = (rec: RecurringObligation) => {
    setEditingRec(rec);
    setTitle(rec.title);
    setAmount(String(rec.amount));
    setFrequency(rec.frequency);
    setType(rec.type);
    setScope(rec.scope);
    setCategoryId(rec.categoryId);
    setNextDueDate(rec.nextDueDate);
    setOwnerUid(rec.ownerUid);
    setNotes(rec.notes);
    setShowModal(true);
  };

  const handleScopeChange = (nextScope: TransactionScope) => {
    setScope(nextScope);
    const currentCat = categories.find((c) => c.id === categoryId);
    if (
      !currentCat ||
      getCategoryScope(currentCat) !== nextScope ||
      (!editingRec && !isCategoryActive(currentCat))
    ) {
      const nextScoped = categories.filter(
        (c) =>
          getCategoryScope(c) === nextScope &&
          (isCategoryActive(c) || (editingRec && c.id === editingRec.categoryId))
      );
      setCategoryId(nextScoped[0]?.id || '');
    }
  };

  const handleSaveRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return;

    const cat =
      scopedCategories.find((c) => c.id === categoryId) ||
      categories.find((c) => c.id === categoryId) ||
      categories[0];
    const owner = members.find((m) => m.uid === ownerUid);
    const ownerName = owner?.displayName || currentName;

    setSavingRec(true);
    try {
      if (editingRec) {
        await updateRecurringObligation(household.id, editingRec.id, {
          title: title.trim(),
          amount: num,
          frequency,
          type,
          scope,
          categoryId: cat.id,
          categoryName: cat.name,
          nextDueDate,
          ownerUid,
          ownerName,
          isTaxDeductible: false,
          notes: notes.trim(),
        });
        onSuccessToast('Recurring rule updated');
      } else {
        await createRecurringObligation(household.id, currentUid, {
          title: title.trim(),
          amount: num,
          frequency,
          type,
          scope,
          categoryId: cat.id,
          categoryName: cat.name,
          nextDueDate,
          ownerUid,
          ownerName,
          isTaxDeductible: false,
          notes: notes.trim(),
        });
        onSuccessToast('Recurring obligation scheduled');
      }
      setShowModal(false);
    } catch {
      onSuccessToast('Unable to save recurring rule');
    } finally {
      setSavingRec(false);
    }
  };

  const handleMarkPaid = async (occRecurringId: string) => {
    const rec = recurring.find((r) => r.id === occRecurringId);
    if (!rec) return;
    setPayingId(rec.id);
    try {
      await markRecurringPaid(
        household.id,
        currentUid,
        currentName,
        household.currency,
        rec,
        todayStr
      );
      onSuccessToast(`Logged ${rec.title} & advanced next due date`);
    } catch {
      onSuccessToast('Unable to mark paid right now');
    } finally {
      setPayingId(null);
    }
  };

  const handleSkipCycle = async (occRecurringId: string) => {
    const rec = recurring.find((r) => r.id === occRecurringId);
    if (!rec) return;
    setSkippingId(rec.id);
    try {
      const nextDue = addFrequency(rec.nextDueDate, rec.frequency);
      await updateRecurringObligation(household.id, rec.id, { nextDueDate: nextDue });
      onSuccessToast(`Skipped cycle · next due ${formatShortDate(nextDue)}`);
    } catch {
      onSuccessToast('Unable to skip cycle right now');
    } finally {
      setSkippingId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            Recurring Obligations &amp; Upcoming Schedule
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track monthly EMIs, half-yearly LIC &amp; health insurance, and yearly renewals.
          </p>
        </div>
        <button
          onClick={openCreateModal}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Recurring Rule
        </button>
      </div>

      {/* Overdue Unpaid Obligations */}
      {overdueOccurrences.length > 0 && (
        <section className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <h3 className="text-sm font-bold">
              Overdue Unpaid Obligations ({overdueOccurrences.length})
            </h3>
          </div>
          <div className="divide-y divide-rose-200/70 dark:divide-rose-900/50">
            {overdueOccurrences.map((occ) => (
              <div
                key={`overdue-${occ.recurringId}`}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-rose-950 dark:text-rose-100 truncate">
                    {occ.title}
                  </p>
                  <p className="text-xs text-rose-700 dark:text-rose-300">
                    Due {formatShortDate(occ.dueDate)} ({Math.abs(occ.daysUntilDue)}d overdue) ·{' '}
                    {frequencyLabel(occ.frequency)} · {occ.ownerName}
                  </p>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                  <span className="text-sm font-mono font-bold tabular-nums text-rose-950 dark:text-rose-100 mr-1">
                    {formatDisplayMoney(occ.amount, household.currency, privacyMode)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSkipCycle(occ.recurringId)}
                    disabled={skippingId === occ.recurringId || payingId === occ.recurringId}
                    className="min-h-[38px] px-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-medium hover:bg-rose-100/70 dark:hover:bg-rose-900/40 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                    title="Skip this due date without logging an expense"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMarkPaid(occ.recurringId)}
                    disabled={payingId === occ.recurringId || skippingId === occ.recurringId}
                    className="min-h-[38px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    {payingId === occ.recurringId ? '...' : 'Mark Paid'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Upcoming Deductions Projection Strip + Optional Bank Balance Check */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">Due Next 7 Days</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 truncate">
              {formatDisplayMoney(upcoming7DaysTotal, household.currency, privacyMode)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {next30Occurrences.filter((o) => o.daysUntilDue <= 7).length} upcoming deductions
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">Due Next 15 Days</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {formatDisplayMoney(totalOutflowNext15, household.currency, privacyMode)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {upcoming15DaysOccurrences.length} scheduled
              {pendingAdvanceDueNext15 > 0
                ? ` + ${formatDisplayMoney(pendingAdvanceDueNext15, household.currency, privacyMode)} advance due`
                : ' across month boundary'}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">Annualized Run-Rate</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {formatDisplayMoney(annualObligationTotal, household.currency, privacyMode)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              All active EMIs, SIPs &amp; renewals / year
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() =>
              setShowBalanceCheck((v) => {
                const next = !v;
                if (next) {
                  window.setTimeout(() => {
                    balanceCheckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }, 60);
                }
                return next;
              })
            }
            className="inline-flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline text-left"
          >
            {showBalanceCheck ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
            {hasSavedBalance
              ? `Bank Balance Runway (${formatDisplayMoney(household.bankBalance, household.currency, privacyMode)})`
              : 'Check if your current bank balance covers this month'}
          </button>

          {showBalanceCheck && (
            <div ref={balanceCheckRef} className="mt-3 space-y-3 scroll-mt-20">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <form onSubmit={handleSaveBalance} className="flex gap-2 w-full sm:max-w-sm">
                  <input
                    type="number"
                    step="any"
                    value={balanceInput}
                    onChange={(e) => setBalanceInput(e.target.value)}
                    placeholder="Optional current balance (e.g. 85000)"
                    className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm font-mono text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={savingBalance}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {savingBalance ? 'Saving...' : 'Check'}
                  </button>
                </form>

                {hasSavedBalance && (
                  <div className="flex items-center gap-2 text-xs">
                    {afterMonthBalance >= 0 ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-slate-600 dark:text-slate-300">
                          Covered with{' '}
                          <strong className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatDisplayMoney(afterMonthBalance, household.currency, privacyMode)}
                          </strong>{' '}
                          safe-to-spend buffer after deductions.
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="text-amber-800 dark:text-amber-300">
                          Needs{' '}
                          <strong className="font-mono tabular-nums">
                            {formatDisplayMoney(Math.abs(afterMonthBalance), household.currency, privacyMode)}
                          </strong>{' '}
                          top-up before month end.
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {hasSavedBalance && (household.bankBalance ?? 0) > 0 && (
                <div className="space-y-1">
                  <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                    <div
                      className={afterMonthBalance >= 0 ? 'bg-amber-500 h-full' : 'bg-rose-500 h-full'}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((totalOutflowNext15 / Math.max(1, household.bankBalance)) * 100)
                        )}%`,
                      }}
                    />
                    {afterMonthBalance > 0 && (
                      <div className="bg-emerald-500 h-full flex-1" />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Date-Wise Upcoming Deductions */}
        <section className="lg:col-span-6 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Date-Wise Upcoming Deductions (Next {scheduleWindowDays} Days)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chronological schedule so you know exact dates before funds are debited.
              </p>
            </div>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
              {([5, 15, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => updateScheduleWindow(days)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                    scheduleWindowDays === days
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {days}d
                </button>
              ))}
            </div>
          </div>

          {visibleScheduleOccurrences.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No recurring obligations due in the next {scheduleWindowDays} days.
              </p>
              {scheduleWindowDays < 30 && next30Occurrences.length > 0 && (
                <button
                  type="button"
                  onClick={() => updateScheduleWindow(30)}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                >
                  Show all {next30Occurrences.length} due in next 30 days
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleScheduleOccurrences.map((occ) => {
                const cat = catMap.get(occ.categoryId);
                return (
                  <div
                    key={`${occ.recurringId}-${occ.dueDate}`}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: cat?.color || '#0D9488' }}
                      >
                        <CategoryIcon icon={cat?.icon || 'landmark'} className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {occ.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {formatShortDate(occ.dueDate)} ·{' '}
                          {occ.daysUntilDue === 0
                            ? 'Due today'
                            : `In ${occ.daysUntilDue}d`}{' '}
                          · {frequencyLabel(occ.frequency)} · {occ.ownerName}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <span className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white mr-1">
                        {formatDisplayMoney(occ.amount, household.currency, privacyMode)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSkipCycle(occ.recurringId)}
                        disabled={skippingId === occ.recurringId || payingId === occ.recurringId}
                        className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        title="Skip this due date"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        Skip
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMarkPaid(occ.recurringId)}
                        disabled={payingId === occ.recurringId || skippingId === occ.recurringId}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        {payingId === occ.recurringId ? '...' : 'Mark Paid'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* All Recurring Rules (Monthly, Half-Yearly, Yearly) */}
        <section className="lg:col-span-6 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
          <div className="space-y-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                All Scheduled Rules ({recurring.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monthly EMIs, half-yearly insurance, yearly software &amp; renewal obligations.
              </p>
            </div>

            {recurring.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-full sm:w-fit">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'active', label: 'Active' },
                    { id: 'paused', label: 'Paused' },
                    { id: 'monthly', label: 'Monthly' },
                    { id: 'annual', label: 'Quarterly / Annual' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setRuleFilter(f.id)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                      ruleFilter === f.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {recurring.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No recurring rules added yet.
              </p>
              <button
                onClick={openCreateModal}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700"
              >
                Schedule First EMI / Insurance
              </button>
            </div>
          ) : filteredRules.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No rules match the selected filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRules.map((rec) => {
                const cat = catMap.get(rec.categoryId);
                return (
                  <div
                    key={rec.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: cat?.color || '#0D9488' }}
                      >
                        <CategoryIcon icon={cat?.icon || 'landmark'} className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-semibold truncate ${
                            rec.isActive
                              ? 'text-slate-900 dark:text-white'
                              : 'text-slate-400 dark:text-slate-500 line-through'
                          }`}
                        >
                          {rec.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {frequencyLabel(rec.frequency)} · Next: {formatShortDate(rec.nextDueDate)} ·{' '}
                          {rec.categoryName} · {rec.scope === 'shared' ? 'Shared' : 'Individual'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                      <span className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white mr-2">
                        {formatDisplayMoney(rec.amount, household.currency, privacyMode)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await updateRecurringObligation(household.id, rec.id, {
                                isActive: !rec.isActive,
                              });
                            } catch {
                              onSuccessToast('Unable to update rule right now');
                            }
                          }}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                          aria-label={rec.isActive ? 'Pause rule' : 'Resume rule'}
                        >
                          {rec.isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                          aria-label="Edit recurring rule"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteRecId === rec.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await deleteRecurringObligation(household.id, rec.id);
                                  setConfirmDeleteRecId(null);
                                  onSuccessToast('Recurring rule deleted');
                                } catch {
                                  onSuccessToast('Unable to delete rule right now');
                                }
                              }}
                              className="min-h-[38px] px-2.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 whitespace-nowrap"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRecId(null)}
                              className="min-h-[38px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRecId(rec.id)}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            aria-label="Delete recurring rule"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Add/Edit Recurring Modal */}
      <AnimatePresence>
        {showModal && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4 overflow-hidden touch-none overscroll-none"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowModal(false);
              }
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="w-full max-w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden overscroll-none touch-pan-y"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-6 pt-5 pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingRec ? 'Edit Recurring Rule' : 'Schedule Recurring Obligation'}
                </h3>
                <button
                  onClick={() => setShowModal(false)}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveRecurring} className="flex-1 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain p-6 space-y-4 touch-pan-y">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 min-w-0">
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Obligation Title
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Home Loan EMI, LIC Policy, Adobe Pro"
                      className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Amount ({getCurrencySymbol(household.currency as CurrencyCode)})
                    </label>
                    <input
                      type="number"
                      required
                      step="any"
                      min="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="e.g. 24500"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Frequency
                    </label>
                    <select
                      value={frequency}
                      onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly (EMI / SIP)</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="half_yearly">Half-Yearly (LIC / Health Ins.)</option>
                      <option value="yearly">Yearly (Software / Renewal)</option>
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Next Due Date
                    </label>
                    <input
                      type="date"
                      required
                      value={nextDueDate}
                      onChange={(e) => setNextDueDate(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Entry Scope
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => handleScopeChange('shared')}
                      className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                        scope === 'shared'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Shared Household
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScopeChange('personal')}
                      className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                        scope === 'personal'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Individual
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {scope === 'shared' ? 'Shared Book / Category' : 'Individual Category'}
                    </label>
                    <select
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      {scopedCategories.length === 0 ? (
                        <option value="">
                          No active {scope === 'shared' ? 'Shared' : 'Individual'} books yet
                        </option>
                      ) : (
                        scopedCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Type
                    </label>
                    <select
                      value={type}
                      onChange={(e) => setType(e.target.value as 'expense' | 'savings' | 'fd')}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      <option value="expense">Expense / Bill / EMI</option>
                      <option value="savings">Recurring Savings / SIP</option>
                      <option value="fd">Recurring FD</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Owner
                  </label>
                  <select
                    value={ownerUid}
                    onChange={(e) => setOwnerUid(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {members.length > 0 ? (
                      members.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.displayName}
                        </option>
                      ))
                    ) : (
                      <option value={currentUid}>{currentName}</option>
                    )}
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={savingRec}
                  className="w-full min-h-[46px] rounded-xl bg-teal-600 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                >
                  {savingRec ? 'Saving...' : editingRec ? 'Update Rule' : 'Save Schedule'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
