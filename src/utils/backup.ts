import type {
  Category,
  CategoryKind,
  CurrencyCode,
  GenericFinanceBackup,
  Household,
  HouseholdMember,
  RecurringFrequency,
  RecurringObligation,
  Transaction,
  TransactionScope,
  TransactionType,
} from '../types';
import { addFrequency, getCategoryScope, getTransactionRecurrence, toISODate } from './finance';

const VALID_CURRENCIES: CurrencyCode[] = ['INR'];
const VALID_KINDS: CategoryKind[] = ['expense', 'event', 'recurring', 'savings', 'fd', 'income'];
const VALID_TX_TYPES: TransactionType[] = ['expense', 'income', 'savings', 'fd'];
const VALID_REC_TYPES: Array<'expense' | 'savings' | 'fd'> = ['expense', 'savings', 'fd'];
const VALID_SCOPES: TransactionScope[] = ['shared', 'personal'];
const VALID_FREQS: RecurringFrequency[] = ['weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly'];

function safeStr(val: unknown, max: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, max) || fallback;
}

export function normalizeEmail(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim().toLowerCase().slice(0, 160);
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return '';
  return trimmed;
}

export function computeCollaboratorDocId(email?: string, displayName?: string): string {
  const normEmail = normalizeEmail(email);
  const basis = normEmail || (displayName || '').trim().toLowerCase() || 'partner';
  let h1 = 0x811c9dc5;
  for (let i = 0; i < basis.length; i++) {
    h1 = Math.imul(h1 ^ basis.charCodeAt(i), 0x01000193) >>> 0;
  }
  const slugSource = normEmail ? normEmail.split('@')[0] : basis;
  const slug = slugSource.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'partner';
  const prefix = normEmail ? 'collab_em' : 'collab_nm';
  return `${prefix}_${slug}_${h1.toString(36)}`.slice(0, 120);
}

export function resolveTransactionPayer(
  tx: { paidByUid?: string; paidByName?: string; paidByEmail?: string },
  members: HouseholdMember[]
): { uid: string; name: string; role?: 'owner' | 'partner' } {
  const cleanTxName = (tx.paidByName || '').trim().toLowerCase();
  const cleanTxEmail = (tx.paidByEmail || '').trim().toLowerCase();

  if (members && members.length > 0) {
    // 1. Explicit display name match is the primary human truth
    if (cleanTxName) {
      const matchByName = members.find(
        (m) => (m.displayName || '').trim().toLowerCase() === cleanTxName
      );
      if (matchByName) {
        return {
          uid: matchByName.uid,
          name: matchByName.displayName,
          role: matchByName.role,
        };
      }
    }

    // 2. Email match
    if (cleanTxEmail) {
      const matchByEmail = members.find(
        (m) => (m.email || '').trim().toLowerCase() === cleanTxEmail
      );
      if (matchByEmail) {
        return {
          uid: matchByEmail.uid,
          name: matchByEmail.displayName,
          role: matchByEmail.role,
        };
      }
    }

    // 3. Match by UID
    if (tx.paidByUid) {
      const matchByUid = members.find((m) => m.uid === tx.paidByUid);
      if (matchByUid) {
        // If there is no conflicting name pointing to another member, accept UID match
        if (!cleanTxName || cleanTxName === (matchByUid.displayName || '').trim().toLowerCase()) {
          return {
            uid: matchByUid.uid,
            name: matchByUid.displayName,
            role: matchByUid.role,
          };
        }
      }

      // Check if tx.paidByUid matches collaborator doc ID patterns of any member
      for (const m of members) {
        const idNoEmail = computeCollaboratorDocId(undefined, m.displayName);
        const idWithEmail = m.email ? computeCollaboratorDocId(m.email, m.displayName) : '';
        if (tx.paidByUid === idNoEmail || (idWithEmail && tx.paidByUid === idWithEmail)) {
          return {
            uid: m.uid,
            name: m.displayName,
            role: m.role,
          };
        }
      }
    }
  }

  // Fallback
  return {
    uid: tx.paidByUid || (cleanTxName ? computeCollaboratorDocId(undefined, tx.paidByName) : 'unknown'),
    name: tx.paidByName || 'Partner',
  };
}

export interface ResolvedTransactionPayment {
  id: string;
  amount: number;
  date: string;
  paidByUid: string;
  paidByName: string;
  role?: 'owner' | 'partner';
  label?: string;
  note?: string;
}

export function getTransactionPayments(
  tx: Pick<Transaction, 'amount' | 'date' | 'paidByUid' | 'paidByName' | 'payments'>,
  members: HouseholdMember[] = []
): ResolvedTransactionPayment[] {
  if (Array.isArray(tx.payments) && tx.payments.length > 0) {
    const valid = tx.payments.filter(
      (p) => p && Number.isFinite(Number(p.amount)) && Number(p.amount) > 0
    );
    if (valid.length > 0) {
      return valid.map((p, idx) => {
        const resolved = resolveTransactionPayer(
          { paidByUid: p.paidByUid, paidByName: p.paidByName },
          members
        );
        return {
          id: p.id || `pay_${idx + 1}`,
          amount: Math.round(Number(p.amount) * 100) / 100,
          date: p.date || tx.date,
          paidByUid: resolved.uid,
          paidByName: resolved.name,
          role: resolved.role,
          ...(p.label ? { label: p.label } : {}),
          ...(p.note ? { note: p.note } : {}),
        };
      });
    }
  }
  if (!Number.isFinite(Number(tx.amount)) || Number(tx.amount) <= 0) {
    return [];
  }
  const resolved = resolveTransactionPayer(tx, members);
  return [
    {
      id: 'primary',
      amount: tx.amount,
      date: tx.date,
      paidByUid: resolved.uid,
      paidByName: resolved.name,
      role: resolved.role,
    },
  ];
}

export function getTransactionPayerSummary(
  tx: Pick<Transaction, 'amount' | 'date' | 'paidByUid' | 'paidByName' | 'payments'>,
  members: HouseholdMember[] = []
): {
  isUnpaid: boolean;
  isMultiPayment: boolean;
  isMultiPayer: boolean;
  paymentCount: number;
  uniquePayers: Array<{ uid: string; name: string; amount: number }>;
  label: string;
} {
  const payments = getTransactionPayments(tx, members);
  if (payments.length === 0) {
    return {
      isUnpaid: true,
      isMultiPayment: false,
      isMultiPayer: false,
      paymentCount: 0,
      uniquePayers: [],
      label: 'Unpaid (₹0 advance)',
    };
  }
  const byPayer = new Map<string, { uid: string; name: string; amount: number }>();
  for (const p of payments) {
    const prev = byPayer.get(p.paidByUid);
    if (prev) {
      prev.amount = Math.round((prev.amount + p.amount) * 100) / 100;
    } else {
      byPayer.set(p.paidByUid, { uid: p.paidByUid, name: p.paidByName, amount: p.amount });
    }
  }
  const uniquePayers = Array.from(byPayer.values());
  const isMultiPayment = payments.length > 1;
  const isMultiPayer = uniquePayers.length > 1;

  let label = uniquePayers[0]?.name || tx.paidByName || 'Partner';
  if (isMultiPayer) {
    label = uniquePayers.map((u) => u.name).join(' + ');
  } else if (isMultiPayment) {
    label = `${label} (${payments.length} payments)`;
  }

  return {
    isUnpaid: false,
    isMultiPayment,
    isMultiPayer,
    paymentCount: payments.length,
    uniquePayers,
    label,
  };
}

function safeDate(val: unknown, fallback: string): string {
  if (typeof val === 'string') {
    const trimmed = val.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return toISODate(parsed);
  }
  return fallback;
}

function normalizeFrequency(val: unknown): RecurringFrequency {
  if (typeof val !== 'string') return 'monthly';
  const normalized = val.trim().toLowerCase().replace(/-/g, '_');
  if (VALID_FREQS.includes(normalized as RecurringFrequency)) {
    return normalized as RecurringFrequency;
  }
  return 'monthly';
}

function inferFinTrackCategoryMeta(name: string): {
  kind: CategoryKind;
  recType: 'expense' | 'savings' | 'fd';
  color: string;
  icon: string;
  isTaxDeductibleDefault: boolean;
} {
  const lower = name.toLowerCase();
  if (/mutual\s*fund|sip|equity|index\s*fund|flexi\s*cap|mid\s*cap|small\s*cap|nps|ppf|investment/.test(lower)) {
    return {
      kind: 'savings',
      recType: 'savings',
      color: '#059669',
      icon: 'piggy-bank',
      isTaxDeductibleDefault: false,
    };
  }
  if (/\bfd\b|fixed\s*deposit/.test(lower)) {
    return {
      kind: 'fd',
      recType: 'fd',
      color: '#0D9488',
      icon: 'piggy-bank',
      isTaxDeductibleDefault: false,
    };
  }
  if (/health\s*insurance|medical/.test(lower)) {
    return {
      kind: 'recurring',
      recType: 'expense',
      color: '#DC2626',
      icon: 'heart-pulse',
      isTaxDeductibleDefault: false,
    };
  }
  if (/term\s*insurance/.test(lower)) {
    return {
      kind: 'recurring',
      recType: 'expense',
      color: '#2563EB',
      icon: 'shield',
      isTaxDeductibleDefault: false,
    };
  }
  if (/lic|insurance/.test(lower)) {
    return {
      kind: 'recurring',
      recType: 'expense',
      color: '#D97706',
      icon: 'shield',
      isTaxDeductibleDefault: false,
    };
  }
  if (/car\s*loan|auto\s*loan|vehicle/.test(lower)) {
    return {
      kind: 'recurring',
      recType: 'expense',
      color: '#475569',
      icon: 'car',
      isTaxDeductibleDefault: false,
    };
  }
  if (/loan|emi/.test(lower)) {
    return {
      kind: 'recurring',
      recType: 'expense',
      color: '#DB2777',
      icon: 'landmark',
      isTaxDeductibleDefault: false,
    };
  }
  return {
    kind: 'expense',
    recType: 'expense',
    color: '#0D9488',
    icon: 'tag',
    isTaxDeductibleDefault: false,
  };
}

function resolveFinTrackDueDate(
  nextOccurrence: unknown,
  dayOfMonth: unknown,
  freq: RecurringFrequency,
  today: string
): string {
  if (typeof nextOccurrence === 'string' && /^\d{4}-\d{2}-\d{2}/.test(nextOccurrence.trim())) {
    let cursor = nextOccurrence.trim().slice(0, 10);
    let guard = 0;
    while (cursor < today && guard < 120) {
      cursor = addFrequency(cursor, freq);
      guard++;
    }
    return cursor;
  }

  const dom = Number(dayOfMonth);
  if (Number.isInteger(dom) && dom >= 1 && dom <= 31) {
    const [y, m] = today.split('-').map(Number);
    const daysInCurrent = new Date(y, m, 0).getDate();
    let candidate = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dom, daysInCurrent)).padStart(2, '0')}`;
    if (candidate < today) {
      const nextMonthDate = new Date(y, m, 1);
      const ny = nextMonthDate.getFullYear();
      const nm = nextMonthDate.getMonth() + 1;
      const daysInNext = new Date(ny, nm, 0).getDate();
      candidate = `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(dom, daysInNext)).padStart(2, '0')}`;
    }
    return candidate;
  }

  return today;
}

function parseFinTrackBackup(obj: Record<string, unknown>, today: string): GenericFinanceBackup {
  const rawDeductions = Array.isArray(obj.deductions) ? obj.deductions : [];
  const rawTransactions = Array.isArray(obj.transactions) ? obj.transactions : [];
  const rawCategories = Array.isArray(obj.categories) ? obj.categories : [];
  const snapshotDate = safeDate(obj.timestamp, today);
  const refDate = snapshotDate <= today ? today : snapshotDate;

  const catMap = new Map<string, GenericFinanceBackup['categories'][number]>();
  const ensurePersonalCat = (
    name: string,
    overrideKind?: CategoryKind,
    overrideColor?: string,
    overrideIcon?: string
  ) => {
    const cleanName = safeStr(name, 50, 'General');
    const key = cleanName.toLowerCase();
    const existing = catMap.get(key);
    if (existing) return existing;
    const meta = inferFinTrackCategoryMeta(cleanName);
    const created: GenericFinanceBackup['categories'][number] = {
      id: `cat_ft_${key.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'general'}`,
      name: cleanName,
      kind: overrideKind || meta.kind,
      scope: 'personal',
      color: overrideColor || meta.color,
      icon: overrideIcon || meta.icon,
      budgetLimit: 0,
      splitRatio: 50,
      isTaxDeductibleDefault: false,
    };
    catMap.set(key, created);
    return created;
  };

  for (const rc of rawCategories) {
    if (typeof rc === 'string') {
      ensurePersonalCat(rc);
    } else if (rc && typeof rc === 'object') {
      const cObj = rc as Record<string, unknown>;
      ensurePersonalCat(safeStr(cObj.name ?? cObj.title, 50, 'General'));
    }
  }

  const recurring: GenericFinanceBackup['recurring'] = [];
  const deductionTxs: GenericFinanceBackup['transactions'] = [];

  rawDeductions
    .filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null)
    .forEach((d, idx) => {
      const title = safeStr(d.name ?? d.title, 100, `Recurring ${idx + 1}`);
      const catName = safeStr(d.category ?? d.categoryName, 50, 'Recurring');
      const cat = ensurePersonalCat(catName);
      const meta = inferFinTrackCategoryMeta(`${catName} ${title}`);
      const freq = normalizeFrequency(d.frequency);
      const nextDueDate = resolveFinTrackDueDate(d.next_occurrence, d.day_of_month, freq, refDate);
      const amt = Number(d.amount);
      const safeAmt = Number.isFinite(amt) && amt > 0 ? Math.min(1e9, amt) : 1;

      const noteParts: string[] = ['Imported from FinTrack (Private)'];
      if (typeof d.day_of_month === 'number') {
        noteParts.push(`day ${d.day_of_month} of month`);
      } else if (typeof d.next_occurrence === 'string' && d.next_occurrence.trim()) {
        noteParts.push(`schedule date: ${d.next_occurrence.trim().slice(0, 10)}`);
      }

      recurring.push({
        title,
        amount: safeAmt,
        frequency: freq,
        type: meta.recType,
        scope: 'personal',
        categoryId: cat.id,
        categoryName: cat.name,
        nextDueDate,
        ownerName: '',
        isTaxDeductible: false,
        isActive: true,
        notes: noteParts.join(' · ').slice(0, 300),
      });

      // Materialize realized entry for this cycle/year so Overview, Ledger & Books reflect FinTrack amounts
      const [refY, refM, refD] = refDate.split('-').map(Number);
      let realizedDate: string | null = null;

      if (typeof d.next_occurrence === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d.next_occurrence.trim())) {
        const occDate = d.next_occurrence.trim().slice(0, 10);
        if (occDate <= refDate) {
          realizedDate = occDate;
        }
      } else if (freq === 'monthly') {
        const dom = Number(d.day_of_month);
        if (Number.isInteger(dom) && dom >= 1 && dom <= 31 && dom <= refD) {
          const daysInMonth = new Date(refY, refM, 0).getDate();
          realizedDate = `${refY}-${String(refM).padStart(2, '0')}-${String(Math.min(dom, daysInMonth)).padStart(2, '0')}`;
        }
      }

      if (realizedDate) {
        deductionTxs.push({
          title,
          amount: safeAmt,
          type: meta.recType,
          scope: 'personal',
          categoryId: cat.id,
          categoryName: cat.name,
          date: realizedDate,
          paidByName: '',
          notes: 'Imported from FinTrack (Private)',
          isTaxDeductible: false,
        });
      }
    });

  const explicitTxs: GenericFinanceBackup['transactions'] = rawTransactions
    .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
    .map((t) => {
      const title = safeStr(t.title ?? t.name ?? t.description ?? t.merchant, 100, 'FinTrack Entry');
      const catName = safeStr(t.categoryName ?? t.category, 50, 'General');
      const cat = ensurePersonalCat(catName);
      const meta = inferFinTrackCategoryMeta(`${catName} ${title}`);
      const amt = Number(t.amount);
      const safeAmt = Number.isFinite(amt) && amt > 0 ? Math.min(1e9, amt) : 1;
      const rawType = typeof t.type === 'string' ? t.type.toLowerCase() : '';
      const txType: TransactionType = VALID_TX_TYPES.includes(rawType as TransactionType)
        ? (rawType as TransactionType)
        : meta.recType;

      return {
        title,
        amount: safeAmt,
        type: txType,
        scope: 'personal',
        categoryId: cat.id,
        categoryName: cat.name,
        date: safeDate(t.date ?? t.created_at ?? t.updated_at, refDate),
        paidByName: '',
        notes: safeStr(t.notes ?? t.note, 400, 'Imported from FinTrack (Private)'),
        isTaxDeductible: false,
      };
    });

  const transactions: GenericFinanceBackup['transactions'] = [...explicitTxs, ...deductionTxs];

  const salaryNum = Number(obj.salary);
  if (Number.isFinite(salaryNum) && salaryNum > 0) {
    const salaryCat = ensurePersonalCat('Salary', 'income', '#10B981', 'wallet');
    transactions.unshift({
      title: 'Monthly Salary',
      amount: Math.min(1e9, salaryNum),
      type: 'income',
      scope: 'personal',
      categoryId: salaryCat.id,
      categoryName: salaryCat.name,
      date: `${snapshotDate.slice(0, 7)}-01`,
      paidByName: '',
      notes: 'Imported monthly salary from FinTrack (Private)',
      isTaxDeductible: false,
    });
  }

  if (catMap.size === 0 && transactions.length === 0 && recurring.length === 0) {
    throw new Error('FinTrack backup file contains no deductions, salary, or transactions to import.');
  }

  return {
    schemaVersion: safeStr(obj.version, 20, '2.0'),
    format: 'generic-personal-finance-backup',
    exportedAt: safeStr(obj.timestamp, 40, new Date().toISOString()),
    sourceApp: 'FinTrack',
    household: {
      name: 'Personal FinTrack Import',
      currency: 'INR',
      bankBalance: 0,
    },
    categories: Array.from(catMap.values()),
    transactions,
    recurring,
  };
}

export function buildGenericBackupPayload(
  household: Household,
  categories: Category[],
  transactions: Transaction[],
  recurring: RecurringObligation[],
  members: HouseholdMember[] = []
): GenericFinanceBackup {
  const memberList: NonNullable<GenericFinanceBackup['members']> = [];
  const seenNames = new Set<string>();
  const seenEmails = new Set<string>();
  const seenUids = new Set<string>();
  const uidToEmail = new Map<string, string>();
  const nameToEmail = new Map<string, string>();

  for (const m of members) {
    const cleanName = safeStr(m.displayName, 60);
    const cleanEmail = normalizeEmail(m.email);
    if (!cleanName && !cleanEmail) continue;
    const effectiveName = cleanName || cleanEmail.split('@')[0] || 'Partner';
    const lowerName = effectiveName.toLowerCase();
    if (seenUids.has(m.uid) || (cleanEmail && seenEmails.has(cleanEmail)) || seenNames.has(lowerName)) {
      continue;
    }
    seenUids.add(m.uid);
    if (cleanEmail) {
      seenEmails.add(cleanEmail);
      uidToEmail.set(m.uid, cleanEmail);
      nameToEmail.set(lowerName, cleanEmail);
    }
    seenNames.add(lowerName);
    memberList.push({
      uid: m.uid,
      displayName: effectiveName,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      role: m.role === 'owner' ? 'owner' : 'partner',
      ...(m.photoURL ? { photoURL: safeStr(m.photoURL, 500) } : {}),
      ...(m.isRestoredPending ? { isRestoredPending: true } : {}),
    });
  }

  for (const tx of transactions) {
    if (tx.scope !== 'shared') continue;
    const payerCandidates: Array<{ uid?: string; name: string }> = [
      { uid: tx.paidByUid, name: tx.paidByName },
      ...(tx.payments || []).map((p) => ({ uid: p.paidByUid, name: p.paidByName })),
    ];
    for (const pc of payerCandidates) {
      const cleanName = safeStr(pc.name, 60);
      if (!cleanName || cleanName.toLowerCase() === 'partner') continue;
      const lower = cleanName.toLowerCase();
      if (seenNames.has(lower) || (pc.uid && seenUids.has(pc.uid))) continue;
      seenNames.add(lower);
      if (pc.uid) seenUids.add(pc.uid);
      memberList.push({
        ...(pc.uid ? { uid: pc.uid } : {}),
        displayName: cleanName,
        role: 'partner',
      });
    }
  }

  for (const rec of recurring) {
    if (rec.scope !== 'shared') continue;
    const cleanName = safeStr(rec.ownerName, 60);
    if (!cleanName || cleanName.toLowerCase() === 'partner') continue;
    const lower = cleanName.toLowerCase();
    if (seenNames.has(lower) || (rec.ownerUid && seenUids.has(rec.ownerUid))) continue;
    seenNames.add(lower);
    if (rec.ownerUid) seenUids.add(rec.ownerUid);
    memberList.push({
      ...(rec.ownerUid ? { uid: rec.ownerUid } : {}),
      displayName: cleanName,
      role: 'partner',
    });
  }

  return {
    schemaVersion: '1.1',
    format: 'generic-personal-finance-backup',
    exportedAt: new Date().toISOString(),
    sourceApp: 'MoneyLedger',
    household: {
      name: household.name,
      currency: 'INR',
      bankBalance: household.bankBalance || 0,
      ...(household.inviteCode ? { inviteCode: household.inviteCode } : {}),
      ...(household.ownerId ? { ownerId: household.ownerId } : {}),
    },
    ...(memberList.length > 0 ? { members: memberList } : {}),
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      scope: getCategoryScope(c),
      color: c.color,
      icon: c.icon,
      budgetLimit: c.budgetLimit,
      splitRatio: c.splitRatio,
      isTaxDeductibleDefault: Boolean(c.isTaxDeductibleDefault),
      isActive: c.isActive !== false,
      ...(c.createdByUid ? { createdByUid: c.createdByUid } : {}),
    })),
    transactions: transactions.map((t) => {
      const paidByEmail =
        uidToEmail.get(t.paidByUid) || nameToEmail.get(t.paidByName.trim().toLowerCase());
      const serializedPayments =
        Array.isArray(t.payments) && t.payments.length > 0
          ? t.payments.slice(0, 12).map((p) => {
              const pEmail =
                uidToEmail.get(p.paidByUid) || nameToEmail.get(p.paidByName.trim().toLowerCase());
              return {
                id: p.id,
                amount: p.amount,
                date: p.date,
                ...(p.paidByUid ? { paidByUid: p.paidByUid } : {}),
                paidByName: p.paidByName,
                ...(pEmail ? { paidByEmail: pEmail } : {}),
                ...(p.label ? { label: p.label } : {}),
                ...(p.note ? { note: p.note } : {}),
              };
            })
          : undefined;
      const recFreq = getTransactionRecurrence(t, recurring);
      return {
        id: t.id,
        title: t.title,
        amount: t.amount,
        ...(t.totalAmount && (t.totalAmount >= t.amount || (serializedPayments && serializedPayments.length > 1))
          ? { totalAmount: t.totalAmount }
          : {}),
        ...(t.totalAmount && t.totalAmount > t.amount && t.balanceDueDate
          ? { balanceDueDate: t.balanceDueDate }
          : {}),
        ...(t.additionalAmount && t.additionalAmount > 0
          ? { additionalAmount: t.additionalAmount }
          : {}),
        ...(t.additionalNote ? { additionalNote: t.additionalNote } : {}),
        ...(t.tipAmount && t.tipAmount > 0 ? { tipAmount: t.tipAmount } : {}),
        ...(t.tipNote ? { tipNote: t.tipNote } : {}),
        type: t.type,
        scope: t.scope,
        categoryId: t.categoryId,
        categoryName: t.categoryName,
        date: t.date,
        ...(t.paidByUid ? { paidByUid: t.paidByUid } : {}),
        paidByName: t.paidByName,
        ...(paidByEmail ? { paidByEmail } : {}),
        notes: t.notes,
        isTaxDeductible: Boolean(t.isTaxDeductible),
        ...(t.recurringId ? { recurringId: t.recurringId } : {}),
        ...(recFreq ? { recurringFrequency: recFreq } : {}),
        ...(t.receiptSummary ? { receiptSummary: t.receiptSummary } : {}),
        ...(t.createdByUid ? { createdByUid: t.createdByUid } : {}),
        ...(serializedPayments ? { payments: serializedPayments } : {}),
      };
    }),
    recurring: recurring.map((r) => {
      const ownerEmail =
        uidToEmail.get(r.ownerUid) || nameToEmail.get(r.ownerName.trim().toLowerCase());
      return {
        id: r.id,
        title: r.title,
        amount: r.amount,
        frequency: r.frequency,
        type: r.type,
        scope: r.scope,
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        nextDueDate: r.nextDueDate,
        ...(r.ownerUid ? { ownerUid: r.ownerUid } : {}),
        ownerName: r.ownerName,
        ...(ownerEmail ? { ownerEmail } : {}),
        isTaxDeductible: Boolean(r.isTaxDeductible),
        isActive: r.isActive,
        notes: r.notes,
        ...(r.createdByUid ? { createdByUid: r.createdByUid } : {}),
      };
    }),
  };
}

export function downloadBackupJSON(payload: GenericFinanceBackup, filename: string): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function parseGenericFinanceBackup(rawText: string): GenericFinanceBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }

  const today = toISODate();

  // Support both structured backup objects and plain arrays of transactions from external apps
  const obj: Record<string, unknown> = Array.isArray(parsed)
    ? { transactions: parsed }
    : typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};

  if (!Array.isArray(parsed) && (typeof parsed !== 'object' || parsed === null)) {
    throw new Error('Unsupported JSON structure. Expected a backup object or transaction array.');
  }

  // Native FinTrack backup detection (contains deductions array or salary + transactions without generic backup format)
  if (
    obj.format !== 'generic-personal-finance-backup' &&
    (Array.isArray(obj.deductions) || (obj.salary !== undefined && Array.isArray(obj.transactions)))
  ) {
    return parseFinTrackBackup(obj, today);
  }

  const rawHousehold =
    typeof obj.household === 'object' && obj.household !== null
      ? (obj.household as Record<string, unknown>)
      : {};

  const currency = VALID_CURRENCIES.includes(rawHousehold.currency as CurrencyCode)
    ? (rawHousehold.currency as CurrencyCode)
    : 'INR';

  const rawMembers = Array.isArray(obj.members)
    ? obj.members
    : Array.isArray(obj.collaborators)
      ? obj.collaborators
      : [];
  const rawCategories = Array.isArray(obj.categories) ? obj.categories : [];
  const rawTransactions = Array.isArray(obj.transactions) ? obj.transactions : [];
  const rawRecurring = Array.isArray(obj.recurring) ? obj.recurring : [];

  if (
    rawCategories.length === 0 &&
    rawTransactions.length === 0 &&
    rawRecurring.length === 0
  ) {
    throw new Error('Backup file contains no categories, transactions, or recurring rules.');
  }

  const membersList: NonNullable<GenericFinanceBackup['members']> = [];
  const seenMemberKeys = new Set<string>();
  const addMemberCandidate = (
    nameRaw: unknown,
    uidRaw?: unknown,
    roleRaw?: unknown,
    photoRaw?: unknown,
    emailRaw?: unknown
  ) => {
    const cleanEmail = normalizeEmail(emailRaw);
    const cleanName = safeStr(nameRaw, 60) || (cleanEmail ? cleanEmail.split('@')[0] : '');
    if (!cleanName) return;
    const lowerName = cleanName.toLowerCase();
    const key = cleanEmail ? `em:${cleanEmail}` : `nm:${lowerName}`;
    if (seenMemberKeys.has(key)) return;
    // Also merge email onto existing name-only candidate if found
    if (cleanEmail) {
      const existingByName = membersList.find(
        (m) => m.displayName.trim().toLowerCase() === lowerName && !m.email
      );
      if (existingByName) {
        existingByName.email = cleanEmail;
        if (!existingByName.uid) {
          existingByName.uid = computeCollaboratorDocId(cleanEmail, existingByName.displayName);
        }
        seenMemberKeys.add(key);
        return;
      }
    } else if (seenMemberKeys.has(`nm:${lowerName}`)) {
      return;
    }
    seenMemberKeys.add(key);
    seenMemberKeys.add(`nm:${lowerName}`);
    const validUid =
      typeof uidRaw === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(uidRaw)
        ? uidRaw
        : cleanEmail
          ? computeCollaboratorDocId(cleanEmail, cleanName)
          : undefined;
    const role: 'owner' | 'partner' = roleRaw === 'owner' ? 'owner' : 'partner';
    const photo = typeof photoRaw === 'string' && photoRaw.trim() ? safeStr(photoRaw, 500) : undefined;
    membersList.push({
      ...(validUid ? { uid: validUid } : {}),
      displayName: cleanName,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      role,
      ...(photo ? { photoURL: photo } : {}),
    });
  };

  for (const rm of rawMembers) {
    if (rm && typeof rm === 'object') {
      const mObj = rm as Record<string, unknown>;
      addMemberCandidate(
        mObj.displayName ?? mObj.name,
        mObj.uid ?? mObj.originalUid ?? mObj.collaboratorId,
        mObj.role,
        mObj.photoURL,
        mObj.email
      );
    }
  }

  const categories: GenericFinanceBackup['categories'] = rawCategories
    .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
    .map((c) => ({
      id: typeof c.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(c.id) ? c.id : undefined,
      name: safeStr(c.name, 50, 'General'),
      kind: VALID_KINDS.includes(c.kind as CategoryKind) ? (c.kind as CategoryKind) : 'expense',
      ...(VALID_SCOPES.includes(c.scope as TransactionScope)
        ? { scope: c.scope as TransactionScope }
        : {}),
      color:
        typeof c.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.color)
          ? c.color
          : '#0D9488',
      icon: safeStr(c.icon, 32, 'tag'),
      budgetLimit: Math.min(1e9, Math.max(0, Number(c.budgetLimit) || 0)),
      splitRatio: Math.min(100, Math.max(0, Number(c.splitRatio) || 50)),
      isTaxDeductibleDefault: Boolean(c.isTaxDeductibleDefault),
      ...(c.isActive === false ? { isActive: false } : {}),
      ...(typeof c.createdByUid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(c.createdByUid)
        ? { createdByUid: c.createdByUid }
        : {}),
    }));

  const transactions: GenericFinanceBackup['transactions'] = rawTransactions
    .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
    .map((t) => {
      const amt = Number(t.amount);
      const tot = Number(t.totalAmount);
      const isZeroAdvance = Number.isFinite(amt) && amt === 0 && Number.isFinite(tot) && tot > 0;
      const safeAmt = isZeroAdvance ? 0 : Number.isFinite(amt) && amt > 0 ? Math.min(1e9, amt) : 1;
      const hasTotal = Number.isFinite(tot) && tot > safeAmt;
      const rawDue =
        typeof t.balanceDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.balanceDueDate.trim())
          ? t.balanceDueDate.trim()
          : undefined;
      const txScope = VALID_SCOPES.includes(t.scope as TransactionScope)
        ? (t.scope as TransactionScope)
        : 'shared';
      const paidByEmail = normalizeEmail(t.paidByEmail);
      const paidByName =
        safeStr(t.paidByName ?? t.paidBy, 60) ||
        (paidByEmail ? paidByEmail.split('@')[0] : 'Partner');
      const paidByUid =
        typeof t.paidByUid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(t.paidByUid)
          ? t.paidByUid
          : computeCollaboratorDocId(paidByEmail, paidByName);
      if (txScope === 'shared' && (paidByName.toLowerCase() !== 'partner' || paidByEmail)) {
        addMemberCandidate(paidByName, paidByUid, 'partner', undefined, paidByEmail);
      }
      const parsedPayments = Array.isArray(t.payments)
        ? t.payments
            .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
            .slice(0, 12)
            .map((p, idx) => {
              const pAmt = Number(p.amount);
              if (!Number.isFinite(pAmt) || pAmt <= 0) return null;
              const pEmail = normalizeEmail(p.paidByEmail);
              const pName =
                safeStr(p.paidByName ?? p.paidBy, 60) ||
                (pEmail ? pEmail.split('@')[0] : paidByName);
              const pUid =
                typeof p.paidByUid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(p.paidByUid)
                  ? p.paidByUid
                  : computeCollaboratorDocId(pEmail, pName);
              if (txScope === 'shared' && (pName.toLowerCase() !== 'partner' || pEmail)) {
                addMemberCandidate(pName, pUid, 'partner', undefined, pEmail);
              }
              const pLabel = safeStr(p.label, 40);
              const pNote = safeStr(p.note, 200);
              return {
                id:
                  typeof p.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(p.id)
                    ? p.id
                    : `pay_${idx + 1}`,
                amount: Math.min(1e9, Math.round(pAmt * 100) / 100),
                date: safeDate(p.date, safeDate(t.date, today)),
                paidByUid: pUid,
                paidByName: pName,
                ...(pEmail ? { paidByEmail: pEmail } : {}),
                ...(pLabel ? { label: pLabel } : {}),
                ...(pNote ? { note: pNote } : {}),
              };
            })
            .filter((p): p is NonNullable<typeof p> => p !== null)
        : [];
      const hasMultiPayments = parsedPayments.length > 1;
      const computedAmt = hasMultiPayments
        ? Math.round(parsedPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100
        : safeAmt;

      return {
        id: typeof t.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(t.id) ? t.id : undefined,
        title: safeStr(t.title ?? t.description ?? t.merchant, 100, 'Imported Entry'),
        amount: computedAmt,
        ...(hasTotal || (Number.isFinite(tot) && tot >= computedAmt && hasMultiPayments)
          ? { totalAmount: Math.min(1e9, tot) }
          : {}),
        ...(hasTotal && rawDue ? { balanceDueDate: rawDue } : {}),
        ...(Number.isFinite(Number(t.additionalAmount)) && Number(t.additionalAmount) > 0
          ? { additionalAmount: Math.min(1e9, Math.round(Number(t.additionalAmount) * 100) / 100) }
          : {}),
        ...(typeof t.additionalNote === 'string' && t.additionalNote.trim()
          ? { additionalNote: safeStr(t.additionalNote, 120) }
          : {}),
        ...(Number.isFinite(Number(t.tipAmount)) && Number(t.tipAmount) > 0
          ? { tipAmount: Math.min(1e9, Math.round(Number(t.tipAmount) * 100) / 100) }
          : {}),
        ...(typeof t.tipNote === 'string' && t.tipNote.trim()
          ? { tipNote: safeStr(t.tipNote, 120) }
          : {}),
        type: VALID_TX_TYPES.includes(t.type as TransactionType)
          ? (t.type as TransactionType)
          : 'expense',
        scope: txScope,
        categoryId:
          typeof t.categoryId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(t.categoryId)
            ? t.categoryId
            : undefined,
        categoryName: safeStr(t.categoryName ?? t.category, 50, 'General'),
        date: safeDate(t.date, today),
        ...(paidByUid ? { paidByUid } : {}),
        paidByName,
        ...(paidByEmail ? { paidByEmail } : {}),
        notes: safeStr(t.notes, 400, ''),
        isTaxDeductible: Boolean(t.isTaxDeductible),
        ...(typeof t.recurringId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(t.recurringId)
          ? { recurringId: t.recurringId }
          : {}),
        ...(VALID_FREQS.includes(t.recurringFrequency as RecurringFrequency)
          ? { recurringFrequency: t.recurringFrequency as RecurringFrequency }
          : {}),
        ...(typeof t.receiptSummary === 'string' && t.receiptSummary.trim()
          ? { receiptSummary: safeStr(t.receiptSummary, 300) }
          : {}),
        ...(hasMultiPayments ? { payments: parsedPayments } : {}),
      };
    });

  const recurring: GenericFinanceBackup['recurring'] = rawRecurring
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
    .map((r) => {
      const amt = Number(r.amount);
      const recScope = VALID_SCOPES.includes(r.scope as TransactionScope)
        ? (r.scope as TransactionScope)
        : 'personal';
      const ownerEmail = normalizeEmail(r.ownerEmail);
      const ownerName =
        safeStr(r.ownerName, 60) || (ownerEmail ? ownerEmail.split('@')[0] : 'Partner');
      const ownerUid =
        typeof r.ownerUid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.ownerUid)
          ? r.ownerUid
          : ownerEmail
            ? computeCollaboratorDocId(ownerEmail, ownerName)
            : undefined;
      if (recScope === 'shared' && (ownerName.toLowerCase() !== 'partner' || ownerEmail)) {
        addMemberCandidate(ownerName, ownerUid, 'partner', undefined, ownerEmail);
      }
      return {
        id: typeof r.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.id) ? r.id : undefined,
        title: safeStr(r.title, 100, 'Recurring Rule'),
        amount: Number.isFinite(amt) && amt > 0 ? Math.min(1e9, amt) : 1,
        frequency: VALID_FREQS.includes(r.frequency as RecurringFrequency)
          ? (r.frequency as RecurringFrequency)
          : 'monthly',
        type: VALID_REC_TYPES.includes(r.type as 'expense' | 'savings' | 'fd')
          ? (r.type as 'expense' | 'savings' | 'fd')
          : 'expense',
        scope: recScope,
        categoryId:
          typeof r.categoryId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(r.categoryId)
            ? r.categoryId
            : undefined,
        categoryName: safeStr(r.categoryName ?? r.category, 50, 'Recurring'),
        nextDueDate: safeDate(r.nextDueDate, today),
        ...(ownerUid ? { ownerUid } : {}),
        ownerName,
        ...(ownerEmail ? { ownerEmail } : {}),
        isTaxDeductible: Boolean(r.isTaxDeductible),
        isActive: r.isActive === undefined ? true : Boolean(r.isActive),
        notes: safeStr(r.notes, 300, ''),
      };
    });

  return {
    schemaVersion: safeStr(obj.schemaVersion, 20, '1.1'),
    format: 'generic-personal-finance-backup',
    exportedAt: safeStr(obj.exportedAt, 40, new Date().toISOString()),
    sourceApp: safeStr(obj.sourceApp, 60, 'External JSON'),
    household: {
      name: safeStr(rawHousehold.name, 80, 'Household Ledger'),
      currency,
      bankBalance: Number.isFinite(Number(rawHousehold.bankBalance))
        ? Number(rawHousehold.bankBalance)
        : 0,
    },
    ...(membersList.length > 0 ? { members: membersList } : {}),
    categories,
    transactions,
    recurring,
  };
}

const AUTO_BACKUP_STORAGE_PREFIX = 'moneyledger_auto_backup_';

export interface AutoBackupSnapshot {
  savedAt: string;
  householdId: string;
  householdName: string;
  memberCount: number;
  backup: GenericFinanceBackup;
}

export function saveAutoBackupSnapshot(
  uid: string,
  householdId: string,
  backup: GenericFinanceBackup
): void {
  if (typeof localStorage === 'undefined' || !uid || !householdId) return;
  if (
    backup.categories.length === 0 &&
    backup.transactions.length === 0 &&
    backup.recurring.length === 0
  ) {
    return;
  }
  try {
    const snapshot: AutoBackupSnapshot = {
      savedAt: new Date().toISOString(),
      householdId,
      householdName: backup.household.name || 'Household Ledger',
      memberCount: backup.members?.length || 1,
      backup,
    };
    localStorage.setItem(`${AUTO_BACKUP_STORAGE_PREFIX}${uid}`, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadAutoBackupSnapshot(uid: string): AutoBackupSnapshot | null {
  if (typeof localStorage === 'undefined' || !uid) return null;
  try {
    const raw = localStorage.getItem(`${AUTO_BACKUP_STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutoBackupSnapshot>;
    if (!parsed || !parsed.backup || typeof parsed.savedAt !== 'string') return null;
    const hasData =
      (Array.isArray(parsed.backup.categories) && parsed.backup.categories.length > 0) ||
      (Array.isArray(parsed.backup.transactions) && parsed.backup.transactions.length > 0) ||
      (Array.isArray(parsed.backup.recurring) && parsed.backup.recurring.length > 0);
    if (!hasData) return null;
    return parsed as AutoBackupSnapshot;
  } catch {
    return null;
  }
}

