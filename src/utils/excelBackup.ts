import * as XLSX from 'xlsx';
import type {
  CategoryKind,
  CurrencyCode,
  GenericFinanceBackup,
  RecurringFrequency,
  TransactionScope,
  TransactionType,
} from '../types';
import { computeCollaboratorDocId, normalizeEmail } from './backup';
import { frequencyLabel, toISODate } from './finance';

const VALID_KINDS: CategoryKind[] = ['expense', 'event', 'recurring', 'savings', 'fd', 'income'];
const VALID_TX_TYPES: TransactionType[] = ['expense', 'income', 'savings', 'fd'];
const VALID_REC_TYPES: Array<'expense' | 'savings' | 'fd'> = ['expense', 'savings', 'fd'];
const VALID_FREQS: RecurringFrequency[] = ['weekly', 'monthly', 'quarterly', 'half_yearly', 'yearly'];

function normKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getField(row: Record<string, unknown>, ...aliases: string[]): unknown {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const target = normKey(alias);
    for (const [k, v] of entries) {
      if (normKey(k) === target && v !== undefined && v !== null && String(v).trim() !== '') {
        return v;
      }
    }
  }
  return undefined;
}

function parseAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹$€£,\s]/g, '').trim();
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : 0;
  }
  return 0;
}

function parseBool(val: unknown, fallback = false): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (['yes', 'true', '1', 'y'].includes(lower)) return true;
    if (['no', 'false', '0', 'n'].includes(lower)) return false;
  }
  return fallback;
}

function parseExcelDate(val: unknown, fallback: string): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
      const a = Number(dmy[1]);
      const b = Number(dmy[2]);
      const yyyy = dmy[3];
      // Treat as DD/MM/YYYY when day > 12 or default Indian format DD/MM/YYYY
      const dd = a <= 12 && b > 12 ? String(b).padStart(2, '0') : String(a).padStart(2, '0');
      const mm = a <= 12 && b > 12 ? String(a).padStart(2, '0') : String(b).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) {
      return toISODate(d);
    }
  }
  return fallback;
}

function normalizeScope(val: unknown, fallback: TransactionScope): TransactionScope {
  if (typeof val !== 'string') return fallback;
  const lower = val.trim().toLowerCase();
  if (lower === 'shared' || lower === 'household' || lower === 'family') return 'shared';
  if (lower === 'personal' || lower === 'individual' || lower === 'private') return 'personal';
  return fallback;
}

function normalizeKind(val: unknown): CategoryKind {
  if (typeof val !== 'string') return 'expense';
  const lower = val.trim().toLowerCase().replace(/\s+/g, '_');
  if (VALID_KINDS.includes(lower as CategoryKind)) return lower as CategoryKind;
  if (lower.includes('event')) return 'event';
  if (lower.includes('fixed') || lower === 'fd') return 'fd';
  if (lower.includes('saving') || lower.includes('mf') || lower.includes('mutual')) return 'savings';
  if (lower.includes('recurr')) return 'recurring';
  if (lower.includes('income') || lower.includes('salary')) return 'income';
  return 'expense';
}

function normalizeTxType(val: unknown): TransactionType {
  if (typeof val !== 'string') return 'expense';
  const lower = val.trim().toLowerCase();
  if (VALID_TX_TYPES.includes(lower as TransactionType)) return lower as TransactionType;
  if (lower.includes('income') || lower.includes('salary')) return 'income';
  if (lower.includes('fd') || lower.includes('fixed')) return 'fd';
  if (lower.includes('saving') || lower.includes('mf') || lower.includes('sip')) return 'savings';
  return 'expense';
}

function normalizeFrequency(val: unknown): RecurringFrequency {
  if (typeof val !== 'string') return 'monthly';
  const lower = val.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (VALID_FREQS.includes(lower as RecurringFrequency)) return lower as RecurringFrequency;
  if (lower.includes('week')) return 'weekly';
  if (lower.includes('quarter')) return 'quarterly';
  if (lower.includes('half') || lower.includes('semi')) return 'half_yearly';
  if (lower.includes('year') || lower.includes('annual')) return 'yearly';
  return 'monthly';
}

export function buildTemplateBackupPayload(
  householdName: string,
  ownerName: string,
  ownerEmail?: string
): GenericFinanceBackup {
  const today = toISODate();
  return {
    schemaVersion: '1.1',
    format: 'generic-personal-finance-backup',
    exportedAt: new Date().toISOString(),
    sourceApp: 'MoneyLedger Excel Template',
    household: {
      name: householdName || 'Our Family Ledger',
      currency: 'INR',
      bankBalance: 0,
    },
    members: [
      {
        displayName: ownerName || 'Pavan',
        ...(ownerEmail ? { email: ownerEmail } : {}),
        role: 'owner',
      },
      {
        displayName: 'Partner Name',
        email: 'partner@example.com',
        role: 'partner',
      },
    ],
    categories: [
      {
        name: 'Family Event',
        kind: 'event',
        scope: 'shared',
        color: '#0D9488',
        icon: 'gift',
        budgetLimit: 100000,
        splitRatio: 50,
        isTaxDeductibleDefault: false,
      },
      {
        name: 'Daily Living & Groceries',
        kind: 'expense',
        scope: 'personal',
        color: '#475569',
        icon: 'shopping-bag',
        budgetLimit: 25000,
        splitRatio: 50,
        isTaxDeductibleDefault: false,
      },
    ],
    transactions: [
      {
        title: 'Example Shared Event Expense',
        amount: 15000,
        totalAmount: 30000,
        balanceDueDate: today,
        type: 'expense',
        scope: 'shared',
        categoryName: 'Family Event',
        date: today,
        paidByName: ownerName || 'Pavan',
        ...(ownerEmail ? { paidByEmail: ownerEmail } : {}),
        notes: 'Edit or delete this sample row and add your entries below',
        isTaxDeductible: false,
      },
      {
        title: 'Example Partner Shared Purchase',
        amount: 7500,
        type: 'expense',
        scope: 'shared',
        categoryName: 'Family Event',
        date: today,
        paidByName: 'Partner Name',
        paidByEmail: 'partner@example.com',
        notes: 'Set Scope to shared or personal; Paid By Email links collaborator automatically',
        isTaxDeductible: false,
      },
    ],
    recurring: [
      {
        title: 'Example Monthly SIP',
        amount: 10000,
        frequency: 'monthly',
        type: 'savings',
        scope: 'personal',
        categoryName: 'Daily Living & Groceries',
        nextDueDate: today,
        ownerName: ownerName || 'Pavan',
        ...(ownerEmail ? { ownerEmail } : {}),
        isTaxDeductible: false,
        isActive: true,
        notes: 'Edit or remove sample rule',
      },
    ],
  };
}

export function downloadExcelWorkbook(
  payload: GenericFinanceBackup,
  filename: string
): void {
  const wb = XLSX.utils.book_new();
  const catById = new Map(payload.categories.filter((c) => c.id).map((c) => [c.id!, c]));
  const catByName = new Map(payload.categories.map((c) => [c.name.trim().toLowerCase(), c]));
  const recById = new Map(payload.recurring.filter((r) => r.id).map((r) => [r.id!, r]));

  const catStatsMap = new Map<string, { count: number; totalPaid: number; pending: number }>();
  for (const t of payload.transactions) {
    const key = t.categoryId || t.categoryName.trim().toLowerCase();
    const prev = catStatsMap.get(key) || { count: 0, totalPaid: 0, pending: 0 };
    const tot =
      t.totalAmount && (t.totalAmount >= t.amount || (t.payments && t.payments.length > 1))
        ? t.totalAmount
        : t.amount;
    const pend = t.type !== 'income' ? Math.max(0, Math.round((tot - t.amount) * 100) / 100) : 0;
    catStatsMap.set(key, {
      count: prev.count + 1,
      totalPaid: Math.round((prev.totalPaid + t.amount) * 100) / 100,
      pending: Math.round((prev.pending + pend) * 100) / 100,
    });
  }

  let totalPendingEntries = 0;
  let totalPendingAmount = 0;

  const txRows = payload.transactions.map((t) => {
    const cat =
      (t.categoryId ? catById.get(t.categoryId) : undefined) ||
      catByName.get((t.categoryName || '').trim().toLowerCase());
    const rec = t.recurringId ? recById.get(t.recurringId) : undefined;
    const freq = t.recurringFrequency || rec?.frequency;
    const totalBill =
      t.totalAmount && (t.totalAmount >= t.amount || (t.payments && t.payments.length > 1))
        ? t.totalAmount
        : t.amount;
    const pending = t.type !== 'income' ? Math.max(0, Math.round((totalBill - t.amount) * 100) / 100) : 0;
    if (pending > 0) {
      totalPendingEntries += 1;
      totalPendingAmount = Math.round((totalPendingAmount + pending) * 100) / 100;
    }
    const extras = (t.additionalAmount || 0) + (t.tipAmount || 0);
    const baseAmount = Math.max(0, Math.round((totalBill - extras) * 100) / 100);
    const isZeroAdvance = t.type !== 'income' && t.amount <= 0 && pending > 0;
    const isAdvance = Boolean(t.totalAmount && (t.totalAmount > t.amount || pending > 0));
    const isPaidInFull = t.type !== 'income' && pending === 0;
    const hasPending = t.type !== 'income' && pending > 0;
    const isMultiPayer = Array.isArray(t.payments) && t.payments.length > 1;
    const hasExtra = Boolean(t.additionalAmount && t.additionalAmount > 0);
    const hasTip = Boolean(t.tipAmount && t.tipAmount > 0);
    const isRecurring = Boolean(freq || t.recurringId);
    const allPayers =
      Array.isArray(t.payments) && t.payments.length > 1
        ? Array.from(new Set(t.payments.map((p) => p.paidByName))).join(' + ')
        : t.paidByName;
    const paymentCount =
      Array.isArray(t.payments) && t.payments.length > 0 ? t.payments.length : t.amount > 0 ? 1 : 0;
    const paymentStatus =
      t.type === 'income'
        ? 'Received'
        : isZeroAdvance
          ? 'Unpaid (₹0 Advance)'
          : pending > 0
            ? 'Pending Balance'
            : 'Paid in Full';

    return {
      Date: t.date,
      Title: t.title,
      Amount: t.amount,
      'Base Amount': baseAmount,
      'Total Amount (If Advance)':
        t.totalAmount && (t.totalAmount >= t.amount || (t.payments && t.payments.length > 1))
          ? t.totalAmount
          : '',
      'Total Bill (Effective)': totalBill,
      'Pending Balance': pending,
      'Payment Status': paymentStatus,
      'Paid in Full Toggle': isPaidInFull ? 'Yes' : 'No',
      'Pending Balance Toggle': hasPending ? 'Yes' : 'No',
      'Advance / Pay-Later Toggle': isAdvance ? 'Yes' : 'No',
      'Zero-Advance Booking Toggle': isZeroAdvance ? 'Yes' : 'No',
      'Multi-Payer / Split Toggle': isMultiPayer ? 'Yes' : 'No',
      'Has Additional Charges Toggle': hasExtra ? 'Yes' : 'No',
      'Has Tip Toggle': hasTip ? 'Yes' : 'No',
      'Is Recurring Toggle': isRecurring ? 'Yes' : 'No',
      'Balance Due Date':
        pending > 0 && t.balanceDueDate
          ? t.balanceDueDate
          : '',
      'Additional Amount': t.additionalAmount && t.additionalAmount > 0 ? t.additionalAmount : '',
      'Additional Note': t.additionalNote || '',
      'Tip Amount': t.tipAmount && t.tipAmount > 0 ? t.tipAmount : '',
      'Tip Note': t.tipNote || '',
      Type: t.type,
      Scope: t.scope,
      'Category / Book': t.categoryName,
      'Category Kind': cat?.kind || '',
      'Category Scope': cat?.scope || '',
      'Category Active': cat ? (cat.isActive === false ? 'No' : 'Yes') : '',
      'Category Closed (Read-Only)': cat ? (cat.isActive === false ? 'Yes' : 'No') : '',
      'Category Budget Limit': cat ? cat.budgetLimit : '',
      'Category Split Ratio (%)': cat ? cat.splitRatio : '',
      'Recurrence Frequency': freq ? frequencyLabel(freq) : 'One-Time',
      'Recurring Rule Name': rec?.title || '',
      'Recurring Rule ID': t.recurringId || '',
      'Tax Deductible': t.isTaxDeductible ? 'Yes' : 'No',
      'Paid By Name': t.paidByName,
      'Paid By Email': t.paidByEmail || '',
      'All Payers': allPayers,
      'Payment Count': paymentCount,
      'Payment Breakdown':
        Array.isArray(t.payments) && t.payments.length > 0
          ? t.payments
              .map(
                (p) =>
                  `${p.paidByName}|${p.amount}|${p.date}|${p.label || ''}|${p.paidByEmail || ''}|${p.note || ''}`
              )
              .join(' ; ')
          : '',
      Notes: t.notes || '',
      'Receipt Summary': t.receiptSummary || '',
      'Entry ID': t.id || '',
      'Category ID': t.categoryId || cat?.id || '',
      'Paid By UID': t.paidByUid || '',
      'Created By UID': t.createdByUid || '',
    };
  });

  const collabRows = (payload.members || []).map((m) => ({
    Name: m.displayName,
    Email: m.email || '',
    Role: m.role,
    Status: m.isRestoredPending ? 'Pending Invite' : 'Synced',
    'Photo URL': m.photoURL || '',
    'Collaborator ID': m.uid || computeCollaboratorDocId(m.email, m.displayName),
  }));

  const catRows = payload.categories.map((c) => {
    const stats =
      (c.id ? catStatsMap.get(c.id) : undefined) ||
      catStatsMap.get(c.name.trim().toLowerCase()) ||
      { count: 0, totalPaid: 0, pending: 0 };
    const catScope = c.scope || 'shared';
    return {
      'Book / Category Name': c.name,
      Kind: c.kind,
      Scope: catScope,
      'Is Shared': catScope === 'shared' ? 'Yes' : 'No',
      Active: c.isActive === false ? 'No' : 'Yes',
      'Closed (Read-Only)': c.isActive === false ? 'Yes' : 'No',
      'Budget Limit': c.budgetLimit || 0,
      'Split Ratio (%)': c.splitRatio ?? 50,
      'Tax Deductible Default': c.isTaxDeductibleDefault ? 'Yes' : 'No',
      Color: c.color,
      Icon: c.icon,
      'Entry Count': stats.count,
      'Total Paid': stats.totalPaid,
      'Pending Balance': stats.pending,
      'Category ID': c.id || '',
      'Created By UID': c.createdByUid || '',
    };
  });

  const recRows = payload.recurring.map((r) => {
    const cat =
      (r.categoryId ? catById.get(r.categoryId) : undefined) ||
      catByName.get((r.categoryName || '').trim().toLowerCase());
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
    return {
      Title: r.title,
      Amount: r.amount,
      Frequency: r.frequency,
      'Frequency Label': frequencyLabel(r.frequency),
      'Annualized Amount': Math.round(r.amount * mult * 100) / 100,
      Type: r.type,
      Scope: r.scope,
      'Category / Book': r.categoryName,
      'Category Kind': cat?.kind || '',
      'Category ID': r.categoryId || '',
      'Next Due Date': r.nextDueDate,
      'Owner Name': r.ownerName,
      'Owner Email': r.ownerEmail || '',
      'Owner UID': r.ownerUid || '',
      Active: r.isActive === false ? 'No' : 'Yes',
      Paused: r.isActive === false ? 'Yes' : 'No',
      'Tax Deductible': r.isTaxDeductible ? 'Yes' : 'No',
      Notes: r.notes || '',
      'Rule ID': r.id || '',
      'Created By UID': r.createdByUid || '',
    };
  });

  const hhRows = [
    {
      'Household Name': payload.household.name,
      Currency: payload.household.currency || 'INR',
      'Bank Balance': payload.household.bankBalance || 0,
      'Total Transactions': payload.transactions.length,
      'Pending Balance Entries': totalPendingEntries,
      'Total Pending Balance': totalPendingAmount,
      'Total Books & Categories': payload.categories.length,
      'Active Books': payload.categories.filter((c) => c.isActive !== false).length,
      'Closed Books': payload.categories.filter((c) => c.isActive === false).length,
      'Total Recurring Rules': payload.recurring.length,
      'Active Recurring Rules': payload.recurring.filter((r) => r.isActive !== false).length,
      'Total Collaborators': (payload.members || []).length,
      'Invite Code': payload.household.inviteCode || '',
      'Owner ID': payload.household.ownerId || '',
      'Source App': payload.sourceApp || 'MoneyLedger',
      'Schema Version': payload.schemaVersion || '1.1',
      'Exported At': payload.exportedAt,
    },
  ];

  const txSheet = XLSX.utils.json_to_sheet(
    txRows.length > 0
      ? txRows
      : [
          {
            Date: toISODate(),
            Title: '',
            Amount: '',
            'Base Amount': '',
            'Total Amount (If Advance)': '',
            'Total Bill (Effective)': '',
            'Pending Balance': '',
            'Payment Status': 'Paid in Full',
            'Paid in Full Toggle': 'Yes',
            'Pending Balance Toggle': 'No',
            'Advance / Pay-Later Toggle': 'No',
            'Zero-Advance Booking Toggle': 'No',
            'Multi-Payer / Split Toggle': 'No',
            'Has Additional Charges Toggle': 'No',
            'Has Tip Toggle': 'No',
            'Is Recurring Toggle': 'No',
            'Balance Due Date': '',
            'Additional Amount': '',
            'Additional Note': '',
            'Tip Amount': '',
            'Tip Note': '',
            Type: 'expense',
            Scope: 'shared',
            'Category / Book': '',
            'Category Kind': '',
            'Category Scope': 'shared',
            'Category Active': 'Yes',
            'Category Closed (Read-Only)': 'No',
            'Category Budget Limit': '',
            'Category Split Ratio (%)': '',
            'Recurrence Frequency': 'One-Time',
            'Recurring Rule Name': '',
            'Recurring Rule ID': '',
            'Tax Deductible': 'No',
            'Paid By Name': '',
            'Paid By Email': '',
            'All Payers': '',
            'Payment Count': 1,
            'Payment Breakdown': '',
            Notes: '',
            'Receipt Summary': '',
            'Entry ID': '',
            'Category ID': '',
            'Paid By UID': '',
            'Created By UID': '',
          },
        ]
  );
  txSheet['!cols'] = [
    { wch: 12 }, // Date
    { wch: 28 }, // Title
    { wch: 12 }, // Amount
    { wch: 12 }, // Base Amount
    { wch: 22 }, // Total Amount (If Advance)
    { wch: 18 }, // Total Bill (Effective)
    { wch: 14 }, // Pending Balance
    { wch: 18 }, // Payment Status
    { wch: 16 }, // Paid in Full Toggle
    { wch: 18 }, // Pending Balance Toggle
    { wch: 20 }, // Advance / Pay-Later Toggle
    { wch: 22 }, // Zero-Advance Booking Toggle
    { wch: 20 }, // Multi-Payer / Split Toggle
    { wch: 22 }, // Has Additional Charges Toggle
    { wch: 14 }, // Has Tip Toggle
    { wch: 16 }, // Is Recurring Toggle
    { wch: 16 }, // Balance Due Date
    { wch: 14 }, // Additional Amount
    { wch: 22 }, // Additional Note
    { wch: 12 }, // Tip Amount
    { wch: 22 }, // Tip Note
    { wch: 10 }, // Type
    { wch: 10 }, // Scope
    { wch: 24 }, // Category / Book
    { wch: 14 }, // Category Kind
    { wch: 14 }, // Category Scope
    { wch: 14 }, // Category Active
    { wch: 20 }, // Category Closed
    { wch: 18 }, // Category Budget Limit
    { wch: 18 }, // Category Split Ratio
    { wch: 18 }, // Recurrence Frequency
    { wch: 24 }, // Recurring Rule Name
    { wch: 22 }, // Recurring Rule ID
    { wch: 14 }, // Tax Deductible
    { wch: 22 }, // Paid By Name
    { wch: 28 }, // Paid By Email
    { wch: 26 }, // All Payers
    { wch: 14 }, // Payment Count
    { wch: 36 }, // Payment Breakdown
    { wch: 36 }, // Notes
    { wch: 28 }, // Receipt Summary
    { wch: 22 }, // Entry ID
    { wch: 22 }, // Category ID
    { wch: 24 }, // Paid By UID
    { wch: 24 }, // Created By UID
  ];

  const collabSheet = XLSX.utils.json_to_sheet(
    collabRows.length > 0
      ? collabRows
      : [{ Name: '', Email: '', Role: 'partner', Status: 'Synced', 'Photo URL': '', 'Collaborator ID': '' }]
  );
  collabSheet['!cols'] = [{ wch: 24 }, { wch: 30 }, { wch: 12 }, { wch: 16 }, { wch: 36 }, { wch: 32 }];

  const catSheet = XLSX.utils.json_to_sheet(
    catRows.length > 0
      ? catRows
      : [
          {
            'Book / Category Name': '',
            Kind: 'expense',
            Scope: 'shared',
            'Is Shared': 'Yes',
            Active: 'Yes',
            'Closed (Read-Only)': 'No',
            'Budget Limit': 0,
            'Split Ratio (%)': 50,
            'Tax Deductible Default': 'No',
            Color: '#0D9488',
            Icon: 'tag',
            'Entry Count': 0,
            'Total Paid': 0,
            'Pending Balance': 0,
            'Category ID': '',
            'Created By UID': '',
          },
        ]
  );
  catSheet['!cols'] = [
    { wch: 26 },
    { wch: 12 },
    { wch: 12 },
    { wch: 10 },
    { wch: 10 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 20 },
    { wch: 10 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 24 },
    { wch: 24 },
  ];

  const recSheet = XLSX.utils.json_to_sheet(
    recRows.length > 0
      ? recRows
      : [
          {
            Title: '',
            Amount: '',
            Frequency: 'monthly',
            'Frequency Label': 'Monthly',
            'Annualized Amount': '',
            Type: 'expense',
            Scope: 'personal',
            'Category / Book': '',
            'Category Kind': '',
            'Category ID': '',
            'Next Due Date': toISODate(),
            'Owner Name': '',
            'Owner Email': '',
            'Owner UID': '',
            Active: 'Yes',
            Paused: 'No',
            'Tax Deductible': 'No',
            Notes: '',
            'Rule ID': '',
            'Created By UID': '',
          },
        ]
  );
  recSheet['!cols'] = [
    { wch: 26 },
    { wch: 12 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 10 },
    { wch: 10 },
    { wch: 22 },
    { wch: 14 },
    { wch: 22 },
    { wch: 14 },
    { wch: 22 },
    { wch: 28 },
    { wch: 24 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 32 },
    { wch: 22 },
    { wch: 24 },
  ];

  const hhSheet = XLSX.utils.json_to_sheet(hhRows);
  hhSheet['!cols'] = [
    { wch: 28 },
    { wch: 10 },
    { wch: 14 },
    { wch: 18 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 14 },
    { wch: 24 },
    { wch: 20 },
    { wch: 14 },
    { wch: 26 },
  ];

  XLSX.utils.book_append_sheet(wb, txSheet, 'Transactions');
  XLSX.utils.book_append_sheet(wb, collabSheet, 'Collaborators');
  XLSX.utils.book_append_sheet(wb, catSheet, 'Books & Categories');
  XLSX.utils.book_append_sheet(wb, recSheet, 'Recurring Rules');
  XLSX.utils.book_append_sheet(wb, hhSheet, 'Household');

  const safeName = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(wb, safeName);
}

export function parseExcelFinanceBackup(
  buffer: ArrayBuffer,
  fileName = 'Spreadsheet'
): GenericFinanceBackup {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  } catch {
    throw new Error('Could not read the Excel / CSV file. Please upload a valid .xlsx, .xls, or .csv file.');
  }

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('The uploaded Excel workbook contains no sheets.');
  }

  const today = toISODate();
  const findSheet = (...names: string[]): XLSX.WorkSheet | null => {
    for (const target of names) {
      const match = wb.SheetNames.find(
        (sn) => sn.trim().toLowerCase() === target.toLowerCase()
      );
      if (match) return wb.Sheets[match];
    }
    for (const target of names) {
      const match = wb.SheetNames.find((sn) =>
        sn.trim().toLowerCase().includes(target.toLowerCase())
      );
      if (match) return wb.Sheets[match];
    }
    return null;
  };

  const toRows = (sheet: XLSX.WorkSheet | null): Record<string, unknown>[] => {
    if (!sheet) return [];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  };

  const txSheet =
    findSheet('Transactions', 'Entries', 'Expenses', 'Ledger') ||
    wb.Sheets[wb.SheetNames[0]];
  const collabSheet = findSheet('Collaborators', 'Members', 'Partners');
  const catSheet = findSheet('Books & Categories', 'Categories', 'Books');
  const recSheet = findSheet('Recurring Rules', 'Recurring', 'Subscriptions', 'EMIs');
  const hhSheet = findSheet('Household', 'Info', 'Summary');

  const rawTxRows = toRows(txSheet);
  const rawCollabRows = toRows(collabSheet);
  const rawCatRows = toRows(catSheet);
  const rawRecRows = toRows(recSheet);
  const rawHhRows = toRows(hhSheet);

  const hhFirst = rawHhRows[0] || {};
  const householdName = String(
    getField(hhFirst, 'Household Name', 'Name', 'Ledger Name') || 'Household Ledger'
  )
    .trim()
    .slice(0, 80);
  const bankBalance = parseAmount(getField(hhFirst, 'Bank Balance', 'Balance'));

  const membersList: NonNullable<GenericFinanceBackup['members']> = [];
  const seenKeys = new Set<string>();
  const emailToName = new Map<string, string>();
  const nameToEmail = new Map<string, string>();

  const addMember = (
    nameRaw: unknown,
    emailRaw: unknown,
    roleRaw?: unknown,
    uidRaw?: unknown
  ) => {
    const cleanEmail = normalizeEmail(emailRaw);
    const rawNameStr = typeof nameRaw === 'string' ? nameRaw.trim().slice(0, 60) : '';
    const cleanName = rawNameStr || (cleanEmail ? cleanEmail.split('@')[0] : '');
    if (!cleanName && !cleanEmail) return;
    if (cleanName.toLowerCase() === 'partner' && !cleanEmail) return;

    const lowerName = cleanName.toLowerCase();
    if (cleanEmail && cleanName) {
      emailToName.set(cleanEmail, cleanName);
      if (!nameToEmail.has(lowerName)) nameToEmail.set(lowerName, cleanEmail);
    }

    const key = cleanEmail ? `em:${cleanEmail}` : `nm:${lowerName}`;
    if (seenKeys.has(key)) return;

    if (cleanEmail) {
      const existingByName = membersList.find(
        (m) => m.displayName.trim().toLowerCase() === lowerName && !m.email
      );
      if (existingByName) {
        existingByName.email = cleanEmail;
        if (!existingByName.uid) {
          existingByName.uid = computeCollaboratorDocId(cleanEmail, existingByName.displayName);
        }
        seenKeys.add(key);
        return;
      }
    } else if (seenKeys.has(`nm:${lowerName}`)) {
      return;
    }

    seenKeys.add(key);
    seenKeys.add(`nm:${lowerName}`);
    const uidCandidate =
      typeof uidRaw === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(uidRaw.trim())
        ? uidRaw.trim()
        : cleanEmail
          ? computeCollaboratorDocId(cleanEmail, cleanName)
          : undefined;
    const role: 'owner' | 'partner' =
      typeof roleRaw === 'string' && roleRaw.trim().toLowerCase() === 'owner'
        ? 'owner'
        : 'partner';

    membersList.push({
      ...(uidCandidate ? { uid: uidCandidate } : {}),
      displayName: cleanName,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      role,
    });
  };

  for (const r of rawCollabRows) {
    addMember(
      getField(r, 'Name', 'Display Name', 'Collaborator Name', 'Member'),
      getField(r, 'Email', 'Collaborator Email', 'Partner Email'),
      getField(r, 'Role'),
      getField(r, 'Collaborator ID', 'UID', 'ID')
    );
  }

  const categories: GenericFinanceBackup['categories'] = [];
  for (const r of rawCatRows) {
    const nameRaw = getField(r, 'Book / Category Name', 'Category Name', 'Book Name', 'Name', 'Category');
    const name = typeof nameRaw === 'string' ? nameRaw.trim().slice(0, 50) : '';
    if (!name) continue;
    const rawColor = String(getField(r, 'Color') || '#0D9488').trim();
    const color = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : '#0D9488';
    const rawId = getField(r, 'Category ID', 'ID');
    const id =
      typeof rawId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(rawId.trim())
        ? rawId.trim()
        : undefined;
    categories.push({
      ...(id ? { id } : {}),
      name,
      kind: normalizeKind(getField(r, 'Kind', 'Category Kind')),
      scope: normalizeScope(getField(r, 'Scope'), 'shared'),
      color,
      icon: String(getField(r, 'Icon') || 'tag').trim().slice(0, 32) || 'tag',
      budgetLimit: Math.max(0, Math.min(1e9, parseAmount(getField(r, 'Budget Limit', 'Budget', 'Target')))),
      splitRatio: Math.min(
        100,
        Math.max(0, parseAmount(getField(r, 'Split Ratio (%)', 'Split Ratio', 'Split')) || 50)
      ),
      isTaxDeductibleDefault: parseBool(getField(r, 'Tax Deductible Default', 'Tax Deductible'), false),
      ...(parseBool(getField(r, 'Active', 'Is Active'), true) === false ? { isActive: false } : {}),
    });
  }

  const transactions: GenericFinanceBackup['transactions'] = [];
  for (const r of rawTxRows) {
    const titleRaw = getField(r, 'Title', 'Description', 'Item', 'Merchant', 'Entry');
    const title = typeof titleRaw === 'string' ? titleRaw.trim().slice(0, 100) : '';
    const amount = parseAmount(getField(r, 'Amount', 'Paid Amount', 'Value'));
    const totalAmt = parseAmount(getField(r, 'Total Amount (If Advance)', 'Total Amount', 'Bill Total'));
    if (!title && amount <= 0 && totalAmt <= 0) continue;

    const isZeroAdvance = amount === 0 && totalAmt > 0;
    const safeAmount = isZeroAdvance ? 0 : amount > 0 ? Math.min(1e9, amount) : 1;
    const hasTotal = totalAmt > safeAmount;
    const rawDue = getField(r, 'Balance Due Date', 'Due Date');
    const balanceDueDate = hasTotal && rawDue ? parseExcelDate(rawDue, today) : undefined;

    const scope = normalizeScope(getField(r, 'Scope', 'Visibility'), 'shared');
    const paidByEmail = normalizeEmail(
      getField(r, 'Paid By Email', 'Collaborator Email', 'Partner Email', 'Email')
    );
    const rawPaidByName = getField(r, 'Paid By Name', 'Paid By', 'Payer', 'Member');
    const paidByName =
      (typeof rawPaidByName === 'string' && rawPaidByName.trim().slice(0, 60)) ||
      (paidByEmail ? emailToName.get(paidByEmail) || paidByEmail.split('@')[0] : '') ||
      'Partner';
    const resolvedEmail =
      paidByEmail || nameToEmail.get(paidByName.toLowerCase()) || '';

    if (scope === 'shared' && (paidByName.toLowerCase() !== 'partner' || resolvedEmail)) {
      addMember(paidByName, resolvedEmail, 'partner');
    }

    const catNameRaw = getField(r, 'Category / Book', 'Category Name', 'Category', 'Book');
    const categoryName =
      (typeof catNameRaw === 'string' && catNameRaw.trim().slice(0, 50)) || 'General';
    const rawId = getField(r, 'Entry ID', 'Transaction ID', 'ID');
    const id =
      typeof rawId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(rawId.trim())
        ? rawId.trim()
        : undefined;

    const txDate = parseExcelDate(getField(r, 'Date', 'Transaction Date'), today);
    const rawBreakdown = String(getField(r, 'Payment Breakdown', 'Payments', 'Split Payments') || '').trim();
    const excelPayments: NonNullable<GenericFinanceBackup['transactions'][number]['payments']> = [];
    if (rawBreakdown) {
      const segments = rawBreakdown.split(/\s*;\s*/).filter(Boolean).slice(0, 12);
      for (let i = 0; i < segments.length; i++) {
        const parts = segments[i].split('|').map((s) => s.trim());
        if (parts.length >= 2) {
          const pName = parts[0].slice(0, 60) || paidByName;
          const pAmt = parseAmount(parts[1]);
          if (pAmt <= 0) continue;
          const pDate = parts[2] ? parseExcelDate(parts[2], txDate) : txDate;
          const pLabel = (parts[3] || '').slice(0, 40);
          const pEmail = normalizeEmail(parts[4]) || nameToEmail.get(pName.toLowerCase()) || '';
          const pNote = (parts[5] || '').slice(0, 200);
          if (scope === 'shared' && (pName.toLowerCase() !== 'partner' || pEmail)) {
            addMember(pName, pEmail, 'partner');
          }
          excelPayments.push({
            id: `pay_${i + 1}`,
            amount: Math.min(1e9, Math.round(pAmt * 100) / 100),
            date: pDate,
            paidByUid: computeCollaboratorDocId(pEmail, pName),
            paidByName: pName,
            ...(pEmail ? { paidByEmail: pEmail } : {}),
            ...(pLabel ? { label: pLabel } : {}),
            ...(pNote ? { note: pNote } : {}),
          });
        }
      }
    }
    const hasExcelPayments = excelPayments.length > 1;
    const finalAmount = hasExcelPayments
      ? Math.round(excelPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100
      : safeAmount;

    const addlAmt = parseAmount(getField(r, 'Additional Amount', 'Additional Charges', 'Extra Amount'));
    const addlNote = String(getField(r, 'Additional Note', 'Extra Note') || '').trim().slice(0, 120);
    const tipAmt = parseAmount(getField(r, 'Tip Amount', 'Tip'));
    const tipNote = String(getField(r, 'Tip Note') || '').trim().slice(0, 120);

    const rawRecId = getField(r, 'Recurring Rule ID', 'Recurring ID');
    const recurringId =
      typeof rawRecId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(rawRecId.trim())
        ? rawRecId.trim()
        : undefined;
    const rawRecFreq = getField(r, 'Recurrence Frequency', 'Frequency');
    const recurringFrequency =
      typeof rawRecFreq === 'string' &&
      rawRecFreq.trim() &&
      rawRecFreq.trim().toLowerCase() !== 'one-time'
        ? normalizeFrequency(rawRecFreq)
        : undefined;
    const receiptSummary = String(getField(r, 'Receipt Summary') || '').trim().slice(0, 300);

    transactions.push({
      ...(id ? { id } : {}),
      title: title || categoryName,
      amount: finalAmount,
      ...(hasTotal || (totalAmt >= finalAmount && hasExcelPayments)
        ? { totalAmount: Math.min(1e9, totalAmt) }
        : {}),
      ...(balanceDueDate ? { balanceDueDate } : {}),
      ...(addlAmt > 0 ? { additionalAmount: Math.min(1e9, Math.round(addlAmt * 100) / 100) } : {}),
      ...(addlNote ? { additionalNote: addlNote } : {}),
      ...(tipAmt > 0 ? { tipAmount: Math.min(1e9, Math.round(tipAmt * 100) / 100) } : {}),
      ...(tipNote ? { tipNote } : {}),
      type: normalizeTxType(getField(r, 'Type', 'Entry Type')),
      scope,
      categoryName,
      date: txDate,
      paidByUid: computeCollaboratorDocId(resolvedEmail, paidByName),
      ...(resolvedEmail ? { paidByEmail: resolvedEmail } : {}),
      paidByName,
      notes: String(getField(r, 'Notes', 'Note', 'Remarks') || '').trim().slice(0, 400),
      isTaxDeductible: parseBool(getField(r, 'Tax Deductible'), false),
      ...(recurringId ? { recurringId } : {}),
      ...(recurringFrequency ? { recurringFrequency } : {}),
      ...(receiptSummary ? { receiptSummary } : {}),
      ...(hasExcelPayments ? { payments: excelPayments } : {}),
    });
  }

  const recurring: GenericFinanceBackup['recurring'] = [];
  for (const r of rawRecRows) {
    const titleRaw = getField(r, 'Title', 'Rule', 'Name', 'Obligation');
    const title = typeof titleRaw === 'string' ? titleRaw.trim().slice(0, 100) : '';
    const amount = parseAmount(getField(r, 'Amount', 'Value'));
    if (!title && amount <= 0) continue;

    const scope = normalizeScope(getField(r, 'Scope', 'Visibility'), 'personal');
    const ownerEmail = normalizeEmail(getField(r, 'Owner Email', 'Email', 'Paid By Email'));
    const rawOwnerName = getField(r, 'Owner Name', 'Owner', 'Paid By Name', 'Paid By');
    const ownerName =
      (typeof rawOwnerName === 'string' && rawOwnerName.trim().slice(0, 60)) ||
      (ownerEmail ? emailToName.get(ownerEmail) || ownerEmail.split('@')[0] : '') ||
      'Partner';
    const resolvedEmail = ownerEmail || nameToEmail.get(ownerName.toLowerCase()) || '';

    if (scope === 'shared' && (ownerName.toLowerCase() !== 'partner' || resolvedEmail)) {
      addMember(ownerName, resolvedEmail, 'partner');
    }

    const catNameRaw = getField(r, 'Category / Book', 'Category Name', 'Category', 'Book');
    const categoryName =
      (typeof catNameRaw === 'string' && catNameRaw.trim().slice(0, 50)) || 'Recurring';
    const rawType = normalizeTxType(getField(r, 'Type'));
    const recType: 'expense' | 'savings' | 'fd' = VALID_REC_TYPES.includes(
      rawType as 'expense' | 'savings' | 'fd'
    )
      ? (rawType as 'expense' | 'savings' | 'fd')
      : 'expense';
    const rawId = getField(r, 'Rule ID', 'Recurring ID', 'ID');
    const id =
      typeof rawId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(rawId.trim())
        ? rawId.trim()
        : undefined;

    recurring.push({
      ...(id ? { id } : {}),
      title: title || categoryName,
      amount: amount > 0 ? Math.min(1e9, amount) : 1,
      frequency: normalizeFrequency(getField(r, 'Frequency', 'Cycle')),
      type: recType,
      scope,
      categoryName,
      nextDueDate: parseExcelDate(getField(r, 'Next Due Date', 'Due Date', 'Date'), today),
      ...(resolvedEmail
        ? { ownerUid: computeCollaboratorDocId(resolvedEmail, ownerName), ownerEmail: resolvedEmail }
        : {}),
      ownerName,
      isTaxDeductible: parseBool(getField(r, 'Tax Deductible'), false),
      isActive: parseBool(getField(r, 'Active', 'Is Active', 'Enabled'), true),
      notes: String(getField(r, 'Notes', 'Note', 'Remarks') || '').trim().slice(0, 300),
    });
  }

  if (categories.length === 0 && transactions.length === 0 && recurring.length === 0) {
    throw new Error(
      `No valid entries found in "${fileName}". Ensure the Transactions sheet has Date, Title, and Amount columns.`
    );
  }

  return {
    schemaVersion: '1.1',
    format: 'generic-personal-finance-backup',
    exportedAt: new Date().toISOString(),
    sourceApp: `Excel (${fileName})`,
    household: {
      name: householdName || 'Household Ledger',
      currency: 'INR' as CurrencyCode,
      bankBalance: Number.isFinite(bankBalance) ? bankBalance : 0,
    },
    ...(membersList.length > 0 ? { members: membersList } : {}),
    categories,
    transactions,
    recurring,
  };
}
