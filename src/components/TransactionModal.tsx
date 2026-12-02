import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Lock, Pencil, Plus, Repeat2, Trash2, Users, X } from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import {
  addExtraOrTipToTransaction,
  createCategory,
  createTransaction,
  deleteTransaction,
  recordBalancePayment,
  updateTransaction,
} from '../services/householdService';
import type {
  Category,
  CurrencyCode,
  HouseholdMember,
  RecurringObligation,
  Transaction,
  TransactionPayment,
  TransactionScope,
  TransactionType,
} from '../types';
import {
  getTransactionPayerSummary,
  getTransactionPayments,
} from '../utils/backup';
import {
  formatFullDate,
  formatMoney,
  formatShortDate,
  frequencyLabel,
  getCategoryScope,
  getCurrencySymbol,
  getTransactionBalance,
  getTransactionRecurrence,
  isCategoryActive,
  toISODate,
  triggerHaptic,
} from '../utils/finance';
import { CATEGORY_COLOR_OPTIONS, CategoryIcon } from './CategoryIcon';

export interface TransactionPrefill {
  title?: string;
  amount?: number;
  totalAmount?: number;
  balanceDueDate?: string;
  categoryId?: string;
  paidByUid?: string;
  type?: TransactionType;
  scope?: TransactionScope;
  notes?: string;
}

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  householdId: string;
  currentUid: string;
  currentName: string;
  currency: CurrencyCode;
  members: HouseholdMember[];
  categories: Category[];
  recurring?: RecurringObligation[];
  editingTx?: Transaction | null;
  prefill?: TransactionPrefill | null;
  defaultDate?: string;
  defaultCategoryId?: string;
  recentTransactions?: Transaction[];
  onSuccessToast: (msg: string) => void;
}

const QUICK_TEMPLATES = [
  { label: 'Fixed Deposit (FD)', title: 'Fixed Deposit Transfer', catMatch: 'fd', type: 'fd' as TransactionType },
  { label: 'Mutual Fund (MF)', title: 'Mutual Fund SIP', catMatch: 'mutual', type: 'savings' as TransactionType },
  { label: 'Family Event', title: 'Family Event Expense', catMatch: 'event', type: 'expense' as TransactionType },
  { label: 'Groceries', title: 'Household Groceries', catMatch: 'daily', type: 'expense' as TransactionType },
];

const QUICK_AMOUNT_DELTAS = [100, 500, 1000, 5000];

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  householdId,
  currentUid,
  currentName,
  currency,
  members,
  categories,
  recurring = [],
  editingTx,
  prefill,
  defaultDate,
  defaultCategoryId,
  recentTransactions = [],
  onSuccessToast,
}) => {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<TransactionType>('expense');
  const [scope, setScope] = useState<TransactionScope>('shared');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(toISODate());
  const [paidByUid, setPaidByUid] = useState(currentUid);
  const [notes, setNotes] = useState('');
  const [isPartialPayment, setIsPartialPayment] = useState(false);
  const [totalAmount, setTotalAmount] = useState('');
  const [balanceDueDate, setBalanceDueDate] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLOR_OPTIONS[0]);
  const [creatingCat, setCreatingCat] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [showPayBalance, setShowPayBalance] = useState(false);
  const [payAmt, setPayAmt] = useState('');
  const [payDate, setPayDate] = useState(toISODate());
  const [payByUid, setPayByUid] = useState(currentUid);
  const [payNote, setPayNote] = useState('');
  const [payingBalance, setPayingBalance] = useState(false);
  const [showBalExtras, setShowBalExtras] = useState(false);
  const [balExtraAmt, setBalExtraAmt] = useState('');
  const [balExtraNote, setBalExtraNote] = useState('');
  const [balTipAmt, setBalTipAmt] = useState('');
  const [balTipNote, setBalTipNote] = useState('');
  const [balAutoSyncFull, setBalAutoSyncFull] = useState(true);

  // Form-level Additional Charges & Tip
  const [showExtrasFields, setShowExtrasFields] = useState(false);
  const [additionalAmount, setAdditionalAmount] = useState('');
  const [additionalNote, setAdditionalNote] = useState('');
  const [tipAmount, setTipAmount] = useState('');
  const [tipNote, setTipNote] = useState('');
  const [extrasPaidNowInMulti, setExtrasPaidNowInMulti] = useState(true);

  // Locked Details quick "+ Add Extra Charge / Tip" panel
  const [showAddExtraPanel, setShowAddExtraPanel] = useState(false);
  const [quickExtraAmt, setQuickExtraAmt] = useState('');
  const [quickExtraNote, setQuickExtraNote] = useState('');
  const [quickTipAmt, setQuickTipAmt] = useState('');
  const [quickTipNote, setQuickTipNote] = useState('');
  const [quickExtraPaidNow, setQuickExtraPaidNow] = useState(true);
  const [quickExtraByUid, setQuickExtraByUid] = useState(currentUid);
  const [quickExtraDate, setQuickExtraDate] = useState(toISODate());
  const [savingQuickExtra, setSavingQuickExtra] = useState(false);

  const [useMultiPayer, setUseMultiPayer] = useState(false);
  const [paymentDrafts, setPaymentDrafts] = useState<
    Array<{
      id: string;
      amount: string;
      date: string;
      paidByUid: string;
      label: string;
      note: string;
    }>
  >([]);

  const EXTRA_TRANCHE_LABELS = useMemo(
    () => new Set(['Tip', 'Additional Charge', 'Extra + Tip']),
    []
  );

  const multiPayerSum = useMemo(() => {
    const sum = paymentDrafts.reduce((s, d) => {
      const n = Number(d.amount);
      return Number.isFinite(n) && n > 0 ? s + n : s;
    }, 0);
    return Math.round(sum * 100) / 100;
  }, [paymentDrafts]);

  const multiPayerExtrasAllocated = useMemo(() => {
    const sum = paymentDrafts.reduce((s, d) => {
      if (!EXTRA_TRANCHE_LABELS.has(d.label.trim())) return s;
      const n = Number(d.amount);
      return Number.isFinite(n) && n > 0 ? s + n : s;
    }, 0);
    return Math.round(sum * 100) / 100;
  }, [paymentDrafts, EXTRA_TRANCHE_LABELS]);

  const parentBook = useMemo(
    () => (editingTx ? categories.find((c) => c.id === editingTx.categoryId) || null : null),
    [editingTx, categories]
  );
  const isBookClosed = parentBook ? !isCategoryActive(parentBook) : false;

  const scopedCategories = useMemo(
    () =>
      categories.filter((c) => {
        if (getCategoryScope(c) !== scope) return false;
        if (isCategoryActive(c)) return true;
        return Boolean(editingTx && c.id === editingTx.categoryId);
      }),
    [categories, scope, editingTx]
  );

  const recentUniqueEntries = useMemo(() => {
    const seen = new Set<string>();
    const list: Transaction[] = [];
    for (const tx of recentTransactions) {
      const key = tx.title.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(tx);
      if (list.length >= 4) break;
    }
    return list;
  }, [recentTransactions]);

  const backdropRef = useRef<HTMLDivElement>(null);
  useModalScrollLock(isOpen, backdropRef);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setShowNewCat(false);
    setConfirmDelete(false);
    setDeleting(false);

    setShowPayBalance(false);
    setPayNote('');
    setPayingBalance(false);
    setShowBalExtras(false);
    setBalExtraAmt('');
    setBalExtraNote('');
    setBalTipAmt('');
    setBalTipNote('');
    setBalAutoSyncFull(true);
    setExtrasPaidNowInMulti(true);

    setShowAddExtraPanel(false);
    setQuickExtraAmt('');
    setQuickExtraNote('');
    setQuickTipAmt('');
    setQuickTipNote('');
    setQuickExtraByUid(currentUid);
    setQuickExtraDate(toISODate());
    setSavingQuickExtra(false);

    if (editingTx) {
      const pending = getTransactionBalance(editingTx);
      const existingPayments = getTransactionPayments(editingTx, members);
      const hasMulti = Array.isArray(editingTx.payments) && editingTx.payments.length > 1;
      const existingAddl = editingTx.additionalAmount || 0;
      const existingTip = editingTx.tipAmount || 0;
      const existingExtras = Math.round((existingAddl + existingTip) * 100) / 100;

      setIsLocked(true);
      setTitle(editingTx.title);
      if (pending > 0) {
        setAmount(String(editingTx.amount));
        const baseBill =
          existingExtras > 0 && (editingTx.totalAmount || editingTx.amount) > existingExtras
            ? Math.round(((editingTx.totalAmount || editingTx.amount) - existingExtras) * 100) / 100
            : editingTx.totalAmount || editingTx.amount;
        setTotalAmount(String(baseBill));
      } else {
        const basePaid =
          !hasMulti && existingExtras > 0 && editingTx.amount > existingExtras
            ? Math.round((editingTx.amount - existingExtras) * 100) / 100
            : editingTx.amount;
        setAmount(String(basePaid));
        setTotalAmount('');
      }
      setType(editingTx.type);
      setScope(editingTx.scope);
      setCategoryId(editingTx.categoryId);
      setDate(editingTx.date);
      setPaidByUid(editingTx.paidByUid);
      setNotes(editingTx.notes);
      setIsPartialPayment(pending > 0);
      setBalanceDueDate(pending > 0 && editingTx.balanceDueDate ? editingTx.balanceDueDate : '');
      setAdditionalAmount(existingAddl > 0 ? String(existingAddl) : '');
      setAdditionalNote(editingTx.additionalNote || '');
      setTipAmount(existingTip > 0 ? String(existingTip) : '');
      setTipNote(editingTx.tipNote || '');
      setShowExtrasFields(existingExtras > 0);

      setPayAmt(pending > 0 ? String(pending) : '');
      setPayDate(toISODate());
      setPayByUid(currentUid);
      setQuickExtraPaidNow(pending <= 0);
      setUseMultiPayer(hasMulti);
      setPaymentDrafts(
        hasMulti
          ? existingPayments.map((p, idx) => ({
              id: p.id || `pay_${idx + 1}`,
              amount: String(p.amount),
              date: p.date,
              paidByUid: p.paidByUid,
              label: p.label || (idx === 0 ? 'Advance' : 'Balance'),
              note: p.note || '',
            }))
          : []
      );
    } else {
      setIsLocked(false);
      setUseMultiPayer(false);
      setPaymentDrafts([]);
      setShowExtrasFields(false);
      setAdditionalAmount('');
      setAdditionalNote('');
      setTipAmount('');
      setTipNote('');

      const explicitCat = categories.find(
        (c) => c.id === (prefill?.categoryId || defaultCategoryId)
      );
      const initialScope: TransactionScope =
        prefill?.scope || (explicitCat ? getCategoryScope(explicitCat) : 'shared');
      const matchingScopeCats = categories.filter(
        (c) => getCategoryScope(c) === initialScope && isCategoryActive(c)
      );
      const initialCat =
        (explicitCat && getCategoryScope(explicitCat) === initialScope && isCategoryActive(explicitCat)
          ? explicitCat
          : matchingScopeCats[0]) || explicitCat;

      setTitle(prefill?.title || '');
      setAmount(
        prefill?.amount !== undefined && prefill.amount >= 0
          ? String(prefill.amount)
          : ''
      );
      setType(
        prefill?.type ||
          (initialCat?.kind === 'fd'
            ? 'fd'
            : initialCat?.kind === 'savings'
              ? 'savings'
              : initialCat?.kind === 'income'
                ? 'income'
                : 'expense')
      );
      setScope(initialScope);
      setCategoryId(initialCat?.id || '');
      setDate(defaultDate || toISODate());
      setPaidByUid(prefill?.paidByUid || currentUid);
      setNotes(prefill?.notes || '');
      const hasPrefillPartial = Boolean(
        prefill?.totalAmount &&
          prefill?.amount !== undefined &&
          prefill.totalAmount > prefill.amount
      );
      setIsPartialPayment(hasPrefillPartial);
      setTotalAmount(hasPrefillPartial && prefill?.totalAmount ? String(prefill.totalAmount) : '');
      setBalanceDueDate(hasPrefillPartial && prefill?.balanceDueDate ? prefill.balanceDueDate : '');
    }
  }, [isOpen, editingTx, prefill, categories, defaultCategoryId, defaultDate, currentUid, members]);

  const applyTemplate = (tpl: (typeof QUICK_TEMPLATES)[number]) => {
    triggerHaptic(8);
    setTitle(tpl.title);
    setType(tpl.type);
    const matched = categories.find((c) =>
      c.name.toLowerCase().includes(tpl.catMatch)
    );
    if (matched) {
      setScope(getCategoryScope(matched));
      setCategoryId(matched.id);
    }
  };

  const applyRecentEntry = (tx: Transaction) => {
    triggerHaptic(8);
    setTitle(tx.title);
    setAmount(String(tx.amount));
    setType(tx.type);
    setScope(tx.scope);
    const cat = categories.find((c) => c.id === tx.categoryId);
    if (cat && getCategoryScope(cat) === tx.scope) {
      setCategoryId(cat.id);
    } else {
      const fallback = categories.find((c) => getCategoryScope(c) === tx.scope);
      setCategoryId(fallback?.id || tx.categoryId);
    }
    const pending = getTransactionBalance(tx);
    setIsPartialPayment(pending > 0);
    setTotalAmount(pending > 0 && tx.totalAmount ? String(tx.totalAmount) : '');
    setBalanceDueDate(pending > 0 && tx.balanceDueDate ? tx.balanceDueDate : '');
  };

  const addAmountDelta = (delta: number) => {
    triggerHaptic(6);
    const curr = Number(amount);
    const next = (Number.isFinite(curr) && curr > 0 ? curr : 0) + delta;
    setAmount(String(next));
  };

  const handleDeleteCurrent = async () => {
    if (!editingTx) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteTransaction(householdId, editingTx.id);
      triggerHaptic(14);
      onSuccessToast('Transaction deleted');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete transaction.');
    } finally {
      setDeleting(false);
    }
  };

  const toggleMultiPayer = (enabled: boolean) => {
    triggerHaptic(8);
    setUseMultiPayer(enabled);
    if (enabled) {
      if (paymentDrafts.length === 0) {
        const otherMember = members.find((m) => m.uid !== paidByUid);
        const firstAmt = Number(amount) > 0 ? amount : '';
        setPaymentDrafts([
          {
            id: `pay_${Date.now().toString(36)}_1`,
            amount: firstAmt,
            date: date || toISODate(),
            paidByUid: paidByUid || currentUid,
            label: isPartialPayment ? 'Advance' : 'Split',
            note: '',
          },
          {
            id: `pay_${Date.now().toString(36)}_2`,
            amount: '',
            date: date || toISODate(),
            paidByUid: otherMember?.uid || paidByUid || currentUid,
            label: isPartialPayment ? 'Balance' : 'Split',
            note: '',
          },
        ]);
      }
    } else {
      if (multiPayerSum > 0) {
        setAmount(String(multiPayerSum));
      }
      if (paymentDrafts[0]?.paidByUid) {
        setPaidByUid(paymentDrafts[0].paidByUid);
      }
      if (paymentDrafts[0]?.date) {
        setDate(paymentDrafts[0].date);
      }
    }
  };

  const addPaymentDraftRow = () => {
    if (paymentDrafts.length >= 12) return;
    triggerHaptic(6);
    const last = paymentDrafts[paymentDrafts.length - 1];
    const altMember = members.find((m) => m.uid !== (last?.paidByUid || currentUid));
    setPaymentDrafts((prev) => [
      ...prev,
      {
        id: `pay_${Date.now().toString(36)}_${prev.length + 1}`,
        amount: '',
        date: toISODate(),
        paidByUid: altMember?.uid || currentUid,
        label: 'Installment',
        note: '',
      },
    ]);
  };

  const handleSplit5050 = () => {
    if (members.length < 2) return;
    const formExtras =
      (Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
      (Number(tipAmount) > 0 ? Number(tipAmount) : 0);
    const base =
      isPartialPayment && Number(totalAmount) > 0
        ? Math.round((Number(totalAmount) + formExtras) * 100) / 100
        : multiPayerSum > 0
          ? multiPayerSum
          : Math.round(((Number(amount) || 0) + formExtras) * 100) / 100;
    if (base <= 0) {
      setError('Enter an amount in the first payment row (or Total Bill) before tapping Split 50/50.');
      return;
    }
    setError(null);
    triggerHaptic(8);
    const half1 = Math.round((base / 2) * 100) / 100;
    const half2 = Math.round((base - half1) * 100) / 100;
    const d = date || toISODate();
    setPaymentDrafts([
      {
        id: `pay_${Date.now().toString(36)}_1`,
        amount: String(half1),
        date: d,
        paidByUid: members[0].uid,
        label: 'Split',
        note: '',
      },
      {
        id: `pay_${Date.now().toString(36)}_2`,
        amount: String(half2),
        date: d,
        paidByUid: members[1].uid,
        label: 'Split',
        note: '',
      },
    ]);
  };

  const handleRecordBalancePayment = async () => {
    if (!editingTx) return;
    const extraAmt = Number(balExtraAmt) > 0 ? Math.round(Number(balExtraAmt) * 100) / 100 : 0;
    const tipAmt = Number(balTipAmt) > 0 ? Math.round(Number(balTipAmt) * 100) / 100 : 0;
    const currentPending = Math.round((getTransactionBalance(editingTx) + extraAmt + tipAmt) * 100) / 100;
    const amt = Number(payAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Please enter a balance payment amount greater than 0.');
      return;
    }
    if (currentPending > 0 && amt > currentPending) {
      setError(`Payment cannot exceed the pending balance (${formatMoney(currentPending, currency)}).`);
      return;
    }
    const payer = members.find((m) => m.uid === payByUid);
    const payByName = payer?.displayName || currentName;

    setPayingBalance(true);
    setError(null);
    try {
      const res = await recordBalancePayment(
        householdId,
        currentUid,
        currentName,
        currency,
        editingTx,
        {
          amount: amt,
          date: payDate || toISODate(),
          paidByUid: payByUid,
          paidByName: payByName,
          notes: payNote.trim() || undefined,
          extraAmount: extraAmt > 0 ? extraAmt : undefined,
          extraNote: balExtraNote.trim() || undefined,
          tipAmount: tipAmt > 0 ? tipAmt : undefined,
          tipNote: balTipNote.trim() || undefined,
        }
      );
      triggerHaptic(14);
      onSuccessToast(
        res.isFinal
          ? `Settled full balance (${formatMoney(res.paidAmount, currency)} by ${payByName})`
          : `Recorded ${formatMoney(res.paidAmount, currency)} by ${payByName} · ${formatMoney(res.remainingAfter, currency)} left`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record balance payment.');
    } finally {
      setPayingBalance(false);
    }
  };

  const handleAddQuickExtraOrTip = async () => {
    if (!editingTx) return;
    const addl = Number(quickExtraAmt) > 0 ? Math.round(Number(quickExtraAmt) * 100) / 100 : 0;
    const tip = Number(quickTipAmt) > 0 ? Math.round(Number(quickTipAmt) * 100) / 100 : 0;
    if (addl <= 0 && tip <= 0) {
      setError('Enter an additional charge or tip amount greater than 0.');
      return;
    }
    const payer = members.find((m) => m.uid === quickExtraByUid);
    const payByName = payer?.displayName || currentName;

    setSavingQuickExtra(true);
    setError(null);
    try {
      const res = await addExtraOrTipToTransaction(
        householdId,
        currentUid,
        currentName,
        currency,
        editingTx,
        {
          additionalAmount: addl > 0 ? addl : undefined,
          additionalNote: quickExtraNote.trim() || undefined,
          tipAmount: tip > 0 ? tip : undefined,
          tipNote: quickTipNote.trim() || undefined,
          paidNow: quickExtraPaidNow,
          paidByUid: quickExtraByUid,
          paidByName: payByName,
          date: quickExtraDate || toISODate(),
        }
      );
      triggerHaptic(14);
      onSuccessToast(
        quickExtraPaidNow
          ? `Added & paid ${formatMoney(res.addedTotal, currency)} · Total now ${formatMoney(res.newTotalBill, currency)}`
          : `Added ${formatMoney(res.addedTotal, currency)} to bill · Pending balance now ${formatMoney(res.newPending, currency)}`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add extra charge or tip.');
    } finally {
      setSavingQuickExtra(false);
    }
  };

  const handleScopeChange = (nextScope: TransactionScope) => {
    setScope(nextScope);
    const currentCat = categories.find((c) => c.id === categoryId);
    if (
      !currentCat ||
      getCategoryScope(currentCat) !== nextScope ||
      (!editingTx && !isCategoryActive(currentCat))
    ) {
      const nextScoped = categories.filter(
        (c) =>
          getCategoryScope(c) === nextScope &&
          (isCategoryActive(c) || (editingTx && c.id === editingTx.categoryId))
      );
      setCategoryId(nextScoped[0]?.id || '');
    }
  };

  const handleCategoryChange = (id: string) => {
    setCategoryId(id);
    const cat = categories.find((c) => c.id === id);
    if (cat && !editingTx) {
      setScope(getCategoryScope(cat));
      if (cat.kind === 'fd') setType('fd');
      else if (cat.kind === 'savings') setType('savings');
      else if (cat.kind === 'income') setType('income');
      else setType('expense');
    }
  };

  const handleQuickCreateCategory = async () => {
    if (!newCatName.trim()) return;
    setCreatingCat(true);
    try {
      const catKind =
        type === 'fd'
          ? 'fd'
          : type === 'savings'
            ? 'savings'
            : type === 'income'
              ? 'income'
              : scope === 'shared'
                ? 'event'
                : 'expense';
      const id = await createCategory(householdId, currentUid, {
        name: newCatName.trim(),
        kind: catKind,
        scope,
        color: newCatColor,
        icon: 'tag',
        budgetLimit: 0,
        splitRatio: 50,
        isTaxDeductibleDefault: false,
      });
      setCategoryId(id);
      setNewCatName('');
      setShowNewCat(false);
      onSuccessToast('Custom book added');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create category.');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const usePartial = isPartialPayment && type !== 'income';
    const isMultiMode = useMultiPayer && type !== 'income';

    const parsedAddl =
      type !== 'income' && additionalAmount.trim() !== '' ? Number(additionalAmount) : 0;
    const parsedTip = type !== 'income' && tipAmount.trim() !== '' ? Number(tipAmount) : 0;
    if (!Number.isFinite(parsedAddl) || parsedAddl < 0 || !Number.isFinite(parsedTip) || parsedTip < 0) {
      setError('Additional charge and tip amounts must be 0 or greater.');
      return;
    }
    const cleanAddl = Math.round(parsedAddl * 100) / 100;
    const cleanTip = Math.round(parsedTip * 100) / 100;
    const extrasSum = Math.round((cleanAddl + cleanTip) * 100) / 100;

    let builtPayments: TransactionPayment[] | undefined;
    let effectiveAmount = 0;
    let effectiveDate = date;
    let effectivePaidByUid = paidByUid;
    let effectivePaidByName =
      members.find((m) => m.uid === paidByUid)?.displayName || currentName;
    let multiPendingTotal: number | undefined;

    if (isMultiMode) {
      let parsed: TransactionPayment[] = [];
      for (let i = 0; i < paymentDrafts.length; i++) {
        const d = paymentDrafts[i];
        const a = Number(d.amount);
        if (!Number.isFinite(a) || a <= 0) {
          setError(`Payment #${i + 1} must have an amount greater than 0.`);
          return;
        }
        if (!d.date || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
          setError(`Payment #${i + 1} needs a valid date.`);
          return;
        }
        const m = members.find((mem) => mem.uid === d.paidByUid);
        parsed.push({
          id: d.id || `pay_${i + 1}`,
          amount: Math.round(a * 100) / 100,
          date: d.date,
          paidByUid: d.paidByUid || currentUid,
          paidByName: m?.displayName || currentName,
          ...(d.label.trim() ? { label: d.label.trim().slice(0, 40) } : {}),
          ...(d.note.trim() ? { note: d.note.trim().slice(0, 200) } : {}),
        });
      }
      if (parsed.length === 0) {
        setError('Add at least one payment tranche.');
        return;
      }

      if (!usePartial) {
        const allocatedByLabel =
          parsed
            .filter((p) => EXTRA_TRANCHE_LABELS.has((p.label || '').trim()))
            .reduce((s, p) => s + p.amount, 0);
        const hasLegacyExtraNote =
          !!editingTx &&
          parsed.some(
            (p) =>
              !EXTRA_TRANCHE_LABELS.has((p.label || '').trim()) &&
              /\+[^\s]+\s*(?:extra|tip)\b/i.test(p.note || '')
          );
        const priorExtras = editingTx
          ? (editingTx.additionalAmount || 0) + (editingTx.tipAmount || 0)
          : 0;
        const allocatedExtras =
          Math.round(
            (allocatedByLabel > 0
              ? allocatedByLabel
              : hasLegacyExtraNote
                ? Math.min(extrasSum, priorExtras)
                : 0) * 100
          ) / 100;
        const extrasDelta = Math.round((extrasSum - allocatedExtras) * 100) / 100;

        if (extrasDelta > 0) {
          if (extrasPaidNowInMulti) {
            const extraLabel =
              cleanTip > 0 && cleanAddl > 0
                ? 'Extra + Tip'
                : cleanTip > 0
                  ? 'Tip'
                  : 'Additional Charge';
            const extraNoteBits = [additionalNote.trim(), tipNote.trim()].filter(Boolean).join(' · ');
            const existingIdx = parsed.findIndex((p) =>
              EXTRA_TRANCHE_LABELS.has((p.label || '').trim())
            );
            if (existingIdx >= 0) {
              parsed[existingIdx] = {
                ...parsed[existingIdx],
                amount: Math.round((parsed[existingIdx].amount + extrasDelta) * 100) / 100,
                label: extraLabel,
                ...(extraNoteBits ? { note: extraNoteBits.slice(0, 200) } : {}),
              };
            } else {
              const targetUid = parsed[0]?.paidByUid || effectivePaidByUid || currentUid;
              const targetMember = members.find((m) => m.uid === targetUid);
              parsed.push({
                id: `pay_${Date.now().toString(36)}_ext`,
                amount: extrasDelta,
                date: effectiveDate || toISODate(),
                paidByUid: targetUid,
                paidByName: targetMember?.displayName || currentName,
                label: extraLabel,
                ...(extraNoteBits ? { note: extraNoteBits.slice(0, 200) } : {}),
              });
            }
          } else {
            const currentPaid = Math.round(parsed.reduce((s, p) => s + p.amount, 0) * 100) / 100;
            multiPendingTotal = Math.round((currentPaid + extrasDelta) * 100) / 100;
          }
        } else if (extrasDelta < 0 && allocatedExtras > 0) {
          let toTrim = Math.abs(extrasDelta);
          parsed = parsed
            .map((p) => {
              if (!EXTRA_TRANCHE_LABELS.has((p.label || '').trim()) || toTrim <= 0) return p;
              if (p.amount <= toTrim) {
                toTrim = Math.round((toTrim - p.amount) * 100) / 100;
                return null;
              }
              const nextAmt = Math.round((p.amount - toTrim) * 100) / 100;
              toTrim = 0;
              return { ...p, amount: nextAmt };
            })
            .filter((p): p is TransactionPayment => p !== null);
        }
      }

      effectiveAmount = Math.round(parsed.reduce((s, p) => s + p.amount, 0) * 100) / 100;
      effectivePaidByUid = parsed[0].paidByUid;
      effectivePaidByName = parsed[0].paidByName;
      effectiveDate = parsed.reduce(
        (earliest, p) => (p.date < earliest ? p.date : earliest),
        parsed[0].date
      );
      if (parsed.length > 1) {
        builtPayments = parsed;
      }
    } else {
      const parsedAmount = amount.trim() === '' && usePartial ? 0 : Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
        setError('Please enter a valid non-negative amount.');
        return;
      }
      if (!usePartial && parsedAmount <= 0) {
        setError('Please enter an amount greater than 0.');
        return;
      }
      // In full-payment single-payer mode, Additional + Tip are added onto the base amount paid
      effectiveAmount = usePartial
        ? Math.round(parsedAmount * 100) / 100
        : Math.round((parsedAmount + extrasSum) * 100) / 100;
    }

    const rawBaseTotal = usePartial ? Number(totalAmount) : undefined;
    const parsedTotal =
      usePartial && rawBaseTotal !== undefined && Number.isFinite(rawBaseTotal)
        ? Math.round((rawBaseTotal + extrasSum) * 100) / 100
        : multiPendingTotal;
    const hasPendingBalanceTotal = usePartial || multiPendingTotal !== undefined;
    if (usePartial) {
      if (!Number.isFinite(parsedTotal) || (parsedTotal ?? 0) <= effectiveAmount) {
        setError(
          effectiveAmount === 0
            ? 'Please enter the Total Bill amount greater than 0.'
            : 'Total bill amount (including extras/tip) must be greater than the amount paid so far.'
        );
        return;
      }
      if ((parsedTotal ?? 0) > 1000000000) {
        setError('Total bill amount exceeds the supported limit.');
        return;
      }
    }

    const cat =
      scopedCategories.find((c) => c.id === categoryId) ||
      categories.find((c) => c.id === categoryId);
    if (!cat) {
      setError(
        `Please create or select a ${scope === 'shared' ? 'Shared' : 'Individual'} book/category first.`
      );
      return;
    }

    setSaving(true);
    try {
      if (editingTx) {
        const keepSettledTotal =
          !hasPendingBalanceTotal &&
          builtPayments &&
          builtPayments.length > 1 &&
          editingTx.totalAmount &&
          editingTx.totalAmount >= effectiveAmount;

        await updateTransaction(householdId, editingTx.id, {
          title: title.trim(),
          amount: effectiveAmount,
          ...(hasPendingBalanceTotal
            ? {
                totalAmount: parsedTotal,
                balanceDueDate: usePartial && balanceDueDate ? balanceDueDate : null,
              }
            : keepSettledTotal
              ? { totalAmount: effectiveAmount, balanceDueDate: null }
              : editingTx.totalAmount
                ? { totalAmount: null, balanceDueDate: null }
                : {}),
          additionalAmount: cleanAddl > 0 ? cleanAddl : null,
          additionalNote: cleanAddl > 0 ? additionalNote.trim() || null : null,
          tipAmount: cleanTip > 0 ? cleanTip : null,
          tipNote: cleanTip > 0 ? tipNote.trim() || null : null,
          payments: builtPayments && builtPayments.length > 1 ? builtPayments : null,
          type,
          scope,
          categoryId: cat.id,
          categoryName: cat.name,
          date: effectiveDate,
          paidByUid: effectivePaidByUid,
          paidByName: effectivePaidByName,
          notes: notes.trim(),
          isTaxDeductible: false,
        });
        onSuccessToast('Transaction updated');
      } else {
        await createTransaction(householdId, currentUid, currentName, currency, {
          title: title.trim(),
          amount: effectiveAmount,
          ...(hasPendingBalanceTotal
            ? {
                totalAmount: parsedTotal,
                ...(usePartial && balanceDueDate ? { balanceDueDate } : {}),
              }
            : {}),
          ...(cleanAddl > 0
            ? {
                additionalAmount: cleanAddl,
                ...(additionalNote.trim() ? { additionalNote: additionalNote.trim() } : {}),
              }
            : {}),
          ...(cleanTip > 0
            ? {
                tipAmount: cleanTip,
                ...(tipNote.trim() ? { tipNote: tipNote.trim() } : {}),
              }
            : {}),
          ...(builtPayments && builtPayments.length > 1 ? { payments: builtPayments } : {}),
          type,
          scope,
          categoryId: cat.id,
          categoryName: cat.name,
          date: effectiveDate,
          paidByUid: effectivePaidByUid,
          paidByName: effectivePaidByName,
          notes: notes.trim(),
          isTaxDeductible: false,
        });
        onSuccessToast(
          usePartial && effectiveAmount === 0 && parsedTotal
            ? `Booked ${formatMoney(parsedTotal, currency)} due${balanceDueDate ? ` on ${formatShortDate(balanceDueDate)}` : ''}`
            : usePartial && parsedTotal
              ? `Advance saved · ${formatMoney(parsedTotal - effectiveAmount, currency)} balance tracked`
              : builtPayments && builtPayments.length > 1
                ? `Saved split across ${builtPayments.length} payments to ${cat.name}`
                : `Saved & synced to ${cat.name}`
        );
      }
      triggerHaptic(14);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          ref={backdropRef}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4 overflow-hidden touch-none overscroll-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden overscroll-none touch-pan-y"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 shrink-0 touch-none" />

            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 touch-none select-none">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  {editingTx
                    ? isLocked
                      ? 'Transaction Details'
                      : 'Edit Transaction'
                    : 'Log Transaction'}
                </h2>
                {editingTx && isLocked && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                    <Lock className="w-3 h-3" />
                    Locked
                  </span>
                )}
              </div>
              <button
                onClick={onClose}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingTx && isLocked ? (
              <div className="flex-1 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain px-6 py-5 space-y-5 touch-pan-y">
                {(() => {
                  const cat = categories.find((c) => c.id === editingTx.categoryId);
                  const typeLabel =
                    editingTx.type === 'fd'
                      ? 'Fixed Deposit (FD)'
                      : editingTx.type === 'savings'
                        ? 'Savings / MF'
                        : editingTx.type === 'income'
                          ? 'Income'
                          : 'Expense';
                  const resolvedPayments = getTransactionPayments(editingTx, members);
                  const payerSummary = getTransactionPayerSummary(editingTx, members);
                  const pendingBal = getTransactionBalance(editingTx);
                  const isZeroAdvance = editingTx.amount <= 0 && pendingBal > 0;
                  const totalBill = editingTx.totalAmount || editingTx.amount;
                  const paidPct =
                    totalBill > 0
                      ? Math.min(100, Math.max(0, Math.round((editingTx.amount / totalBill) * 100)))
                      : 0;
                  const parsedBalExtra = Number(balExtraAmt) > 0 ? Math.round(Number(balExtraAmt) * 100) / 100 : 0;
                  const parsedBalTip = Number(balTipAmt) > 0 ? Math.round(Number(balTipAmt) * 100) / 100 : 0;
                  const effectivePendingBal = Math.round((pendingBal + parsedBalExtra + parsedBalTip) * 100) / 100;
                  const parsedPayAmt = Number(payAmt) || 0;
                  const isPartialInstallment = parsedPayAmt > 0 && parsedPayAmt < effectivePendingBal;
                  const showBreakdownCard = pendingBal > 0 || resolvedPayments.length > 1;
                  const existingAddl = editingTx.additionalAmount || 0;
                  const existingTip = editingTx.tipAmount || 0;
                  const hasExtrasOrTip = existingAddl > 0 || existingTip > 0;
                  const baseBillAmount = Math.max(0, Math.round((totalBill - existingAddl - existingTip) * 100) / 100);
                  const isDifferentPayerFromAdvance =
                    !isZeroAdvance &&
                    resolvedPayments.length > 0 &&
                    resolvedPayments.every((p) => p.paidByUid !== payByUid);
                  const recurrenceFreq = getTransactionRecurrence(editingTx, recurring);

                  return (
                    <>
                      {isBookClosed && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <Lock className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                          <span>
                            <strong>{editingTx.categoryName}</strong> is marked Closed (Read-Only). Re-open it from Event Books to edit or record payments.
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div
                            className="w-11 h-11 rounded-2xl flex items-center justify-center text-white shrink-0"
                            style={{ backgroundColor: cat?.color || '#0D9488' }}
                          >
                            <CategoryIcon icon={cat?.icon || 'tag'} className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-base font-bold text-slate-900 dark:text-white break-words">
                              {editingTx.title}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {editingTx.categoryName} · {typeLabel}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p
                            className={`text-xl font-bold font-mono ${
                              isZeroAdvance
                                ? 'text-amber-600 dark:text-amber-400'
                                : editingTx.type === 'income'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : editingTx.type === 'savings' || editingTx.type === 'fd'
                                    ? 'text-teal-600 dark:text-teal-400'
                                    : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {editingTx.type === 'income' ? '+' : ''}
                            {formatMoney(editingTx.amount, currency)}
                          </p>
                          {totalBill > editingTx.amount && (
                            <p className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 mt-0.5">
                              Total: {formatMoney(totalBill, currency)}
                            </p>
                          )}
                          {hasExtrasOrTip && (
                            <p className="text-[11px] font-medium text-violet-600 dark:text-violet-400">
                              incl. {formatMoney(existingAddl + existingTip, currency)} extra/tip
                            </p>
                          )}
                          {isZeroAdvance ? (
                            <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                              ₹0 advance paid
                            </p>
                          ) : pendingBal > 0 ? (
                            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 mt-0.5">
                              {formatMoney(pendingBal, currency)} pending
                            </p>
                          ) : editingTx.type !== 'income' ? (
                            <p className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 mt-0.5">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              Paid in full
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4 text-xs">
                        <div>
                          <p className="text-slate-500 dark:text-slate-400">
                            {isZeroAdvance ? 'Booked On' : 'Date'}
                          </p>
                          <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                            {formatFullDate(editingTx.date)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500 dark:text-slate-400">Paid By</p>
                          <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                            {payerSummary.isUnpaid
                              ? 'Not paid yet'
                              : payerSummary.isMultiPayer
                                ? `${payerSummary.uniquePayers.length} Payers`
                                : payerSummary.label}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500 dark:text-slate-400">Scope</p>
                          <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                            {editingTx.scope === 'shared' ? 'Shared Household' : 'Individual'}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500 dark:text-slate-400">Frequency</p>
                          <p className="mt-1 font-medium text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                            {recurrenceFreq ? (
                              <>
                                <Repeat2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                                <span>Recurring · {frequencyLabel(recurrenceFreq)}</span>
                              </>
                            ) : (
                              <span>One-Time</span>
                            )}
                          </p>
                        </div>
                        {editingTx.balanceDueDate && pendingBal > 0 && (
                          <div>
                            <p className="text-slate-500 dark:text-slate-400">Balance Due Date</p>
                            <p className="mt-1 font-medium text-amber-700 dark:text-amber-300">
                              {formatFullDate(editingTx.balanceDueDate)}
                            </p>
                          </div>
                        )}
                      </div>

                      {hasExtrasOrTip && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-1.5 text-xs">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Bill Breakdown
                          </p>
                          <div className="flex items-center justify-between gap-2 text-slate-700 dark:text-slate-300">
                            <span>Base Bill</span>
                            <span className="font-mono tabular-nums font-medium">
                              {formatMoney(baseBillAmount, currency)}
                            </span>
                          </div>
                          {existingAddl > 0 && (
                            <div className="flex items-start justify-between gap-2 text-sky-700 dark:text-sky-300">
                              <span className="break-words">
                                + Additional{editingTx.additionalNote ? ` (${editingTx.additionalNote})` : ''}
                              </span>
                              <span className="font-mono tabular-nums font-semibold shrink-0">
                                +{formatMoney(existingAddl, currency)}
                              </span>
                            </div>
                          )}
                          {existingTip > 0 && (
                            <div className="flex items-start justify-between gap-2 text-violet-700 dark:text-violet-300">
                              <span className="break-words">
                                + Tip{editingTx.tipNote ? ` (${editingTx.tipNote})` : ''}
                              </span>
                              <span className="font-mono tabular-nums font-semibold shrink-0">
                                +{formatMoney(existingTip, currency)}
                              </span>
                            </div>
                          )}
                          <div className="pt-1.5 mt-1 border-t border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2 font-semibold text-slate-900 dark:text-white">
                            <span>Final Total</span>
                            <span className="font-mono tabular-nums">
                              {formatMoney(totalBill, currency)}
                            </span>
                          </div>
                        </div>
                      )}

                      {showBreakdownCard && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-3 ${
                            pendingBal > 0
                              ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25'
                              : 'border-teal-200/80 dark:border-teal-900/60 bg-teal-50/40 dark:bg-teal-950/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span
                              className={`font-semibold inline-flex items-center gap-1.5 ${
                                pendingBal > 0
                                  ? 'text-amber-900 dark:text-amber-200'
                                  : 'text-teal-900 dark:text-teal-200'
                              }`}
                            >
                              <Users className="w-3.5 h-3.5 shrink-0" />
                              {pendingBal > 0
                                ? isZeroAdvance
                                  ? 'Pay-Later Booking (₹0 Advance)'
                                  : 'Advance & Balance'
                                : `Payment Breakdown (${resolvedPayments.length} payments)`}
                            </span>
                            {pendingBal > 0 ? (
                              editingTx.balanceDueDate ? (
                                <span className="font-mono text-amber-700 dark:text-amber-300">
                                  Due {formatShortDate(editingTx.balanceDueDate)}
                                </span>
                              ) : null
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Fully Paid
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="text-slate-500 dark:text-slate-400">
                                {pendingBal > 0 ? 'Paid So Far' : 'Total Paid'}
                              </p>
                              <p className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white truncate">
                                {formatMoney(editingTx.amount, currency)}
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-slate-500 dark:text-slate-400">
                                {pendingBal > 0 ? 'Pending' : 'Payers'}
                              </p>
                              <p
                                className={`mt-0.5 font-mono font-bold truncate ${
                                  pendingBal > 0
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-teal-700 dark:text-teal-300'
                                }`}
                              >
                                {pendingBal > 0
                                  ? formatMoney(pendingBal, currency)
                                  : `${payerSummary.uniquePayers.length} ${
                                      payerSummary.uniquePayers.length === 1 ? 'person' : 'people'
                                    }`}
                              </p>
                            </div>
                            <div className="min-w-0 text-right">
                              <p className="text-slate-500 dark:text-slate-400">Total Bill</p>
                              <p className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white truncate">
                                {formatMoney(totalBill, currency)}
                              </p>
                            </div>
                          </div>

                          {pendingBal > 0 && (
                            <div className="space-y-1">
                              <div className="h-2 rounded-full bg-amber-200/70 dark:bg-amber-900/50 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all"
                                  style={{ width: `${paidPct}%` }}
                                />
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {paidPct}% paid · balance records onto this same entry for accurate partner splits
                              </p>
                            </div>
                          )}

                          {resolvedPayments.length > 0 ? (
                            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5">
                              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                Payment History
                              </p>
                              <div className="space-y-1.5">
                                {resolvedPayments.map((p, idx) => (
                                  <div
                                    key={p.id || idx}
                                    className="flex items-start justify-between gap-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800 px-2.5 py-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                                          {p.paidByName}
                                        </span>
                                        {p.label && (
                                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                                            {p.label}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 whitespace-pre-wrap break-words">
                                        {formatShortDate(p.date)}
                                        {p.note ? ` · ${p.note}` : ''}
                                      </p>
                                    </div>
                                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                                      {formatMoney(p.amount, currency)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 pt-1">
                              No payment made yet — tap below whenever you or your partner pays the contractor.
                            </p>
                          )}

                          {pendingBal > 0 && !isBookClosed && (
                            !showPayBalance ? (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic(8);
                                  setError(null);
                                  setPayAmt(String(pendingBal));
                                  setPayDate(toISODate());
                                  setPayByUid(currentUid);
                                  setPayNote('');
                                  setShowBalExtras(false);
                                  setBalExtraAmt('');
                                  setBalExtraNote('');
                                  setBalTipAmt('');
                                  setBalTipNote('');
                                  setBalAutoSyncFull(true);
                                  setShowAddExtraPanel(false);
                                  setShowPayBalance(true);
                                }}
                                className="w-full min-h-[42px] rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 transition-colors inline-flex items-center justify-center gap-1.5"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                                {isZeroAdvance ? 'Record Payment' : 'Record Balance Payment'}
                              </button>
                            ) : (
                              <div className="pt-2 border-t border-amber-200/80 dark:border-amber-800/60 space-y-2.5">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <div>
                                    <div className="flex items-center justify-between mb-1">
                                      <label className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                        Payment Amount ({getCurrencySymbol(currency)})
                                      </label>
                                      {(parsedBalExtra > 0 || parsedBalTip > 0) &&
                                        parsedPayAmt !== effectivePendingBal && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setBalAutoSyncFull(true);
                                              setPayAmt(String(effectivePendingBal));
                                            }}
                                            className="text-[10px] font-semibold text-teal-600 dark:text-teal-400 hover:underline"
                                          >
                                            Set {formatMoney(effectivePendingBal, currency)}
                                          </button>
                                        )}
                                    </div>
                                    <input
                                      type="number"
                                      step="any"
                                      min="0.01"
                                      max={effectivePendingBal}
                                      value={payAmt}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setPayAmt(val);
                                        setBalAutoSyncFull(Number(val) === effectivePendingBal);
                                      }}
                                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-white"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                                      Payment Date
                                    </label>
                                    <input
                                      type="date"
                                      value={payDate}
                                      onChange={(e) => setPayDate(e.target.value)}
                                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono text-slate-900 dark:text-white"
                                    />
                                  </div>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                                    Paid By
                                  </label>
                                  <select
                                    value={payByUid}
                                    onChange={(e) => setPayByUid(e.target.value)}
                                    className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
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

                                <div>
                                  <button
                                    type="button"
                                    onClick={() => setShowBalExtras((v) => !v)}
                                    className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                                  >
                                    <Plus className="w-3 h-3" />
                                    {showBalExtras
                                      ? 'Hide extra charge / tip'
                                      : 'Add extra charge or tip'}
                                  </button>
                                  {showBalExtras && (
                                    <div className="mt-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 p-2.5 space-y-2">
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <input
                                          type="number"
                                          step="any"
                                          min="0"
                                          value={balExtraAmt}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setBalExtraAmt(val);
                                            const nextExtra = Number(val) > 0 ? Number(val) : 0;
                                            const nextFull = Math.round((pendingBal + nextExtra + parsedBalTip) * 100) / 100;
                                            if (balAutoSyncFull || parsedPayAmt === effectivePendingBal) {
                                              setBalAutoSyncFull(true);
                                              setPayAmt(String(nextFull));
                                            }
                                          }}
                                          placeholder={`Additional (${getCurrencySymbol(currency)})`}
                                          className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                                        />
                                        <input
                                          type="text"
                                          maxLength={120}
                                          value={balExtraNote}
                                          onChange={(e) => setBalExtraNote(e.target.value)}
                                          placeholder="Reason (e.g. Add-ons, Extra service)"
                                          className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                                        />
                                      </div>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <input
                                          type="number"
                                          step="any"
                                          min="0"
                                          value={balTipAmt}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setBalTipAmt(val);
                                            const nextTip = Number(val) > 0 ? Number(val) : 0;
                                            const nextFull = Math.round((pendingBal + parsedBalExtra + nextTip) * 100) / 100;
                                            if (balAutoSyncFull || parsedPayAmt === effectivePendingBal) {
                                              setBalAutoSyncFull(true);
                                              setPayAmt(String(nextFull));
                                            }
                                          }}
                                          placeholder={`Tip (${getCurrencySymbol(currency)})`}
                                          className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                                        />
                                        <input
                                          type="text"
                                          maxLength={120}
                                          value={balTipNote}
                                          onChange={(e) => setBalTipNote(e.target.value)}
                                          placeholder="Tip note (e.g. Staff or service tip)"
                                          className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                                        />
                                      </div>
                                      {(parsedBalExtra > 0 || parsedBalTip > 0) && (
                                        <p className="text-[11px] font-medium text-teal-700 dark:text-teal-300 flex items-center justify-between gap-2 pt-0.5">
                                          <span>Adjusted Pending Total (incl. extra/tip)</span>
                                          <span className="font-mono font-bold tabular-nums">
                                            {formatMoney(effectivePendingBal, currency)}
                                          </span>
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </div>

                                <div>
                                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                                    Payment Note (Optional)
                                  </label>
                                  <input
                                    type="text"
                                    maxLength={200}
                                    value={payNote}
                                    onChange={(e) => setPayNote(e.target.value)}
                                    placeholder="e.g. UPI transfer on event day"
                                    className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
                                  />
                                </div>
                                {isDifferentPayerFromAdvance && (
                                  <div className="rounded-lg border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 px-2.5 py-2 text-[11px] text-teal-800 dark:text-teal-200">
                                    Different payer from the advance ({editingTx.paidByName}) — both contributions will be tracked on this single entry for exact fair-share splits.
                                  </div>
                                )}
                                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                                  {isPartialInstallment
                                    ? `Partial installment: ${formatMoney(Math.round((effectivePendingBal - parsedPayAmt) * 100) / 100, currency)} will remain pending.`
                                    : `Final payment (${formatMoney(effectivePendingBal, currency)}): marks this bill fully paid and clears the due date.`}
                                </p>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={payingBalance}
                                    onClick={() => setShowPayBalance(false)}
                                    className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={payingBalance}
                                    onClick={handleRecordBalancePayment}
                                    className="flex-1 min-h-[40px] rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-60"
                                  >
                                    {payingBalance
                                      ? 'Recording...'
                                      : isPartialInstallment
                                        ? 'Save Installment'
                                        : 'Settle Full Balance'}
                                  </button>
                                </div>
                              </div>
                            )
                          )}
                        </div>
                      )}

                      {!isBookClosed && editingTx.type !== 'income' && !showPayBalance && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-3 space-y-2.5">
                          {!showAddExtraPanel ? (
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic(8);
                                setError(null);
                                setQuickExtraAmt('');
                                setQuickExtraNote('');
                                setQuickTipAmt('');
                                setQuickTipNote('');
                                setQuickExtraPaidNow(pendingBal <= 0);
                                setQuickExtraByUid(currentUid);
                                setQuickExtraDate(toISODate());
                                setShowAddExtraPanel(true);
                              }}
                              className="w-full min-h-[38px] rounded-lg border border-dashed border-teal-400/80 dark:border-teal-700 text-teal-700 dark:text-teal-300 text-xs font-semibold hover:bg-teal-50/70 dark:hover:bg-teal-950/30 transition-colors inline-flex items-center justify-center gap-1.5"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Extra Charge or Tip
                            </button>
                          ) : (
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                  Add Additional Charge / Tip
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setShowAddExtraPanel(false)}
                                  className="text-[11px] text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                                >
                                  Cancel
                                </button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={quickExtraAmt}
                                  onChange={(e) => setQuickExtraAmt(e.target.value)}
                                  placeholder={`Additional (${getCurrencySymbol(currency)}) e.g. 4000`}
                                  className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                                />
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={quickExtraNote}
                                  onChange={(e) => setQuickExtraNote(e.target.value)}
                                  placeholder="Reason (e.g. Add-ons, Extra service)"
                                  className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={quickTipAmt}
                                  onChange={(e) => setQuickTipAmt(e.target.value)}
                                  placeholder={`Tip (${getCurrencySymbol(currency)}) e.g. 500`}
                                  className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                                />
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={quickTipNote}
                                  onChange={(e) => setQuickTipNote(e.target.value)}
                                  placeholder="Tip note (e.g. Staff or service tip)"
                                  className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                                <button
                                  type="button"
                                  onClick={() => setQuickExtraPaidNow(false)}
                                  className={`min-h-[32px] rounded-md text-[11px] font-medium transition-colors ${
                                    !quickExtraPaidNow
                                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  Add to Pending Balance
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setQuickExtraPaidNow(true)}
                                  className={`min-h-[32px] rounded-md text-[11px] font-medium transition-colors ${
                                    quickExtraPaidNow
                                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  Paid Now
                                </button>
                              </div>
                              {quickExtraPaidNow && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <select
                                    value={quickExtraByUid}
                                    onChange={(e) => setQuickExtraByUid(e.target.value)}
                                    className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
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
                                  <input
                                    type="date"
                                    value={quickExtraDate}
                                    onChange={(e) => setQuickExtraDate(e.target.value)}
                                    className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                                  />
                                </div>
                              )}
                              {(() => {
                                const qAddl = Number(quickExtraAmt) > 0 ? Math.round(Number(quickExtraAmt) * 100) / 100 : 0;
                                const qTip = Number(quickTipAmt) > 0 ? Math.round(Number(quickTipAmt) * 100) / 100 : 0;
                                const qSum = Math.round((qAddl + qTip) * 100) / 100;
                                if (qSum <= 0) return null;
                                const nextBillTotal = Math.round((totalBill + qSum) * 100) / 100;
                                const nextPaid = quickExtraPaidNow
                                  ? Math.round((editingTx.amount + qSum) * 100) / 100
                                  : editingTx.amount;
                                const nextPend = Math.max(0, Math.round((nextBillTotal - nextPaid) * 100) / 100);
                                return (
                                  <div className="rounded-lg border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 px-3 py-2 space-y-1 text-[11px]">
                                    <div className="flex items-center justify-between gap-2 text-teal-900 dark:text-teal-200 font-semibold">
                                      <span>New Total Bill (incl. extra/tip)</span>
                                      <span className="font-mono tabular-nums">
                                        {formatMoney(nextBillTotal, currency)}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-teal-800/80 dark:text-teal-300/80">
                                      <span>{quickExtraPaidNow ? 'New Paid Total' : 'New Pending Balance'}</span>
                                      <span className="font-mono tabular-nums font-medium">
                                        {formatMoney(quickExtraPaidNow ? nextPaid : nextPend, currency)}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })()}
                              <button
                                type="button"
                                disabled={savingQuickExtra}
                                onClick={handleAddQuickExtraOrTip}
                                className="w-full min-h-[38px] rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-60"
                              >
                                {savingQuickExtra
                                  ? 'Saving...'
                                  : quickExtraPaidNow
                                    ? 'Save & Record Paid'
                                    : 'Add to Total Bill'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {(editingTx.notes || editingTx.receiptSummary) && (
                        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                          {editingTx.notes && (
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Notes</p>
                              <p className="mt-1 text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                                {editingTx.notes}
                              </p>
                            </div>
                          )}
                          {editingTx.receiptSummary && (
                            <div>
                              <p className="text-slate-500 dark:text-slate-400">Receipt Summary</p>
                              <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words">
                                {editingTx.receiptSummary}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {!isBookClosed && (
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 pt-1">
                          Locked to prevent accidental edits from swipes or taps.
                        </p>
                      )}

                      {error && (
                        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                          {error}
                        </div>
                      )}

                      {confirmDelete ? (
                        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 p-3.5 space-y-2.5">
                          <p className="text-xs font-medium text-rose-900 dark:text-rose-200">
                            Delete this transaction permanently?
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => setConfirmDelete(false)}
                              className="flex-1 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={handleDeleteCurrent}
                              className="flex-1 min-h-[40px] rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
                            >
                              {deleting ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-2 flex gap-2.5">
                          {!isBookClosed && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(true)}
                              className="min-h-[46px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-sm font-medium hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors inline-flex items-center justify-center gap-1.5"
                              aria-label="Delete transaction"
                            >
                              <Trash2 className="w-4 h-4" />
                              Delete
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                          >
                            Close
                          </button>
                          {!isBookClosed && (
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic(8);
                                setIsLocked(false);
                              }}
                              className="flex-1 min-h-[46px] rounded-xl bg-teal-600 text-sm font-semibold text-white hover:bg-teal-700 active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2"
                            >
                              <Pencil className="w-4 h-4" />
                              Edit
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            ) : (
            <form onSubmit={handleSubmit} className="flex-1 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain px-6 py-5 space-y-4 touch-pan-y">
              {!editingTx && (
                <div className="space-y-2.5">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Quick Fill
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.label}
                          type="button"
                          onClick={() => applyTemplate(tpl)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {recentUniqueEntries.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Recent Frequent
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {recentUniqueEntries.map((entry) => (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => applyRecentEntry(entry)}
                            className="px-2.5 py-1.5 rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50/50 dark:bg-teal-950/30 text-xs font-medium text-teal-800 dark:text-teal-300 hover:border-teal-500 transition-colors whitespace-nowrap max-w-[200px] truncate"
                          >
                            {entry.title} · {formatMoney(entry.amount, currency)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              {/* Type selector */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'expense', label: 'Expense' },
                    { id: 'savings', label: 'Savings' },
                    { id: 'fd', label: 'FD' },
                    { id: 'income', label: 'Income' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setType(opt.id)}
                    className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                      type === opt.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div
                className={`grid grid-cols-1 ${
                  (isPartialPayment || useMultiPayer) && type !== 'income' ? '' : 'sm:grid-cols-2'
                } gap-3.5 min-w-0`}
              >
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    What was this for?
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Groceries, Vendor, Rent, Fixed Deposit (FD)"
                    className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                {!((isPartialPayment || useMultiPayer) && type !== 'income') && (
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {showExtrasFields &&
                      ((Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                        (Number(tipAmount) > 0 ? Number(tipAmount) : 0)) > 0
                        ? `Base Amount (${getCurrencySymbol(currency)})`
                        : `Amount (${getCurrencySymbol(currency)})`}
                    </label>
                    <input
                      type="number"
                      required
                      step="any"
                      min="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="e.g. 3500"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {QUICK_AMOUNT_DELTAS.map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => addAmountDelta(delta)}
                          className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-[11px] font-mono font-medium text-slate-700 dark:text-slate-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                        >
                          +{getCurrencySymbol(currency)}
                          {delta.toLocaleString('en-IN')}
                        </button>
                      ))}
                    </div>
                    {type !== 'income' &&
                      ((Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                        (Number(tipAmount) > 0 ? Number(tipAmount) : 0)) > 0 && (
                        <p className="mt-1.5 text-[11px] font-medium text-teal-700 dark:text-teal-300 font-mono tabular-nums">
                          Total incl. extra/tip:{' '}
                          {formatMoney(
                            Math.round(
                              ((Number(amount) || 0) +
                                (Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                                (Number(tipAmount) > 0 ? Number(tipAmount) : 0)) *
                                100
                            ) / 100,
                            currency
                          )}
                        </p>
                      )}
                  </div>
                )}
              </div>

              {/* Shared / Individual scope toggle placed directly above Category dropdown */}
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
                    Shared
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

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {scope === 'shared' ? 'Shared Book / Category' : 'Individual Category'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowNewCat((v) => !v)}
                    className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    New Custom Book
                  </button>
                </div>
                <select
                  value={categoryId}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                >
                  {scopedCategories.length === 0 ? (
                    <option value="">
                      No active {scope === 'shared' ? 'Shared' : 'Individual'} books — tap + New Custom Book
                    </option>
                  ) : (
                    scopedCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))
                  )}
                </select>

                {showNewCat && (
                  <div className="mt-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 space-y-2.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={50}
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        placeholder="e.g. Family Trip, Home Renovation, Festival"
                        className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={creatingCat || !newCatName.trim()}
                        onClick={handleQuickCreateCategory}
                        className="px-3 min-h-[40px] rounded-lg bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 disabled:opacity-50 shrink-0"
                      >
                        {creatingCat ? '...' : 'Add'}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {CATEGORY_COLOR_OPTIONS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setNewCatColor(c)}
                          style={{ backgroundColor: c }}
                          className={`w-5 h-5 rounded-full transition-transform ${
                            newCatColor === c ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110' : ''
                          }`}
                          aria-label={`Color ${c}`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {!(useMultiPayer && type !== 'income') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {isPartialPayment && Number(amount) === 0 ? 'Booking Date' : 'Date'}
                    </label>
                    <input
                      type="date"
                      required
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {isPartialPayment && Number(amount) === 0 ? 'Logged By' : 'Paid By'}
                    </label>
                    <select
                      value={paidByUid}
                      onChange={(e) => setPaidByUid(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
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
                </div>
              )}

              {type !== 'income' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isPartialPayment}
                      onChange={(e) => setIsPartialPayment(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded accent-teal-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Advance / Pay-Later Balance
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        Enter ₹0 advance (pay full on event date) or partial advance with remaining balance
                      </span>
                    </div>
                  </label>

                  {isPartialPayment && (
                    <div className="space-y-3 pt-1">
                      <div className="min-w-0">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {showExtrasFields &&
                          ((Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                            (Number(tipAmount) > 0 ? Number(tipAmount) : 0)) > 0
                            ? `Base Bill (${getCurrencySymbol(currency)})`
                            : `Total Bill (${getCurrencySymbol(currency)})`}
                        </label>
                        <input
                          type="number"
                          required={isPartialPayment}
                          step="any"
                          min="0.01"
                          value={totalAmount}
                          onChange={(e) => setTotalAmount(e.target.value)}
                          placeholder="e.g. 5000"
                          className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                        {((Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                          (Number(tipAmount) > 0 ? Number(tipAmount) : 0)) > 0 && (
                          <p className="mt-1 text-[11px] font-medium text-teal-700 dark:text-teal-300 font-mono tabular-nums">
                            Adjusted Total Bill (incl. extra/tip):{' '}
                            {formatMoney(
                              Math.round(
                                ((Number(totalAmount) || 0) +
                                  (Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                                  (Number(tipAmount) > 0 ? Number(tipAmount) : 0)) *
                                  100
                              ) / 100,
                              currency
                            )}
                          </p>
                        )}
                      </div>

                      {!useMultiPayer && (
                        <div className="min-w-0">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Advance Paid Now ({getCurrencySymbol(currency)})
                          </label>
                          <input
                            type="number"
                            required
                            step="any"
                            min="0"
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            placeholder="0 (pay full later) or advance amount"
                            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic(6);
                                setAmount('0');
                              }}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                                amount === '0'
                                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200'
                                  : 'border-amber-200 dark:border-amber-800/70 bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 hover:border-amber-500'
                              }`}
                            >
                              {getCurrencySymbol(currency)}0 (Pay Full Later)
                            </button>
                            {QUICK_AMOUNT_DELTAS.map((delta) => (
                              <button
                                key={delta}
                                type="button"
                                onClick={() => addAmountDelta(delta)}
                                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono font-medium text-slate-700 dark:text-slate-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-300 transition-colors whitespace-nowrap"
                              >
                                +{getCurrencySymbol(currency)}
                                {delta.toLocaleString('en-IN')}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(() => {
                        const pNow = useMultiPayer ? multiPayerSum : Number(amount) || 0;
                        const pExtras =
                          (Number(additionalAmount) > 0 ? Number(additionalAmount) : 0) +
                          (Number(tipAmount) > 0 ? Number(tipAmount) : 0);
                        const pTotal = Math.round(((Number(totalAmount) || 0) + pExtras) * 100) / 100;
                        const rem = Math.max(0, Math.round((pTotal - pNow) * 100) / 100);
                        const hasValidSplit = pNow >= 0 && pTotal > pNow;
                        const pct = hasValidSplit && pTotal > 0 ? Math.round((pNow / pTotal) * 100) : 0;
                        return (
                          <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                                Balance Pending (Auto-Calculated)
                              </p>
                              <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80">
                                {hasValidSplit
                                  ? pNow === 0
                                    ? `₹0 advance · full ${formatMoney(pTotal, currency)} scheduled for balance date`
                                    : `${pct}% paid upfront${pExtras > 0 ? ` · includes ${formatMoney(pExtras, currency)} extra/tip` : ''}`
                                  : pNow > 0 && pTotal > 0 && pTotal <= pNow
                                    ? 'Total Bill must be greater than amount paid'
                                    : 'Enter Total Bill and Advance Paid (0 for pay later)'}
                              </p>
                            </div>
                            <span className="text-base font-mono font-bold tabular-nums text-amber-800 dark:text-amber-200 shrink-0">
                              {formatMoney(rem, currency)}
                            </span>
                          </div>
                        );
                      })()}

                      <div className="min-w-0">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {Number(amount) === 0
                            ? 'Balance Payment Date (e.g. Event Date)'
                            : 'Balance Due Date (Optional)'}
                        </label>
                        <input
                          type="date"
                          value={balanceDueDate}
                          onChange={(e) => setBalanceDueDate(e.target.value)}
                          className="w-full min-w-0 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {type !== 'income' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={useMultiPayer}
                      onChange={(e) => toggleMultiPayer(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded accent-teal-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Multiple Payers / Split Payments
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        Record or edit separate payments (e.g. one partner paid advance, other paid balance)
                      </span>
                    </div>
                  </label>

                  {useMultiPayer && (
                    <div className="space-y-2.5 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          Payments ({paymentDrafts.length}/12)
                        </span>
                        <div className="flex items-center gap-1.5">
                          {members.length >= 2 && (
                            <button
                              type="button"
                              onClick={handleSplit5050}
                              className="px-2.5 py-1 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-[11px] font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-100/70 transition-colors"
                            >
                              Split 50/50
                            </button>
                          )}
                          {paymentDrafts.length < 12 && (
                            <button
                              type="button"
                              onClick={addPaymentDraftRow}
                              className="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-[11px] font-medium hover:bg-teal-700 inline-flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" />
                              Add Payment
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        {paymentDrafts.map((draft, idx) => (
                          <div
                            key={draft.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                Payment #{idx + 1}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={draft.label}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPaymentDrafts((prev) =>
                                      prev.map((row, rIdx) =>
                                        rIdx === idx ? { ...row, label: val } : row
                                      )
                                    );
                                  }}
                                  className="min-h-[28px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 text-[11px] text-slate-700 dark:text-slate-200"
                                >
                                  <option value="Advance">Advance</option>
                                  <option value="Installment">Installment</option>
                                  <option value="Balance">Balance</option>
                                  <option value="Final Balance">Final Balance</option>
                                  <option value="Split">Split</option>
                                  <option value="Additional Charge">Additional Charge</option>
                                  <option value="Tip">Tip</option>
                                  <option value="Extra + Tip">Extra + Tip</option>
                                </select>
                                {paymentDrafts.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPaymentDrafts((prev) =>
                                        prev.filter((_, rIdx) => rIdx !== idx)
                                      )
                                    }
                                    className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                    aria-label={`Remove payment ${idx + 1}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <select
                                value={draft.paidByUid}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPaymentDrafts((prev) =>
                                    prev.map((row, rIdx) =>
                                      rIdx === idx ? { ...row, paidByUid: val } : row
                                    )
                                  );
                                }}
                                className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white"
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
                              <input
                                type="number"
                                required
                                step="any"
                                min="0.01"
                                value={draft.amount}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPaymentDrafts((prev) =>
                                    prev.map((row, rIdx) =>
                                      rIdx === idx ? { ...row, amount: val } : row
                                    )
                                  );
                                }}
                                placeholder={`Amount (${getCurrencySymbol(currency)})`}
                                className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                              />
                              <input
                                type="date"
                                required
                                value={draft.date}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPaymentDrafts((prev) =>
                                    prev.map((row, rIdx) =>
                                      rIdx === idx ? { ...row, date: val } : row
                                    )
                                  );
                                }}
                                className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-mono text-slate-900 dark:text-white"
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      {(() => {
                        const addlNum = Number(additionalAmount) > 0 ? Number(additionalAmount) : 0;
                        const tipNum = Number(tipAmount) > 0 ? Number(tipAmount) : 0;
                        const exSum = Math.round((addlNum + tipNum) * 100) / 100;
                        const unalloc = !isPartialPayment
                          ? Math.max(0, Math.round((exSum - multiPayerExtrasAllocated) * 100) / 100)
                          : 0;
                        const combinedWithExtras = Math.round((multiPayerSum + unalloc) * 100) / 100;
                        return (
                          <div className="rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 px-3.5 py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="block text-[11px] font-medium text-teal-900 dark:text-teal-200">
                                {unalloc > 0
                                  ? extrasPaidNowInMulti
                                    ? 'Combined Total (incl. Extra/Tip)'
                                    : 'Combined Paid (+ Pending Extra/Tip)'
                                  : 'Combined Paid Total'}
                              </span>
                              {unalloc > 0 && (
                                <span className="block text-[10px] text-teal-700/90 dark:text-teal-300/90 font-mono tabular-nums">
                                  Payments {formatMoney(multiPayerSum, currency)} + Extra/Tip {formatMoney(unalloc, currency)}
                                </span>
                              )}
                            </div>
                            <span className="text-sm font-mono font-bold tabular-nums text-teal-800 dark:text-teal-200 shrink-0">
                              {formatMoney(
                                unalloc > 0 && extrasPaidNowInMulti ? combinedWithExtras : multiPayerSum,
                                currency
                              )}
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}

              {type !== 'income' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showExtrasFields}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setShowExtrasFields(checked);
                        if (!checked) {
                          setAdditionalAmount('');
                          setAdditionalNote('');
                          setTipAmount('');
                          setTipNote('');
                        }
                      }}
                      className="w-4 h-4 mt-0.5 rounded accent-teal-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Additional Charges &amp; Tip (Optional)
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        Add extra charges or tips separately so the bill breakdown stays clear
                      </span>
                    </div>
                  </label>

                  {showExtrasFields && (
                    <div className="space-y-2.5 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Additional Amount ({getCurrencySymbol(currency)})
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={additionalAmount}
                            onChange={(e) => setAdditionalAmount(e.target.value)}
                            placeholder="e.g. 1000"
                            className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Reason (Optional)
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={additionalNote}
                            onChange={(e) => setAdditionalNote(e.target.value)}
                            placeholder="e.g. Additional items or service charges"
                            className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Tip ({getCurrencySymbol(currency)})
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={tipAmount}
                            onChange={(e) => setTipAmount(e.target.value)}
                            placeholder="e.g. 500"
                            className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Tip Note (Optional)
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={tipNote}
                            onChange={(e) => setTipNote(e.target.value)}
                            placeholder="e.g. Staff or service tip"
                            className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                      </div>

                      {(() => {
                        const addlNum = Number(additionalAmount) > 0 ? Number(additionalAmount) : 0;
                        const tipNum = Number(tipAmount) > 0 ? Number(tipAmount) : 0;
                        const exSum = Math.round((addlNum + tipNum) * 100) / 100;
                        if (exSum <= 0) return null;
                        const multiUnallocated =
                          useMultiPayer && !isPartialPayment
                            ? Math.max(0, Math.round((exSum - multiPayerExtrasAllocated) * 100) / 100)
                            : 0;
                        const baseVal = isPartialPayment
                          ? Number(totalAmount) || 0
                          : useMultiPayer
                            ? multiPayerSum
                            : Number(amount) || 0;
                        const revisedTotal =
                          useMultiPayer && !isPartialPayment
                            ? Math.round((baseVal + multiUnallocated) * 100) / 100
                            : Math.round((baseVal + exSum) * 100) / 100;
                        return (
                          <div className="space-y-2">
                            {useMultiPayer && !isPartialPayment && multiUnallocated > 0 && (
                              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                                <button
                                  type="button"
                                  onClick={() => setExtrasPaidNowInMulti(true)}
                                  className={`min-h-[30px] rounded-md text-[11px] font-medium transition-colors ${
                                    extrasPaidNowInMulti
                                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  Include in Paid Total
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExtrasPaidNowInMulti(false)}
                                  className={`min-h-[30px] rounded-md text-[11px] font-medium transition-colors ${
                                    !extrasPaidNowInMulti
                                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }`}
                                >
                                  Add as Pending Balance
                                </button>
                              </div>
                            )}
                            <div className="rounded-lg border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                              <span className="text-teal-900 dark:text-teal-200">
                                {isPartialPayment
                                  ? 'Revised Grand Total (Base + Extra/Tip)'
                                  : useMultiPayer && !extrasPaidNowInMulti && multiUnallocated > 0
                                    ? 'Adjusted Total Bill (Paid + Pending Extra/Tip)'
                                    : 'Final Total Paid (Base + Extra/Tip)'}
                              </span>
                              <span className="font-mono font-bold tabular-nums text-teal-800 dark:text-teal-200 shrink-0">
                                {formatMoney(revisedTotal, currency)}
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes (Optional · line breaks preserved)
                </label>
                <textarea
                  rows={3}
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Enter details across multiple lines — line breaks stay readable when opened later"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 min-h-[46px] rounded-xl bg-teal-600 text-sm font-semibold text-white hover:bg-teal-700 active:scale-[0.99] transition-all disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingTx ? 'Update Entry' : 'Save & Sync'}
                </button>
              </div>
            </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
