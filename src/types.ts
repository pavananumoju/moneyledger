export type CurrencyCode = 'INR';

export type CategoryKind = 'expense' | 'event' | 'recurring' | 'savings' | 'fd' | 'income';

export type TransactionType = 'expense' | 'income' | 'savings' | 'fd';

export type TransactionScope = 'shared' | 'personal';

export type RecurringFrequency = 'weekly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export type TimeViewMode = 'weekly' | 'monthly' | 'yearly';

export type NavTab = 'overview' | 'events' | 'recurring' | 'ledger' | 'settings';

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  photoURL?: string;
  activeHouseholdId?: string;
  knownHouseholdIds?: string[];
  currency: CurrencyCode;
  notificationsEnabled: boolean;
  updatedAt?: unknown;
}

export interface Household {
  id: string;
  name: string;
  inviteCode: string;
  currency: CurrencyCode;
  ownerId: string;
  bankBalance: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HouseholdMember {
  uid: string;
  displayName: string;
  email?: string;
  photoURL?: string;
  role: 'owner' | 'partner';
  inviteCodeUsed?: string;
  joinedAt?: unknown;
  isRestoredPending?: boolean;
}

export interface HouseholdCollaborator {
  id: string;
  displayName: string;
  email?: string;
  role: 'owner' | 'partner';
  originalUid?: string;
  photoURL?: string;
  linkedUid?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  scope?: TransactionScope;
  color: string;
  icon: string;
  budgetLimit: number;
  splitRatio: number;
  isTaxDeductibleDefault: boolean;
  isActive?: boolean;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TransactionPayment {
  id: string;
  amount: number;
  date: string; // YYYY-MM-DD
  paidByUid: string;
  paidByName: string;
  label?: string; // e.g., 'Advance', 'Final Balance', 'Installment', 'Split'
  note?: string;
}

export interface Transaction {
  id: string;
  title: string;
  amount: number;
  totalAmount?: number;
  balanceDueDate?: string; // YYYY-MM-DD
  additionalAmount?: number;
  additionalNote?: string;
  tipAmount?: number;
  tipNote?: string;
  type: TransactionType;
  scope: TransactionScope;
  categoryId: string;
  categoryName: string;
  date: string; // YYYY-MM-DD
  paidByUid: string;
  paidByName: string;
  notes: string;
  isTaxDeductible: boolean;
  recurringId?: string;
  receiptSummary?: string;
  payments?: TransactionPayment[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecurringObligation {
  id: string;
  title: string;
  amount: number;
  frequency: RecurringFrequency;
  type: 'expense' | 'savings' | 'fd';
  scope: TransactionScope;
  categoryId: string;
  categoryName: string;
  nextDueDate: string; // YYYY-MM-DD
  ownerUid: string;
  ownerName: string;
  isTaxDeductible: boolean;
  isActive: boolean;
  notes: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HouseholdNotification {
  id: string;
  kind: 'transaction_added' | 'nudge' | 'recurring_due' | 'member_joined';
  title: string;
  message: string;
  fromUid: string;
  fromName: string;
  targetCategoryId?: string;
  targetAmount?: number;
  readByUids: string[];
  createdAt?: unknown;
}

export interface HouseholdPushSubscription {
  id: string;
  uid: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
  updatedAt?: unknown;
}

export interface ScheduledOccurrence {
  recurringId: string;
  title: string;
  amount: number;
  dueDate: string;
  frequency: RecurringFrequency;
  type: 'expense' | 'savings' | 'fd';
  scope: TransactionScope;
  categoryId: string;
  categoryName: string;
  ownerName: string;
  isTaxDeductible: boolean;
  daysUntilDue: number;
}

export interface GenericFinanceBackup {
  schemaVersion: string;
  format: 'generic-personal-finance-backup';
  exportedAt: string;
  sourceApp: string;
  household: {
    name: string;
    currency: CurrencyCode;
    bankBalance?: number;
    inviteCode?: string;
    ownerId?: string;
  };
  members?: Array<{
    uid?: string;
    displayName: string;
    email?: string;
    role: 'owner' | 'partner';
    photoURL?: string;
    isRestoredPending?: boolean;
  }>;
  categories: Array<{
    id?: string;
    name: string;
    kind: CategoryKind;
    scope?: TransactionScope;
    color: string;
    icon: string;
    budgetLimit: number;
    splitRatio: number;
    isTaxDeductibleDefault: boolean;
    isActive?: boolean;
    createdByUid?: string;
  }>;
  transactions: Array<{
    id?: string;
    title: string;
    amount: number;
    totalAmount?: number;
    balanceDueDate?: string;
    additionalAmount?: number;
    additionalNote?: string;
    tipAmount?: number;
    tipNote?: string;
    type: TransactionType;
    scope: TransactionScope;
    categoryId?: string;
    categoryName: string;
    date: string;
    paidByUid?: string;
    paidByName: string;
    paidByEmail?: string;
    notes: string;
    isTaxDeductible: boolean;
    recurringId?: string;
    recurringFrequency?: RecurringFrequency;
    receiptSummary?: string;
    createdByUid?: string;
    payments?: Array<{
      id?: string;
      amount: number;
      date: string;
      paidByUid?: string;
      paidByName: string;
      paidByEmail?: string;
      label?: string;
      note?: string;
    }>;
  }>;
  recurring: Array<{
    id?: string;
    title: string;
    amount: number;
    frequency: RecurringFrequency;
    type: 'expense' | 'savings' | 'fd';
    scope: TransactionScope;
    categoryId?: string;
    categoryName: string;
    nextDueDate: string;
    ownerUid?: string;
    ownerName: string;
    ownerEmail?: string;
    isTaxDeductible: boolean;
    isActive: boolean;
    notes: string;
    createdByUid?: string;
  }>;
}

