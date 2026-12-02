import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type {
  Category,
  CategoryKind,
  CurrencyCode,
  GenericFinanceBackup,
  HouseholdCollaborator,
  HouseholdMember,
  HouseholdNotification,
  HouseholdPushSubscription,
  RecurringFrequency,
  RecurringObligation,
  Transaction,
  TransactionPayment,
  TransactionScope,
  TransactionType,
  UserProfile,
} from '../types';
import {
  computeCollaboratorDocId,
  normalizeEmail,
  resolveTransactionPayer,
} from '../utils/backup';
import {
  addFrequency,
  formatMoney,
  getTransactionBalance,
  STARTER_CATEGORIES,
} from '../utils/finance';

function clampStr(val: string | undefined | null, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function sanitizeUidForRule(val: string | undefined | null, fallback: string): string {
  const cleaned = (val ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned || fallback;
}

export function sanitizeTransactionPayments(
  payments: TransactionPayment[] | undefined | null,
  fallbackDate: string,
  fallbackUid: string,
  fallbackName: string
): TransactionPayment[] {
  if (!Array.isArray(payments) || payments.length === 0) return [];
  const safeFallbackDate = /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)
    ? fallbackDate
    : new Date().toISOString().slice(0, 10);
  const safeFallbackUid = sanitizeUidForRule(fallbackUid, 'partner');
  const safeFallbackName = clampStr(fallbackName, 60) || 'Partner';

  const result: TransactionPayment[] = [];
  for (let i = 0; i < payments.length && result.length < 12; i++) {
    const p = payments[i];
    if (!p) continue;
    const rawAmt = Number(p.amount);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) continue;
    const amount = Math.min(1000000000, Math.max(0.01, Math.round(rawAmt * 100) / 100));
    const date =
      typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date.trim())
        ? p.date.trim()
        : safeFallbackDate;
    const id = sanitizeUidForRule(p.id, generateId(`pay${i + 1}`));
    const paidByUid = sanitizeUidForRule(p.paidByUid, safeFallbackUid);
    const paidByName = clampStr(p.paidByName, 60) || safeFallbackName;
    const label = clampStr(p.label, 40);
    const note = clampStr(p.note, 200);

    const entry: TransactionPayment = {
      id,
      amount,
      date,
      paidByUid,
      paidByName,
    };
    if (label) entry.label = label;
    if (note) entry.note = note;
    result.push(entry);
  }
  return result;
}

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'ML';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

let activeClientPushEndpoint: string | null = null;
let cachedHouseholdPushSubs: HouseholdPushSubscription[] = [];

export function setActiveClientPushEndpoint(endpoint: string | null): void {
  activeClientPushEndpoint = endpoint;
}

export function setHouseholdPushSubscriptionsCache(subs: HouseholdPushSubscription[]): void {
  cachedHouseholdPushSubs = subs;
}

export function computePushSubDocId(endpoint: string): string {
  // Deterministic 64-bit FNV-1a-style pair hash -> valid Firestore ID matching ^[a-zA-Z0-9_-]+$
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < endpoint.length; i++) {
    const ch = endpoint.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `sub_${h1.toString(36)}_${h2.toString(36)}`;
}

export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Proceed without token if unavailable
  }
  return headers;
}

export async function saveHouseholdPushSubscription(
  householdId: string,
  uid: string,
  subscription: PushSubscriptionJSON,
  deviceLabel: string
): Promise<{ ok: boolean; permissionDenied?: boolean }> {
  const endpoint = subscription.endpoint || '';
  const p256dh = subscription.keys?.p256dh || '';
  const authKey = subscription.keys?.auth || '';
  if (!endpoint || !p256dh || !authKey) {
    return { ok: false };
  }

  const subId = computePushSubDocId(endpoint);
  try {
    await setDoc(doc(db, 'households', householdId, 'pushSubscriptions', subId), {
      uid,
      endpoint: clampStr(endpoint, 2048),
      p256dh: clampStr(p256dh, 256),
      auth: clampStr(authKey, 128),
      deviceLabel: clampStr(deviceLabel, 80) || 'Web Device',
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code || '';
    if (code === 'permission-denied' || msg.toLowerCase().includes('missing or insufficient permissions')) {
      return { ok: false, permissionDenied: true };
    }
    console.warn('[MoneyLedger Push] Failed persisting subscription to Firestore:', err);
    return { ok: false };
  }
}

export async function deleteHouseholdPushSubscription(
  householdId: string,
  subId: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'households', householdId, 'pushSubscriptions', subId));
  } catch {
    // Best-effort cleanup
  }
}

export async function dispatchBackendPush(payload: {
  householdId: string;
  senderUid: string;
  title: string;
  body: string;
  tag?: string;
  data?: Record<string, unknown>;
}): Promise<{ sent: number; failed: number; totalTargets: number; reason?: string }> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return { sent: 0, failed: 0, totalTargets: 0, reason: 'unavailable' };
  }
  try {
    const headers = await getFirebaseAuthHeaders();
    const subscriptions = cachedHouseholdPushSubs.map((s) => ({
      uid: s.uid,
      subscription: {
        endpoint: s.endpoint,
        keys: {
          p256dh: s.p256dh,
          auth: s.auth,
        },
      },
    }));

    const res = await fetch('/api/push/notify', {
      method: 'POST',
      headers,
      keepalive: true,
      body: JSON.stringify({
        ...payload,
        senderEndpoint: activeClientPushEndpoint,
        subscriptions,
      }),
    });

    if (!res.ok) {
      return { sent: 0, failed: 0, totalTargets: 0, reason: `HTTP ${res.status}` };
    }

    const result = (await res.json()) as {
      sent?: number;
      failed?: number;
      totalTargets?: number;
      deadEndpoints?: string[];
      reason?: string;
    };

    if (Array.isArray(result.deadEndpoints) && result.deadEndpoints.length > 0) {
      for (const deadEndpoint of result.deadEndpoints) {
        void deleteHouseholdPushSubscription(payload.householdId, computePushSubDocId(deadEndpoint));
      }
    }

    return {
      sent: result.sent ?? 0,
      failed: result.failed ?? 0,
      totalTargets: result.totalTargets ?? 0,
      reason: result.reason,
    };
  } catch {
    return { sent: 0, failed: 0, totalTargets: 0, reason: 'network_error' };
  }
}

export async function sendPartnerTestPush(
  householdId: string,
  senderUid: string,
  senderName: string
): Promise<{ sent: number; failed: number; totalTargets: number; reason?: string }> {
  const safeName = clampStr(senderName, 60) || 'Partner';
  return dispatchBackendPush({
    householdId,
    senderUid,
    title: `MoneyLedger Ping from ${safeName}`,
    body: 'Real-time lock-screen alerts are synced across your household devices!',
    tag: `ml-partner-test-${Date.now()}`,
    data: { url: '/' },
  });
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }

    const profile: UserProfile = {
      uid: user.uid,
      displayName: clampStr(user.displayName || user.email?.split('@')[0] || 'Partner', 60) || 'Partner',
      email: clampStr(user.email, 160),
      photoURL: clampStr(user.photoURL, 500),
      activeHouseholdId: '',
      currency: 'INR',
      notificationsEnabled: true,
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profile);
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<Pick<UserProfile, 'currency' | 'notificationsEnabled' | 'activeHouseholdId' | 'displayName'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.currency) payload.currency = updates.currency;
    if (typeof updates.notificationsEnabled === 'boolean') {
      payload.notificationsEnabled = updates.notificationsEnabled;
    }
    if (typeof updates.activeHouseholdId === 'string') {
      payload.activeHouseholdId = updates.activeHouseholdId;
    }
    if (updates.displayName) {
      payload.displayName = clampStr(updates.displayName, 60);
    }
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

function isValidFirestoreId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

function mergeKnownHouseholdIds(existing: string[] | undefined, nextId: string): string[] {
  const cleanNext = isValidFirestoreId(nextId) ? nextId : '';
  const list = Array.isArray(existing) ? existing.filter((id) => isValidFirestoreId(id)) : [];
  const deduped = cleanNext ? [cleanNext, ...list.filter((id) => id !== cleanNext)] : list;
  return deduped.slice(0, 10);
}

export async function ensureKnownHouseholdId(
  uid: string,
  householdId: string,
  existingKnownIds?: string[]
): Promise<string[]> {
  if (!isValidFirestoreId(householdId)) return existingKnownIds || [];
  let baseIds = existingKnownIds;
  if (!baseIds) {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (snap.exists()) {
        baseIds = (snap.data() as UserProfile).knownHouseholdIds;
      }
    } catch {
      baseIds = [];
    }
  }
  const nextKnown = mergeKnownHouseholdIds(baseIds, householdId);
  const alreadyPresent =
    Array.isArray(baseIds) && baseIds.length > 0 && baseIds[0] === householdId;
  if (!alreadyPresent) {
    try {
      await updateDoc(doc(db, 'users', uid), {
        knownHouseholdIds: nextKnown,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Best-effort tracking
    }
  }
  return nextKnown;
}

export async function recoverActiveHouseholdForUser(
  uid: string,
  knownIds?: string[]
): Promise<string> {
  const candidates = Array.isArray(knownIds)
    ? Array.from(new Set(knownIds.filter((id) => isValidFirestoreId(id))))
    : [];
  for (const hhId of candidates) {
    try {
      const memberSnap = await getDoc(doc(db, 'households', hhId, 'members', uid));
      if (!memberSnap.exists()) continue;
      const hhSnap = await getDoc(doc(db, 'households', hhId));
      if (!hhSnap.exists()) continue;
      await updateDoc(doc(db, 'users', uid), {
        activeHouseholdId: hhId,
        knownHouseholdIds: mergeKnownHouseholdIds(candidates, hhId),
        updatedAt: serverTimestamp(),
      });
      return hhId;
    } catch {
      // Probe next known household ID
    }
  }
  return '';
}

export async function createHouseholdWorkspace(
  user: User,
  householdName: string,
  _currency: CurrencyCode = 'INR',
  initialBankBalance: number = 0
): Promise<string> {
  const currency: CurrencyCode = 'INR';
  const householdId = generateId('hh');
  const inviteCode = generateInviteCode();
  const safeName = clampStr(householdName, 80) || 'Family Ledger';
  const displayName = clampStr(user.displayName || user.email?.split('@')[0] || 'Partner', 60);
  const cleanEmail = normalizeEmail(user.email);
  const safeBalance = Number.isFinite(initialBankBalance) ? initialBankBalance : 0;

  let existingKnownIds: string[] = [];
  try {
    const userSnap = await getDoc(doc(db, 'users', user.uid));
    if (userSnap.exists()) {
      existingKnownIds = (userSnap.data() as UserProfile).knownHouseholdIds || [];
    }
  } catch {
    existingKnownIds = [];
  }

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'households', householdId), {
      name: safeName,
      inviteCode,
      currency,
      ownerId: user.uid,
      bankBalance: safeBalance,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'householdInvites', inviteCode), {
      inviteCode,
      householdId,
      householdName: safeName,
      ownerId: user.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'households', householdId, 'members', user.uid), {
      uid: user.uid,
      displayName,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      photoURL: clampStr(user.photoURL, 500),
      role: 'owner',
      joinedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'users', user.uid), {
      activeHouseholdId: householdId,
      knownHouseholdIds: mergeKnownHouseholdIds(existingKnownIds, householdId),
      currency,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}`);
  }

  // Seed starter categories in a second batch after member doc exists
  try {
    const catBatch = writeBatch(db);
    for (const starter of STARTER_CATEGORIES) {
      const catId = generateId('cat');
      catBatch.set(doc(db, 'households', householdId, 'categories', catId), {
        name: starter.name,
        kind: starter.kind,
        color: starter.color,
        icon: starter.icon,
        budgetLimit: starter.budgetLimit,
        splitRatio: starter.splitRatio,
        isTaxDeductibleDefault: starter.isTaxDeductibleDefault,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await catBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `households/${householdId}/categories`);
  }

  return householdId;
}

export async function relinkCollaboratorToUser(
  householdId: string,
  userUid: string,
  userDisplayName: string,
  userEmail?: string | null,
  userPhotoURL?: string | null
): Promise<number> {
  const cleanName = clampStr(userDisplayName, 60) || 'Partner';
  const normEmail = normalizeEmail(userEmail);
  const lowerName = cleanName.toLowerCase();

  try {
    const collabSnap = await getDocs(collection(db, 'households', householdId, 'collaborators'));
    if (collabSnap.empty) return 0;

    const matchingCollabs: HouseholdCollaborator[] = [];
    for (const d of collabSnap.docs) {
      const c = { id: d.id, ...(d.data() as Omit<HouseholdCollaborator, 'id'>) };
      if (c.linkedUid && c.linkedUid !== userUid) continue;
      const cEmail = normalizeEmail(c.email);
      const emailMatches = Boolean(normEmail && cEmail && cEmail === normEmail);
      const uidMatches = c.originalUid === userUid;
      const nameMatches = c.displayName.trim().toLowerCase() === lowerName;
      if (emailMatches || uidMatches || nameMatches) {
        matchingCollabs.push(c);
      }
    }

    if (matchingCollabs.length === 0) return 0;

    const matchUids = new Set<string>();
    const matchNames = new Set<string>([lowerName]);
    const batch = writeBatch(db);
    let opCount = 0;

    for (const c of matchingCollabs) {
      matchUids.add(c.id);
      if (c.originalUid) matchUids.add(c.originalUid);
      if (c.email) matchUids.add(computeCollaboratorDocId(c.email, c.displayName));
      matchNames.add(c.displayName.trim().toLowerCase());

      if (c.linkedUid !== userUid) {
        const updatePayload: Record<string, unknown> = {
          linkedUid: userUid,
          updatedAt: serverTimestamp(),
        };
        if (normEmail && !c.email) updatePayload.email = normEmail;
        if (userPhotoURL && !c.photoURL) updatePayload.photoURL = clampStr(userPhotoURL, 500);
        batch.update(doc(db, 'households', householdId, 'collaborators', c.id), updatePayload);
        opCount++;
      }
    }

    // Relink shared transactions & recurring rules owned by those collaborator IDs to the live user UID
    const [txSnap, recSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'households', householdId, 'transactions'), where('scope', '==', 'shared'))
      ),
      getDocs(
        query(collection(db, 'households', householdId, 'recurring'), where('scope', '==', 'shared'))
      ),
    ]);

    let relinkedEntries = 0;
    for (const d of txSnap.docs) {
      const tx = d.data() as Omit<Transaction, 'id'>;
      const byUid = matchUids.has(tx.paidByUid);
      const byNameAndPlaceholder =
        tx.paidByUid.startsWith('collab_') && matchNames.has((tx.paidByName || '').trim().toLowerCase());
      const topNeedsRelink = (byUid || byNameAndPlaceholder) && tx.paidByUid !== userUid;

      let paymentsChanged = false;
      let nextPayments: TransactionPayment[] | undefined;
      if (Array.isArray(tx.payments) && tx.payments.length > 0) {
        nextPayments = tx.payments.map((p) => {
          const pByUid = matchUids.has(p.paidByUid);
          const pByNamePlaceholder =
            p.paidByUid.startsWith('collab_') &&
            matchNames.has((p.paidByName || '').trim().toLowerCase());
          if ((pByUid || pByNamePlaceholder) && p.paidByUid !== userUid) {
            paymentsChanged = true;
            return { ...p, paidByUid: userUid, paidByName: cleanName };
          }
          return p;
        });
      }

      if (topNeedsRelink || paymentsChanged) {
        const txUpdate: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (topNeedsRelink) {
          txUpdate.paidByUid = userUid;
          txUpdate.paidByName = cleanName;
        }
        if (paymentsChanged && nextPayments) {
          txUpdate.payments = sanitizeTransactionPayments(
            nextPayments,
            tx.date,
            topNeedsRelink ? userUid : tx.paidByUid,
            topNeedsRelink ? cleanName : tx.paidByName
          );
        }
        batch.update(d.ref, txUpdate);
        opCount++;
        relinkedEntries++;
      }
    }

    for (const d of recSnap.docs) {
      const rec = d.data() as Omit<RecurringObligation, 'id'>;
      const byUid = matchUids.has(rec.ownerUid);
      const byNameAndPlaceholder =
        rec.ownerUid.startsWith('collab_') && matchNames.has((rec.ownerName || '').trim().toLowerCase());
      if ((byUid || byNameAndPlaceholder) && rec.ownerUid !== userUid) {
        batch.update(d.ref, {
          ownerUid: userUid,
          ownerName: cleanName,
          updatedAt: serverTimestamp(),
        });
        opCount++;
        relinkedEntries++;
      }
    }

    if (opCount > 0) {
      await batch.commit();
    }
    return relinkedEntries;
  } catch (err) {
    console.warn('[MoneyLedger] Non-fatal error relinking collaborator entries:', err);
    return 0;
  }
}

export async function joinHouseholdByCode(user: User, rawCode: string): Promise<string> {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 6 || code.length > 12) {
    throw new Error('Please enter a valid 6 to 12 character household invite code.');
  }

  // Ensure the auth token is fresh (important on mobile PWAs resuming from background)
  await user.getIdToken(true).catch(() => {});

  const invitePath = `householdInvites/${code}`;
  let householdId = '';
  let householdName = '';

  try {
    const inviteSnap = await getDocFromServer(doc(db, 'householdInvites', code));
    if (!inviteSnap.exists()) {
      throw new Error('Invite code not found. Ask your partner to double-check the code in Settings.');
    }
    const inviteData = inviteSnap.data() as { householdId: string; householdName: string };
    householdId = inviteData.householdId;
    householdName = inviteData.householdName;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Invite code not found')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, invitePath);
  }

  const displayName =
    clampStr(user.displayName || user.email?.split('@')[0], 60) || 'Partner';
  const cleanEmail = normalizeEmail(user.email);
  const safePhoto = clampStr(user.photoURL, 500);
  const memberPath = `households/${householdId}/members/${user.uid}`;
  const memberRef = doc(db, 'households', householdId, 'members', user.uid);

  // Check if user is already a member (e.g., owner or already joined partner) so we never violate immutable role/joinedAt rules
  let alreadyMember = false;
  try {
    const existingMemberSnap = await getDocFromServer(memberRef);
    alreadyMember = existingMemberSnap.exists();
    if (alreadyMember) {
      await updateDoc(memberRef, {
        displayName,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        photoURL: safePhoto,
      }).catch(() => {});
    }
  } catch {
    alreadyMember = false;
  }

  if (!alreadyMember) {
    try {
      await setDoc(memberRef, {
        uid: user.uid,
        displayName,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        photoURL: safePhoto,
        role: 'partner',
        inviteCodeUsed: code,
        joinedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, memberPath);
    }
  }

  // Verify the parent household document actually exists (in case the invite was orphaned after deletion)
  try {
    const hhSnap = await getDocFromServer(doc(db, 'households', householdId));
    if (!hhSnap.exists()) {
      throw new Error(
        'This shared ledger no longer exists. Ask your partner for a current invite code.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('no longer exists')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, `households/${householdId}`);
  }

  // Safely update or create the user's profile doc with the active & known household IDs
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  try {
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const existingData = userSnap.data() as Partial<UserProfile>;
      const existingKnownIds = Array.isArray(existingData.knownHouseholdIds)
        ? existingData.knownHouseholdIds
        : [];
      const userUpdates: Record<string, unknown> = {
        activeHouseholdId: householdId,
        knownHouseholdIds: mergeKnownHouseholdIds(existingKnownIds, householdId),
        updatedAt: serverTimestamp(),
      };
      if (!existingData.displayName || typeof existingData.displayName !== 'string') {
        userUpdates.displayName = displayName;
      }
      if (
        !existingData.currency ||
        !['INR', 'USD', 'EUR', 'GBP'].includes(existingData.currency)
      ) {
        userUpdates.currency = 'INR';
      }
      if (typeof existingData.notificationsEnabled !== 'boolean') {
        userUpdates.notificationsEnabled = true;
      }
      if (existingData.email === null) {
        userUpdates.email = cleanEmail;
      }
      if (existingData.photoURL === null) {
        userUpdates.photoURL = safePhoto;
      }
      await updateDoc(userRef, userUpdates);
    } else {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email: cleanEmail,
        photoURL: safePhoto,
        activeHouseholdId: householdId,
        knownHouseholdIds: [householdId],
        currency: 'INR',
        notificationsEnabled: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  // Automatically relink any restored collaborator profile & shared entries matching this partner's email or name
  await relinkCollaboratorToUser(householdId, user.uid, displayName, cleanEmail, user.photoURL);

  if (!alreadyMember) {
    try {
      const notifId = generateId('notif');
      const notifTitle = 'Partner Joined Ledger';
      const notifMsg =
        clampStr(
          `${displayName} joined ${householdName} and is now syncing in real time.`,
          300
        ) || `${displayName} joined your shared ledger.`;
      await setDoc(doc(db, 'households', householdId, 'notifications', notifId), {
        kind: 'member_joined',
        title: notifTitle,
        message: notifMsg,
        fromUid: user.uid,
        fromName: displayName,
        readByUids: [user.uid],
        createdAt: serverTimestamp(),
      });

      void dispatchBackendPush({
        householdId,
        senderUid: user.uid,
        title: notifTitle,
        body: notifMsg,
        tag: notifId,
        data: { url: '/' },
      });
    } catch (err) {
      console.warn('[MoneyLedger] Non-fatal error sending join notification:', err);
    }
  }

  return householdId;
}

export async function saveHouseholdCollaborator(
  householdId: string,
  actorUid: string,
  input: {
    existingCollab?: HouseholdCollaborator | null;
    displayName: string;
    email?: string;
    role?: 'owner' | 'partner';
  }
): Promise<string> {
  const cleanName = clampStr(input.displayName, 60) || 'Partner';
  const cleanEmail = normalizeEmail(input.email);
  const existing = input.existingCollab;
  const collabId = existing?.id || computeCollaboratorDocId(cleanEmail, cleanName);
  const path = `households/${householdId}/collaborators/${collabId}`;

  try {
    if (existing) {
      const payload: Record<string, unknown> = {
        displayName: cleanName,
        role: input.role || existing.role || 'partner',
        updatedAt: serverTimestamp(),
      };
      if (cleanEmail) {
        payload.email = cleanEmail;
      }
      await updateDoc(doc(db, 'households', householdId, 'collaborators', collabId), payload);
    } else {
      const emailId = cleanEmail ? computeCollaboratorDocId(cleanEmail, cleanName) : collabId;
      await setDoc(doc(db, 'households', householdId, 'collaborators', collabId), {
        displayName: cleanName,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        role: input.role || 'partner',
        originalUid: emailId,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return collabId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeHouseholdCollaborator(
  householdId: string,
  collabId: string
): Promise<void> {
  const path = `households/${householdId}/collaborators/${collabId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'collaborators', collabId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function disconnectHouseholdMember(
  householdId: string,
  memberUid: string
): Promise<void> {
  const path = `households/${householdId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'members', memberUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function leaveHousehold(householdId: string, uid: string): Promise<void> {
  const path = `households/${householdId}/members/${uid}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'members', uid));
    await updateUserPreferences(uid, { activeHouseholdId: '' });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateHouseholdSettings(
  householdId: string,
  updates: { name?: string; currency?: CurrencyCode; bankBalance?: number }
): Promise<void> {
  const path = `households/${householdId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) payload.name = clampStr(updates.name, 80) || 'Family Ledger';
    if (updates.currency !== undefined) payload.currency = 'INR';
    if (updates.bankBalance !== undefined && Number.isFinite(updates.bankBalance)) {
      payload.bankBalance = updates.bankBalance;
    }
    await updateDoc(doc(db, 'households', householdId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createCategory(
  householdId: string,
  uid: string,
  input: {
    name: string;
    kind: CategoryKind;
    scope?: TransactionScope;
    color: string;
    icon: string;
    budgetLimit: number;
    splitRatio: number;
    isTaxDeductibleDefault: boolean;
    isActive?: boolean;
  }
): Promise<string> {
  const catId = generateId('cat');
  const path = `households/${householdId}/categories/${catId}`;
  try {
    const payload: Record<string, unknown> = {
      name: clampStr(input.name, 50) || 'Custom Book',
      kind: input.kind,
      color: /^#[0-9a-fA-F]{3,8}$/.test(input.color) ? input.color : '#0D9488',
      icon: clampStr(input.icon, 32) || 'tag',
      budgetLimit: Math.max(0, Number(input.budgetLimit) || 0),
      splitRatio: Math.min(100, Math.max(0, Number(input.splitRatio) || 50)),
      isTaxDeductibleDefault: Boolean(input.isTaxDeductibleDefault),
      isActive: input.isActive !== false,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.scope === 'shared' || input.scope === 'personal') {
      payload.scope = input.scope;
    }
    await setDoc(doc(db, 'households', householdId, 'categories', catId), payload);
    return catId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCategory(
  householdId: string,
  categoryId: string,
  updates: Partial<Pick<Category, 'name' | 'kind' | 'scope' | 'color' | 'icon' | 'budgetLimit' | 'splitRatio' | 'isTaxDeductibleDefault' | 'isActive'>>
): Promise<void> {
  const path = `households/${householdId}/categories/${categoryId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) payload.name = clampStr(updates.name, 50);
    if (updates.kind !== undefined) payload.kind = updates.kind;
    if (updates.scope === 'shared' || updates.scope === 'personal') payload.scope = updates.scope;
    if (updates.color !== undefined) payload.color = updates.color;
    if (updates.icon !== undefined) payload.icon = clampStr(updates.icon, 32);
    if (updates.budgetLimit !== undefined) payload.budgetLimit = Math.max(0, Number(updates.budgetLimit) || 0);
    if (updates.splitRatio !== undefined) payload.splitRatio = Math.min(100, Math.max(0, Number(updates.splitRatio) || 50));
    if (updates.isTaxDeductibleDefault !== undefined) payload.isTaxDeductibleDefault = updates.isTaxDeductibleDefault;
    if (updates.isActive !== undefined) payload.isActive = Boolean(updates.isActive);
    await updateDoc(doc(db, 'households', householdId, 'categories', categoryId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCategory(householdId: string, categoryId: string): Promise<void> {
  const path = `households/${householdId}/categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'categories', categoryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createTransaction(
  householdId: string,
  actorUid: string,
  actorName: string,
  currency: CurrencyCode,
  input: {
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
    categoryId: string;
    categoryName: string;
    date: string;
    paidByUid: string;
    paidByName: string;
    notes: string;
    isTaxDeductible: boolean;
    recurringId?: string;
    receiptSummary?: string;
    payments?: TransactionPayment[];
  }
): Promise<string> {
  const txId = generateId('tx');
  const path = `households/${householdId}/transactions/${txId}`;
  const sanitizedPayments = sanitizeTransactionPayments(
    input.payments,
    input.date,
    input.paidByUid,
    input.paidByName
  );
  const useMultiPayments = sanitizedPayments.length > 1;
  const rawInputAmount = Number(input.amount);
  const rawTotal = Number(input.totalAmount);
  const isZeroAdvanceBooking =
    !useMultiPayments &&
    Number.isFinite(rawInputAmount) &&
    rawInputAmount === 0 &&
    Number.isFinite(rawTotal) &&
    rawTotal > 0 &&
    rawTotal <= 1000000000;
  const computedAmount = useMultiPayments
    ? Math.round(sanitizedPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100
    : isZeroAdvanceBooking
      ? 0
      : Math.max(0.01, rawInputAmount || 0);
  const safeAmount = isZeroAdvanceBooking
    ? 0
    : Math.min(1000000000, Math.max(0.01, computedAmount));
  const primaryPaidByUid = useMultiPayments ? sanitizedPayments[0].paidByUid : input.paidByUid;
  const primaryPaidByName = useMultiPayments
    ? sanitizedPayments[0].paidByName
    : clampStr(input.paidByName, 60) || 'Partner';
  const primaryDate = useMultiPayments
    ? sanitizedPayments.reduce((earliest, p) => (p.date < earliest ? p.date : earliest), sanitizedPayments[0].date)
    : input.date;

  const safeTitle = clampStr(input.title, 100) || 'Untitled Entry';
  const hasAdvanceBalance =
    Number.isFinite(rawTotal) && rawTotal > safeAmount && rawTotal <= 1000000000;
  const safeTotal = hasAdvanceBalance ? Math.round(rawTotal * 100) / 100 : undefined;
  const safeDueDate =
    hasAdvanceBalance &&
    typeof input.balanceDueDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(input.balanceDueDate.trim())
      ? input.balanceDueDate.trim()
      : undefined;

  try {
    const payload: Record<string, unknown> = {
      title: safeTitle,
      amount: safeAmount,
      type: input.type,
      scope: input.scope,
      categoryId: input.categoryId,
      categoryName: clampStr(input.categoryName, 50) || 'General',
      date: primaryDate,
      paidByUid: primaryPaidByUid,
      paidByName: primaryPaidByName,
      notes: clampStr(input.notes, 400),
      isTaxDeductible: Boolean(input.isTaxDeductible),
      createdByUid: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (useMultiPayments) {
      payload.payments = sanitizedPayments;
    }
    if (safeTotal !== undefined) {
      payload.totalAmount = safeTotal;
    }
    if (safeDueDate) {
      payload.balanceDueDate = safeDueDate;
    }
    const rawAddl = Number(input.additionalAmount);
    if (Number.isFinite(rawAddl) && rawAddl > 0 && rawAddl <= 1000000000) {
      payload.additionalAmount = Math.round(rawAddl * 100) / 100;
      const safeAddlNote = clampStr(input.additionalNote, 120);
      if (safeAddlNote) payload.additionalNote = safeAddlNote;
    }
    const rawTip = Number(input.tipAmount);
    if (Number.isFinite(rawTip) && rawTip > 0 && rawTip <= 1000000000) {
      payload.tipAmount = Math.round(rawTip * 100) / 100;
      const safeTipNote = clampStr(input.tipNote, 120);
      if (safeTipNote) payload.tipNote = safeTipNote;
    }
    if (input.recurringId) {
      payload.recurringId = clampStr(input.recurringId, 128);
    }
    if (input.receiptSummary) {
      payload.receiptSummary = clampStr(input.receiptSummary, 300);
    }

    await setDoc(doc(db, 'households', householdId, 'transactions', txId), payload);

    // Emit real-time activity notification & push alert ONLY for shared household transactions
    if (input.scope === 'shared') {
      const notifId = generateId('notif');
      const safeActor = clampStr(actorName, 60) || 'Partner';
      const notifTitle = `${safeActor} added ${safeTitle}`;
      const balanceRemaining = safeTotal !== undefined ? Math.round((safeTotal - safeAmount) * 100) / 100 : 0;
      const notifMsg =
        isZeroAdvanceBooking && safeTotal !== undefined
          ? `${formatMoney(safeTotal, currency)} booked (₹0 advance${safeDueDate ? `, due ${safeDueDate}` : ''}) in ${clampStr(input.categoryName, 50)}`
          : balanceRemaining > 0
            ? `${formatMoney(safeAmount, currency)} advance of ${formatMoney(safeTotal!, currency)} (${formatMoney(balanceRemaining, currency)} balance) in ${clampStr(input.categoryName, 50)}`
            : useMultiPayments
              ? `${formatMoney(safeAmount, currency)} split across ${sanitizedPayments.length} payments in ${clampStr(input.categoryName, 50)}`
              : `${formatMoney(safeAmount, currency)} in ${clampStr(input.categoryName, 50)}`;
      await setDoc(doc(db, 'households', householdId, 'notifications', notifId), {
        kind: 'transaction_added',
        title: notifTitle,
        message: notifMsg,
        fromUid: actorUid,
        fromName: safeActor,
        targetCategoryId: input.categoryId,
        targetAmount: safeAmount > 0 ? safeAmount : (safeTotal ?? 0),
        readByUids: [actorUid],
        createdAt: serverTimestamp(),
      });

      // Send backend Web Push so partner device is alerted even when locked / screen is off
      void dispatchBackendPush({
        householdId,
        senderUid: actorUid,
        title: notifTitle,
        body: notifMsg,
        tag: notifId,
        data: { url: '/', categoryId: input.categoryId, scope: input.scope },
      });
    }

    return txId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTransaction(
  householdId: string,
  txId: string,
  updates: Partial<
    Pick<
      Transaction,
      'title' | 'amount' | 'type' | 'scope' | 'categoryId' | 'categoryName' | 'date' | 'paidByUid' | 'paidByName' | 'notes' | 'isTaxDeductible' | 'receiptSummary'
    >
  > & {
    totalAmount?: number | null;
    balanceDueDate?: string | null;
    additionalAmount?: number | null;
    additionalNote?: string | null;
    tipAmount?: number | null;
    tipNote?: string | null;
    payments?: TransactionPayment[] | null;
  }
): Promise<void> {
  const path = `households/${householdId}/transactions/${txId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) payload.title = clampStr(updates.title, 100);
    if (updates.amount !== undefined) {
      const rawUpdAmt = Number(updates.amount);
      const allowsZero =
        Number.isFinite(rawUpdAmt) &&
        rawUpdAmt === 0 &&
        typeof updates.totalAmount === 'number' &&
        updates.totalAmount > 0;
      payload.amount = allowsZero ? 0 : Math.max(0.01, rawUpdAmt || 0.01);
    }
    if (updates.totalAmount !== undefined) {
      if (updates.totalAmount === null || updates.totalAmount <= 0) {
        payload.totalAmount = deleteField();
      } else {
        payload.totalAmount = Math.min(1000000000, Math.round(Number(updates.totalAmount) * 100) / 100);
      }
    }
    if (updates.balanceDueDate !== undefined) {
      if (
        updates.balanceDueDate === null ||
        !/^\d{4}-\d{2}-\d{2}$/.test(updates.balanceDueDate.trim())
      ) {
        payload.balanceDueDate = deleteField();
      } else {
        payload.balanceDueDate = updates.balanceDueDate.trim();
      }
    }
    if (updates.additionalAmount !== undefined) {
      if (updates.additionalAmount === null || !Number.isFinite(Number(updates.additionalAmount)) || Number(updates.additionalAmount) <= 0) {
        payload.additionalAmount = deleteField();
        payload.additionalNote = deleteField();
      } else {
        payload.additionalAmount = Math.min(1000000000, Math.round(Number(updates.additionalAmount) * 100) / 100);
      }
    }
    if (updates.additionalNote !== undefined && payload.additionalNote === undefined) {
      const cleaned = updates.additionalNote === null ? '' : clampStr(updates.additionalNote, 120);
      payload.additionalNote = cleaned ? cleaned : deleteField();
    }
    if (updates.tipAmount !== undefined) {
      if (updates.tipAmount === null || !Number.isFinite(Number(updates.tipAmount)) || Number(updates.tipAmount) <= 0) {
        payload.tipAmount = deleteField();
        payload.tipNote = deleteField();
      } else {
        payload.tipAmount = Math.min(1000000000, Math.round(Number(updates.tipAmount) * 100) / 100);
      }
    }
    if (updates.tipNote !== undefined && payload.tipNote === undefined) {
      const cleaned = updates.tipNote === null ? '' : clampStr(updates.tipNote, 120);
      payload.tipNote = cleaned ? cleaned : deleteField();
    }
    if (updates.payments !== undefined) {
      if (updates.payments === null || updates.payments.length <= 1) {
        payload.payments = deleteField();
      } else {
        const sanitized = sanitizeTransactionPayments(
          updates.payments,
          updates.date || new Date().toISOString().slice(0, 10),
          updates.paidByUid || updates.payments[0]?.paidByUid || 'partner',
          updates.paidByName || updates.payments[0]?.paidByName || 'Partner'
        );
        if (sanitized.length > 1) {
          payload.payments = sanitized;
        } else {
          payload.payments = deleteField();
        }
      }
    }
    if (updates.type !== undefined) payload.type = updates.type;
    if (updates.scope !== undefined) payload.scope = updates.scope;
    if (updates.categoryId !== undefined) payload.categoryId = updates.categoryId;
    if (updates.categoryName !== undefined) payload.categoryName = clampStr(updates.categoryName, 50);
    if (updates.date !== undefined) payload.date = updates.date;
    if (updates.paidByUid !== undefined) payload.paidByUid = updates.paidByUid;
    if (updates.paidByName !== undefined) payload.paidByName = clampStr(updates.paidByName, 60);
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, 400);
    if (updates.isTaxDeductible !== undefined) payload.isTaxDeductible = updates.isTaxDeductible;
    if (updates.receiptSummary !== undefined) payload.receiptSummary = clampStr(updates.receiptSummary, 300);

    await updateDoc(doc(db, 'households', householdId, 'transactions', txId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordBalancePayment(
  householdId: string,
  actorUid: string,
  actorName: string,
  currency: CurrencyCode,
  origTx: Transaction,
  payment: {
    amount: number;
    date: string;
    paidByUid: string;
    paidByName: string;
    notes?: string;
    extraAmount?: number;
    extraNote?: string;
    tipAmount?: number;
    tipNote?: string;
  }
): Promise<{ isFinal: boolean; paidAmount: number; remainingAfter: number }> {
  const deltaExtra =
    Number.isFinite(Number(payment.extraAmount)) && Number(payment.extraAmount) > 0
      ? Math.round(Number(payment.extraAmount) * 100) / 100
      : 0;
  const deltaTip =
    Number.isFinite(Number(payment.tipAmount)) && Number(payment.tipAmount) > 0
      ? Math.round(Number(payment.tipAmount) * 100) / 100
      : 0;
  const addedBill = Math.round((deltaExtra + deltaTip) * 100) / 100;

  const baseTotal = origTx.totalAmount && origTx.totalAmount > 0 ? origTx.totalAmount : origTx.amount;
  const effectiveTotal = Math.min(1000000000, Math.round((baseTotal + addedBill) * 100) / 100);
  const currentPending = Math.max(0, Math.round((effectiveTotal - origTx.amount) * 100) / 100);
  const safePay = Math.max(
    0.01,
    Math.min(currentPending || origTx.amount, Math.round(Number(payment.amount) * 100) / 100)
  );
  const isFinal = currentPending <= 0 || safePay >= currentPending;
  const remainingAfter = isFinal ? 0 : Math.round((currentPending - safePay) * 100) / 100;
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(payment.date)
    ? payment.date
    : new Date().toISOString().slice(0, 10);
  const safePayerName = clampStr(payment.paidByName, 60) || 'Partner';

  // Seed payment history from the existing advance if > 0; for ₹0-advance bookings start clean
  const wasZeroAdvance = origTx.amount <= 0 && (!Array.isArray(origTx.payments) || origTx.payments.length === 0);
  const existingPayments: TransactionPayment[] =
    Array.isArray(origTx.payments) && origTx.payments.length > 0
      ? sanitizeTransactionPayments(origTx.payments, origTx.date, origTx.paidByUid, origTx.paidByName)
      : wasZeroAdvance
        ? []
        : sanitizeTransactionPayments(
            [
              {
                id: generateId('pay'),
                amount: origTx.amount,
                date: origTx.date,
                paidByUid: origTx.paidByUid,
                paidByName: origTx.paidByName,
                label: 'Advance',
              },
            ],
            origTx.date,
            origTx.paidByUid,
            origTx.paidByName
          );

  const noteBits: string[] = [];
  if (payment.notes?.trim()) noteBits.push(payment.notes.trim());
  if (deltaExtra > 0) {
    noteBits.push(`+${formatMoney(deltaExtra, currency)} extra${payment.extraNote?.trim() ? ` (${payment.extraNote.trim()})` : ''}`);
  }
  if (deltaTip > 0) {
    noteBits.push(`+${formatMoney(deltaTip, currency)} tip${payment.tipNote?.trim() ? ` (${payment.tipNote.trim()})` : ''}`);
  }
  const combinedTrancheNote = clampStr(noteBits.join(' · '), 200);

  const newTranche: TransactionPayment = {
    id: generateId('pay'),
    amount: safePay,
    date: safeDate,
    paidByUid: sanitizeUidForRule(payment.paidByUid, origTx.paidByUid),
    paidByName: safePayerName,
    label: wasZeroAdvance ? (isFinal ? 'Full Payment' : 'Advance') : isFinal ? 'Final Balance' : 'Installment',
    ...(combinedTrancheNote ? { note: combinedTrancheNote } : {}),
  };

  const basePay = Math.max(0, Math.round((safePay - addedBill) * 100) / 100);
  const extraTrancheLabel =
    deltaTip > 0 && deltaExtra > 0
      ? 'Extra + Tip'
      : deltaTip > 0
        ? 'Tip'
        : 'Additional Charge';
  const extraTrancheNote = clampStr(
    [payment.extraNote?.trim(), payment.tipNote?.trim()].filter(Boolean).join(' · '),
    200
  );
  const canSplitExtraTranche =
    addedBill > 0 && basePay > 0 && existingPayments.length <= 10;

  let nextPayments: TransactionPayment[];
  if (canSplitExtraTranche) {
    const baseTranche: TransactionPayment = {
      id: generateId('pay'),
      amount: basePay,
      date: safeDate,
      paidByUid: sanitizeUidForRule(payment.paidByUid, origTx.paidByUid),
      paidByName: safePayerName,
      label: wasZeroAdvance ? (isFinal ? 'Full Payment' : 'Advance') : isFinal ? 'Final Balance' : 'Installment',
      ...(payment.notes?.trim() ? { note: clampStr(payment.notes.trim(), 200) } : {}),
    };
    const extraTranche: TransactionPayment = {
      id: generateId('pay'),
      amount: addedBill,
      date: safeDate,
      paidByUid: sanitizeUidForRule(payment.paidByUid, origTx.paidByUid),
      paidByName: safePayerName,
      label: extraTrancheLabel,
      ...(extraTrancheNote ? { note: extraTrancheNote } : {}),
    };
    nextPayments = [...existingPayments, baseTranche, extraTranche];
  } else if (existingPayments.length >= 12) {
    const last = existingPayments[existingPayments.length - 1];
    if (last.paidByUid === newTranche.paidByUid && last.date === newTranche.date) {
      nextPayments = [
        ...existingPayments.slice(0, -1),
        {
          ...last,
          amount: Math.round((last.amount + safePay) * 100) / 100,
          label: isFinal ? 'Final Balance' : last.label,
        },
      ];
    } else {
      throw new Error('Maximum 12 payment tranches per entry reached. Please edit existing payments.');
    }
  } else {
    nextPayments = [...existingPayments, newTranche];
  }

  const newPaidTotal =
    Math.round(nextPayments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
  const preservedTotal = Math.max(effectiveTotal, newPaidTotal);

  const nextAdditional = Math.round(((origTx.additionalAmount || 0) + deltaExtra) * 100) / 100;
  const nextAdditionalNote = deltaExtra > 0
    ? clampStr(
        [origTx.additionalNote, payment.extraNote?.trim()].filter(Boolean).join(', '),
        120
      )
    : origTx.additionalNote;
  const nextTip = Math.round(((origTx.tipAmount || 0) + deltaTip) * 100) / 100;
  const nextTipNote = deltaTip > 0
    ? clampStr(
        [origTx.tipNote, payment.tipNote?.trim()].filter(Boolean).join(', '),
        120
      )
    : origTx.tipNote;

  await updateTransaction(householdId, origTx.id, {
    amount: newPaidTotal,
    totalAmount: preservedTotal,
    ...(deltaExtra > 0 ? { additionalAmount: nextAdditional, ...(nextAdditionalNote ? { additionalNote: nextAdditionalNote } : {}) } : {}),
    ...(deltaTip > 0 ? { tipAmount: nextTip, ...(nextTipNote ? { tipNote: nextTipNote } : {}) } : {}),
    ...(wasZeroAdvance
      ? {
          date: safeDate,
          paidByUid: newTranche.paidByUid,
          paidByName: newTranche.paidByName,
        }
      : {}),
    ...(isFinal ? { balanceDueDate: null } : {}),
    payments: nextPayments.length > 1 ? nextPayments : null,
  });

  // Notify partner on shared household balance settlement
  if (origTx.scope === 'shared') {
    const notifId = generateId('notif');
    const safeActor = clampStr(actorName, 60) || 'Partner';
    const notifTitle = `${safeActor} recorded ${isFinal ? 'final balance' : 'installment'} for ${clampStr(origTx.title, 70)}`;
    const notifMsg = `${safePayerName} paid ${formatMoney(safePay, currency)} (${
      isFinal ? 'fully settled' : `${formatMoney(remainingAfter, currency)} still pending`
    }) in ${clampStr(origTx.categoryName, 50)}`;

    try {
      await setDoc(doc(db, 'households', householdId, 'notifications', notifId), {
        kind: 'transaction_added',
        title: notifTitle,
        message: notifMsg,
        fromUid: actorUid,
        fromName: safeActor,
        targetCategoryId: origTx.categoryId,
        targetAmount: safePay,
        readByUids: [actorUid],
        createdAt: serverTimestamp(),
      });

      void dispatchBackendPush({
        householdId,
        senderUid: actorUid,
        title: notifTitle,
        body: notifMsg,
        tag: notifId,
        data: { url: '/', categoryId: origTx.categoryId, scope: origTx.scope },
      });
    } catch (err) {
      console.warn('[MoneyLedger] Non-fatal notification error after balance payment:', err);
    }
  }

  return { isFinal, paidAmount: safePay, remainingAfter };
}

export async function addExtraOrTipToTransaction(
  householdId: string,
  actorUid: string,
  actorName: string,
  currency: CurrencyCode,
  origTx: Transaction,
  input: {
    additionalAmount?: number;
    additionalNote?: string;
    tipAmount?: number;
    tipNote?: string;
    paidNow: boolean;
    paidByUid: string;
    paidByName: string;
    date: string;
  }
): Promise<{ addedTotal: number; newTotalBill: number; newPending: number }> {
  const deltaAddl =
    Number.isFinite(Number(input.additionalAmount)) && Number(input.additionalAmount) > 0
      ? Math.round(Number(input.additionalAmount) * 100) / 100
      : 0;
  const deltaTip =
    Number.isFinite(Number(input.tipAmount)) && Number(input.tipAmount) > 0
      ? Math.round(Number(input.tipAmount) * 100) / 100
      : 0;
  const addedTotal = Math.round((deltaAddl + deltaTip) * 100) / 100;
  if (addedTotal <= 0) {
    throw new Error('Enter an additional amount or tip greater than ₹0.');
  }

  const baseTotal = origTx.totalAmount && origTx.totalAmount > 0 ? origTx.totalAmount : origTx.amount;
  const newTotalBill = Math.min(1000000000, Math.round((baseTotal + addedTotal) * 100) / 100);
  const nextAdditional = Math.round(((origTx.additionalAmount || 0) + deltaAddl) * 100) / 100;
  const nextAdditionalNote = deltaAddl > 0
    ? clampStr([origTx.additionalNote, input.additionalNote?.trim()].filter(Boolean).join(', '), 120)
    : origTx.additionalNote;
  const nextTip = Math.round(((origTx.tipAmount || 0) + deltaTip) * 100) / 100;
  const nextTipNote = deltaTip > 0
    ? clampStr([origTx.tipNote, input.tipNote?.trim()].filter(Boolean).join(', '), 120)
    : origTx.tipNote;

  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(input.date)
    ? input.date
    : new Date().toISOString().slice(0, 10);
  const safePayerName = clampStr(input.paidByName, 60) || 'Partner';
  const safePayerUid = sanitizeUidForRule(input.paidByUid, origTx.paidByUid);

  if (!input.paidNow) {
    // Increase total bill so pending balance increases immediately
    await updateTransaction(householdId, origTx.id, {
      totalAmount: newTotalBill,
      ...(deltaAddl > 0 ? { additionalAmount: nextAdditional, ...(nextAdditionalNote ? { additionalNote: nextAdditionalNote } : {}) } : {}),
      ...(deltaTip > 0 ? { tipAmount: nextTip, ...(nextTipNote ? { tipNote: nextTipNote } : {}) } : {}),
    });
    const newPending = Math.max(0, Math.round((newTotalBill - origTx.amount) * 100) / 100);
    return { addedTotal, newTotalBill, newPending };
  }

  // Paid now: record a payment tranche for the added extra/tip
  const wasZeroAdvance = origTx.amount <= 0 && (!Array.isArray(origTx.payments) || origTx.payments.length === 0);
  const existingPayments: TransactionPayment[] =
    Array.isArray(origTx.payments) && origTx.payments.length > 0
      ? sanitizeTransactionPayments(origTx.payments, origTx.date, origTx.paidByUid, origTx.paidByName)
      : wasZeroAdvance
        ? []
        : sanitizeTransactionPayments(
            [
              {
                id: generateId('pay'),
                amount: origTx.amount,
                date: origTx.date,
                paidByUid: origTx.paidByUid,
                paidByName: origTx.paidByName,
                label: getTransactionBalance(origTx) > 0 ? 'Advance' : 'Base Payment',
              },
            ],
            origTx.date,
            origTx.paidByUid,
            origTx.paidByName
          );

  const label =
    deltaTip > 0 && deltaAddl > 0
      ? 'Extra + Tip'
      : deltaTip > 0
        ? 'Tip'
        : 'Additional Charge';
  const noteParts = [input.additionalNote?.trim(), input.tipNote?.trim()].filter(Boolean).join(' · ');

  const newTranche: TransactionPayment = {
    id: generateId('pay'),
    amount: addedTotal,
    date: safeDate,
    paidByUid: safePayerUid,
    paidByName: safePayerName,
    label,
    ...(noteParts ? { note: clampStr(noteParts, 200) } : {}),
  };

  let nextPayments: TransactionPayment[];
  if (existingPayments.length >= 12) {
    const last = existingPayments[existingPayments.length - 1];
    nextPayments = [
      ...existingPayments.slice(0, -1),
      { ...last, amount: Math.round((last.amount + addedTotal) * 100) / 100 },
    ];
  } else {
    nextPayments = [...existingPayments, newTranche];
  }

  const newPaidTotal = Math.round(nextPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
  const finalTotalBill = Math.max(newTotalBill, newPaidTotal);
  const newPending = Math.max(0, Math.round((finalTotalBill - newPaidTotal) * 100) / 100);

  await updateTransaction(householdId, origTx.id, {
    amount: newPaidTotal,
    ...(origTx.totalAmount || newPending > 0 ? { totalAmount: finalTotalBill } : {}),
    ...(deltaAddl > 0 ? { additionalAmount: nextAdditional, ...(nextAdditionalNote ? { additionalNote: nextAdditionalNote } : {}) } : {}),
    ...(deltaTip > 0 ? { tipAmount: nextTip, ...(nextTipNote ? { tipNote: nextTipNote } : {}) } : {}),
    ...(wasZeroAdvance
      ? {
          date: safeDate,
          paidByUid: safePayerUid,
          paidByName: safePayerName,
        }
      : {}),
    payments: nextPayments.length > 1 ? nextPayments : null,
  });

  if (origTx.scope === 'shared') {
    const notifId = generateId('notif');
    const safeActor = clampStr(actorName, 60) || 'Partner';
    const notifTitle = `${safeActor} added ${label.toLowerCase()} to ${clampStr(origTx.title, 70)}`;
    const notifMsg = `${safePayerName} paid +${formatMoney(addedTotal, currency)} (${noteParts || label}) in ${clampStr(origTx.categoryName, 50)}`;
    try {
      await setDoc(doc(db, 'households', householdId, 'notifications', notifId), {
        kind: 'transaction_added',
        title: notifTitle,
        message: notifMsg,
        fromUid: actorUid,
        fromName: safeActor,
        targetCategoryId: origTx.categoryId,
        targetAmount: addedTotal,
        readByUids: [actorUid],
        createdAt: serverTimestamp(),
      });
      void dispatchBackendPush({
        householdId,
        senderUid: actorUid,
        title: notifTitle,
        body: notifMsg,
        tag: notifId,
        data: { url: '/', categoryId: origTx.categoryId, scope: origTx.scope },
      });
    } catch {
      // Non-fatal
    }
  }

  return { addedTotal, newTotalBill: finalTotalBill, newPending };
}

export async function deleteTransaction(householdId: string, txId: string): Promise<void> {
  const path = `households/${householdId}/transactions/${txId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'transactions', txId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createRecurringObligation(
  householdId: string,
  actorUid: string,
  input: {
    title: string;
    amount: number;
    frequency: RecurringFrequency;
    type: 'expense' | 'savings' | 'fd';
    scope: TransactionScope;
    categoryId: string;
    categoryName: string;
    nextDueDate: string;
    ownerUid: string;
    ownerName: string;
    isTaxDeductible: boolean;
    notes: string;
  }
): Promise<string> {
  const recId = generateId('rec');
  const path = `households/${householdId}/recurring/${recId}`;
  try {
    await setDoc(doc(db, 'households', householdId, 'recurring', recId), {
      title: clampStr(input.title, 100) || 'Recurring Payment',
      amount: Math.max(0.01, Number(input.amount) || 0.01),
      frequency: input.frequency,
      type: input.type,
      scope: input.scope,
      categoryId: input.categoryId,
      categoryName: clampStr(input.categoryName, 50) || 'Recurring',
      nextDueDate: input.nextDueDate,
      ownerUid: input.ownerUid,
      ownerName: clampStr(input.ownerName, 60) || 'Partner',
      isTaxDeductible: Boolean(input.isTaxDeductible),
      isActive: true,
      notes: clampStr(input.notes, 300),
      createdByUid: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return recId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateRecurringObligation(
  householdId: string,
  recId: string,
  updates: Partial<
    Pick<
      RecurringObligation,
      'title' | 'amount' | 'frequency' | 'type' | 'scope' | 'categoryId' | 'categoryName' | 'nextDueDate' | 'ownerUid' | 'ownerName' | 'isTaxDeductible' | 'isActive' | 'notes'
    >
  >
): Promise<void> {
  const path = `households/${householdId}/recurring/${recId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) payload.title = clampStr(updates.title, 100);
    if (updates.amount !== undefined) payload.amount = Math.max(0.01, Number(updates.amount) || 0.01);
    if (updates.frequency !== undefined) payload.frequency = updates.frequency;
    if (updates.type !== undefined) payload.type = updates.type;
    if (updates.scope !== undefined) payload.scope = updates.scope;
    if (updates.categoryId !== undefined) payload.categoryId = updates.categoryId;
    if (updates.categoryName !== undefined) payload.categoryName = clampStr(updates.categoryName, 50);
    if (updates.nextDueDate !== undefined) payload.nextDueDate = updates.nextDueDate;
    if (updates.ownerUid !== undefined) payload.ownerUid = updates.ownerUid;
    if (updates.ownerName !== undefined) payload.ownerName = clampStr(updates.ownerName, 60);
    if (updates.isTaxDeductible !== undefined) payload.isTaxDeductible = updates.isTaxDeductible;
    if (updates.isActive !== undefined) payload.isActive = updates.isActive;
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, 300);

    await updateDoc(doc(db, 'households', householdId, 'recurring', recId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteRecurringObligation(householdId: string, recId: string): Promise<void> {
  const path = `households/${householdId}/recurring/${recId}`;
  try {
    await deleteDoc(doc(db, 'households', householdId, 'recurring', recId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function markRecurringPaid(
  householdId: string,
  actorUid: string,
  actorName: string,
  currency: CurrencyCode,
  rec: RecurringObligation,
  paidDate: string
): Promise<void> {
  await createTransaction(householdId, actorUid, actorName, currency, {
    title: rec.title,
    amount: rec.amount,
    type: rec.type,
    scope: rec.scope,
    categoryId: rec.categoryId,
    categoryName: rec.categoryName,
    date: paidDate,
    paidByUid: rec.ownerUid,
    paidByName: rec.ownerName,
    notes: rec.notes ? `Scheduled ${rec.frequency}: ${rec.notes}` : `Scheduled ${rec.frequency} obligation`,
    isTaxDeductible: rec.isTaxDeductible,
    recurringId: rec.id,
  });

  const nextDue = addFrequency(rec.nextDueDate, rec.frequency);
  await updateRecurringObligation(householdId, rec.id, { nextDueDate: nextDue });
}

export async function sendPartnerNudge(
  householdId: string,
  fromUid: string,
  fromName: string,
  categoryId: string,
  categoryName: string,
  suggestedAmount: number,
  customMessage: string
): Promise<void> {
  const notifId = generateId('notif');
  const path = `households/${householdId}/notifications/${notifId}`;
  try {
    const safeCatId =
      categoryId && /^[a-zA-Z0-9_-]{1,128}$/.test(categoryId) ? categoryId : '';
    const safeCatName = clampStr(categoryName, 45);
    const safeFrom = clampStr(fromName, 60) || 'Partner';
    const safeAmount = Math.max(0, Number(suggestedAmount) || 0);
    const nudgeTitle = safeCatName
      ? `Contribution Nudge · ${safeCatName}`
      : `Partner Nudge from ${safeFrom}`;
    const nudgeMsg =
      clampStr(customMessage, 300) ||
      (safeCatName
        ? `Please review your share for ${safeCatName}.`
        : 'Hey, did you check the recent updates on our shared ledger?');

    await setDoc(doc(db, 'households', householdId, 'notifications', notifId), {
      kind: 'nudge',
      title: nudgeTitle,
      message: nudgeMsg,
      fromUid,
      fromName: safeFrom,
      ...(safeCatId ? { targetCategoryId: safeCatId } : {}),
      ...(safeAmount > 0 ? { targetAmount: safeAmount } : {}),
      readByUids: [fromUid],
      createdAt: serverTimestamp(),
    });

    // Send backend Web Push to wake up partner phone
    void dispatchBackendPush({
      householdId,
      senderUid: fromUid,
      title: nudgeTitle,
      body: nudgeMsg,
      tag: notifId,
      data: safeCatId ? { url: '/', categoryId: safeCatId } : { url: '/' },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markNotificationsRead(
  householdId: string,
  uid: string,
  notifications: HouseholdNotification[]
): Promise<void> {
  const unread = notifications.filter((n) => !n.readByUids.includes(uid));
  if (unread.length === 0) return;

  try {
    const batch = writeBatch(db);
    for (const n of unread.slice(0, 20)) {
      const nextRead = Array.from(new Set([...n.readByUids, uid])).slice(0, 10);
      batch.update(doc(db, 'households', householdId, 'notifications', n.id), {
        readByUids: nextRead,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `households/${householdId}/notifications`);
  }
}

export async function clearAllNotifications(
  householdId: string,
  notifications: HouseholdNotification[]
): Promise<void> {
  if (notifications.length === 0) return;
  const path = `households/${householdId}/notifications`;
  try {
    const batch = writeBatch(db);
    for (const n of notifications.slice(0, 400)) {
      batch.delete(doc(db, 'households', householdId, 'notifications', n.id));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function restoreHouseholdBackup(
  householdId: string,
  actorUid: string,
  actorName: string,
  members: HouseholdMember[],
  existingCategories: Category[],
  existingTransactions: Transaction[],
  existingRecurring: RecurringObligation[],
  backup: GenericFinanceBackup,
  mode: 'merge' | 'replace',
  existingCollaborators: HouseholdCollaborator[] = []
): Promise<{
  categoriesAdded: number;
  transactionsAdded: number;
  recurringAdded: number;
  collaboratorsAdded: number;
  duplicatesSkipped: number;
}> {
  type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
  const commitOps = async (ops: BatchOp[], pathLabel: string) => {
    const CHUNK = 350;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + CHUNK)) {
        op(batch);
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, pathLabel);
      }
    }
  };

  // Step 1: In replace mode, remove existing transactions, recurring rules, categories, and collaborators first
  if (mode === 'replace') {
    const deleteOps: BatchOp[] = [];
    for (const tx of existingTransactions) {
      deleteOps.push((b) => b.delete(doc(db, 'households', householdId, 'transactions', tx.id)));
    }
    for (const rec of existingRecurring) {
      deleteOps.push((b) => b.delete(doc(db, 'households', householdId, 'recurring', rec.id)));
    }
    for (const cat of existingCategories) {
      deleteOps.push((b) => b.delete(doc(db, 'households', householdId, 'categories', cat.id)));
    }
    for (const collab of existingCollaborators) {
      deleteOps.push((b) => b.delete(doc(db, 'households', householdId, 'collaborators', collab.id)));
    }
    if (deleteOps.length > 0) {
      await commitOps(deleteOps, `households/${householdId}`);
    }
  }

  // Step 1.5: Restore & map collaborators/partners (using email-derived IDs when available)
  const resolvedPersonByUid = new Map<string, { uid: string; name: string }>();
  const resolvedPersonByEmail = new Map<string, { uid: string; name: string }>();
  const resolvedPersonByName = new Map<string, { uid: string; name: string }>();

  for (const m of members) {
    const cleanName = clampStr(m.displayName, 60) || 'Partner';
    const entry = { uid: m.uid, name: cleanName };
    resolvedPersonByUid.set(m.uid, entry);
    const normEmail = normalizeEmail(m.email);
    if (normEmail) {
      resolvedPersonByEmail.set(normEmail, entry);
      resolvedPersonByUid.set(computeCollaboratorDocId(normEmail, cleanName), entry);
    }
    resolvedPersonByName.set(cleanName.toLowerCase(), entry);
  }

  const existingCollabById = new Map<string, HouseholdCollaborator>();
  if (mode === 'merge') {
    for (const c of existingCollaborators) {
      existingCollabById.set(c.id, c);
      if (c.linkedUid && resolvedPersonByUid.has(c.linkedUid)) {
        const linked = resolvedPersonByUid.get(c.linkedUid)!;
        resolvedPersonByUid.set(c.id, linked);
        if (c.originalUid) resolvedPersonByUid.set(c.originalUid, linked);
        const normEmail = normalizeEmail(c.email);
        if (normEmail) resolvedPersonByEmail.set(normEmail, linked);
        continue;
      }
      const stableUid = c.originalUid && isValidFirestoreId(c.originalUid) ? c.originalUid : c.id;
      const entry = { uid: stableUid, name: c.displayName };
      resolvedPersonByUid.set(c.id, entry);
      if (c.originalUid) resolvedPersonByUid.set(c.originalUid, entry);
      const normEmail = normalizeEmail(c.email);
      if (normEmail) resolvedPersonByEmail.set(normEmail, entry);
      resolvedPersonByName.set(c.displayName.trim().toLowerCase(), entry);
    }
  }

  const collabOps: BatchOp[] = [];
  const queuedCollabIds = new Set<string>();
  let collaboratorsAdded = 0;

  const ensurePerson = (
    rawName?: string,
    rawUid?: string,
    rawEmail?: string,
    rawRole?: 'owner' | 'partner',
    rawPhoto?: string
  ): { uid: string; name: string } => {
    const cleanEmail = normalizeEmail(rawEmail);
    const cleanName =
      clampStr(rawName, 60) || (cleanEmail ? cleanEmail.split('@')[0] : '') || actorName || 'Partner';
    const lowerName = cleanName.toLowerCase();

    if (resolvedPersonByName.has(lowerName)) {
      const byName = resolvedPersonByName.get(lowerName)!;
      if (rawUid && isValidFirestoreId(rawUid)) resolvedPersonByUid.set(rawUid, byName);
      if (cleanEmail) resolvedPersonByEmail.set(cleanEmail, byName);
      return byName;
    }
    if (cleanEmail && resolvedPersonByEmail.has(cleanEmail)) {
      return resolvedPersonByEmail.get(cleanEmail)!;
    }
    if (rawUid && resolvedPersonByUid.has(rawUid)) {
      const byUid = resolvedPersonByUid.get(rawUid)!;
      if (!rawName || byUid.name.toLowerCase() === lowerName) {
        return byUid;
      }
    }
    if (lowerName === 'partner' && !cleanEmail) {
      return { uid: actorUid, name: actorName || 'Partner' };
    }

    const collabId = computeCollaboratorDocId(cleanEmail, cleanName);
    const stableUid =
      rawUid && isValidFirestoreId(rawUid) && rawUid !== actorUid
        ? rawUid
        : collabId;
    const entry = { uid: stableUid, name: cleanName };

    resolvedPersonByName.set(lowerName, entry);
    resolvedPersonByUid.set(collabId, entry);
    resolvedPersonByUid.set(stableUid, entry);
    if (rawUid && isValidFirestoreId(rawUid)) resolvedPersonByUid.set(rawUid, entry);
    if (cleanEmail) resolvedPersonByEmail.set(cleanEmail, entry);

    const existingDoc = existingCollabById.get(collabId);
    if (!existingDoc && !queuedCollabIds.has(collabId)) {
      queuedCollabIds.add(collabId);
      collaboratorsAdded++;
      collabOps.push((b) => {
        const payload: Record<string, unknown> = {
          displayName: cleanName,
          role: rawRole === 'owner' ? 'owner' : 'partner',
          originalUid: stableUid,
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanEmail) payload.email = cleanEmail;
        if (rawPhoto && rawPhoto.trim()) payload.photoURL = clampStr(rawPhoto, 500);
        b.set(doc(db, 'households', householdId, 'collaborators', collabId), payload);
      });
    } else if (existingDoc && cleanEmail && !existingDoc.email && !queuedCollabIds.has(collabId)) {
      queuedCollabIds.add(collabId);
      collabOps.push((b) => {
        b.update(doc(db, 'households', householdId, 'collaborators', collabId), {
          email: cleanEmail,
          updatedAt: serverTimestamp(),
        });
      });
    }

    return entry;
  };

  for (const bm of backup.members || []) {
    ensurePerson(bm.displayName, bm.uid, bm.email, bm.role, bm.photoURL);
  }

  // Step 2: Build category mapping (old ID / scope+lowercase name -> resolved Firestore category)
  const resolvedByOldId = new Map<string, { id: string; name: string }>();
  const resolvedByScopeAndName = new Map<string, { id: string; name: string }>();
  const resolvedByName = new Map<string, { id: string; name: string }>();

  if (mode === 'merge') {
    for (const cat of existingCategories) {
      const entry = { id: cat.id, name: cat.name };
      const catScope = cat.scope === 'personal' ? 'personal' : 'shared';
      resolvedByOldId.set(cat.id, entry);
      resolvedByScopeAndName.set(`${catScope}::${cat.name.toLowerCase()}`, entry);
      if (!resolvedByName.has(cat.name.toLowerCase())) {
        resolvedByName.set(cat.name.toLowerCase(), entry);
      }
    }
  }

  const createCatOps: BatchOp[] = [];
  let categoriesAdded = 0;

  const ensureCategory = (
    raw: Partial<GenericFinanceBackup['categories'][number]> & { name: string }
  ): { id: string; name: string } => {
    const safeName = clampStr(raw.name, 50) || 'General';
    const key = safeName.toLowerCase();
    const targetScope = raw.scope === 'personal' ? 'personal' : 'shared';
    const existing =
      raw.scope === 'personal'
        ? resolvedByScopeAndName.get(`personal::${key}`)
        : resolvedByScopeAndName.get(`${targetScope}::${key}`) || resolvedByName.get(key);

    if (existing) {
      if (raw.id) resolvedByOldId.set(raw.id, existing);
      return existing;
    }

    const newCatId = generateId('cat');
    const created = { id: newCatId, name: safeName };
    resolvedByScopeAndName.set(`${targetScope}::${key}`, created);
    if (!resolvedByName.has(key)) resolvedByName.set(key, created);
    if (raw.id) resolvedByOldId.set(raw.id, created);
    categoriesAdded++;

    createCatOps.push((b) => {
      const catPayload: Record<string, unknown> = {
        name: safeName,
        kind: raw.kind || 'expense',
        color:
          raw.color && /^#[0-9a-fA-F]{3,8}$/.test(raw.color) ? raw.color : '#0D9488',
        icon: clampStr(raw.icon, 32) || 'tag',
        budgetLimit: Math.max(0, Math.min(1e9, Number(raw.budgetLimit) || 0)),
        splitRatio: Math.min(100, Math.max(0, Number(raw.splitRatio) || 50)),
        isTaxDeductibleDefault: Boolean(raw.isTaxDeductibleDefault),
        ...(raw.isActive === false ? { isActive: false } : {}),
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (raw.scope === 'shared' || raw.scope === 'personal') {
        catPayload.scope = raw.scope;
      }
      b.set(doc(db, 'households', householdId, 'categories', newCatId), catPayload);
    });
    return created;
  };

  for (const cat of backup.categories) {
    ensureCategory(cat);
  }

  const resolveCategoryForItem = (
    catId?: string,
    catName?: string,
    itemScope?: TransactionScope
  ) => {
    if (catId && resolvedByOldId.has(catId)) {
      return resolvedByOldId.get(catId)!;
    }
    const nameKey = (catName || '').trim().toLowerCase();
    const scopeKey = itemScope === 'personal' ? 'personal' : 'shared';
    if (nameKey && resolvedByScopeAndName.has(`${scopeKey}::${nameKey}`)) {
      return resolvedByScopeAndName.get(`${scopeKey}::${nameKey}`)!;
    }
    if (nameKey && itemScope !== 'personal' && resolvedByName.has(nameKey)) {
      return resolvedByName.get(nameKey)!;
    }
    return ensureCategory({
      name: catName || 'General',
      kind: 'expense',
      ...(itemScope ? { scope: itemScope } : {}),
    });
  };

  const seenTxKeys = new Set<string>();
  const seenRecKeys = new Set<string>();
  if (mode === 'merge') {
    for (const tx of existingTransactions) {
      seenTxKeys.add(
        `${tx.date}|${tx.title.trim().toLowerCase()}|${Math.round(tx.amount * 100)}|${tx.type}|${tx.scope}`
      );
    }
    for (const rec of existingRecurring) {
      seenRecKeys.add(
        `${rec.title.trim().toLowerCase()}|${Math.round(rec.amount * 100)}|${rec.frequency}|${rec.scope}`
      );
    }
  }

  let duplicatesSkipped = 0;

  const txOps: BatchOp[] = [];
  for (const tx of backup.transactions) {
    const resolvedCat = resolveCategoryForItem(tx.categoryId, tx.categoryName, tx.scope);
    const payer =
      tx.scope === 'personal'
        ? { uid: actorUid, name: actorName || 'Partner' }
        : ensurePerson(tx.paidByName, tx.paidByUid, tx.paidByEmail, 'partner');
    const txId = generateId('tx');
    const rawBackupAmt = Number(tx.amount);
    const isZeroAdvBackup =
      Number.isFinite(rawBackupAmt) &&
      rawBackupAmt === 0 &&
      typeof tx.totalAmount === 'number' &&
      tx.totalAmount > 0;
    const safeAmount = isZeroAdvBackup ? 0 : Math.max(0.01, Math.min(1e9, rawBackupAmt || 1));
    const safeTitle = clampStr(tx.title, 100) || 'Imported Entry';
    const safeDateStr = /^\d{4}-\d{2}-\d{2}$/.test(tx.date)
      ? tx.date
      : new Date().toISOString().slice(0, 10);

    const txKey = `${safeDateStr}|${safeTitle.toLowerCase()}|${Math.round(safeAmount * 100)}|${tx.type}|${tx.scope}`;
    if (mode === 'merge' && seenTxKeys.has(txKey)) {
      duplicatesSkipped++;
      continue;
    }
    seenTxKeys.add(txKey);

    const restoredPayments =
      Array.isArray(tx.payments) && tx.payments.length > 1
        ? sanitizeTransactionPayments(
            tx.payments.map((p) => {
              const pPerson =
                tx.scope === 'personal'
                  ? { uid: actorUid, name: actorName || 'Partner' }
                  : ensurePerson(p.paidByName, p.paidByUid, p.paidByEmail, 'partner');
              return {
                id: p.id || generateId('pay'),
                amount: p.amount,
                date: p.date,
                paidByUid: pPerson.uid,
                paidByName: pPerson.name,
                ...(p.label ? { label: p.label } : {}),
                ...(p.note ? { note: p.note } : {}),
              };
            }),
            safeDateStr,
            payer.uid,
            payer.name
          )
        : [];

    txOps.push((b) => {
      const payload: Record<string, unknown> = {
        title: safeTitle,
        amount: safeAmount,
        type: tx.type,
        scope: tx.scope,
        categoryId: resolvedCat.id,
        categoryName: resolvedCat.name,
        date: safeDateStr,
        paidByUid: restoredPayments.length > 1 ? restoredPayments[0].paidByUid : payer.uid,
        paidByName: restoredPayments.length > 1 ? restoredPayments[0].paidByName : payer.name,
        notes: clampStr(tx.notes, 400),
        isTaxDeductible: Boolean(tx.isTaxDeductible),
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (restoredPayments.length > 1) {
        payload.payments = restoredPayments;
      }
      if (tx.totalAmount && (tx.totalAmount > safeAmount || (restoredPayments.length > 1 && tx.totalAmount >= safeAmount))) {
        payload.totalAmount = Math.min(1e9, Math.round(Number(tx.totalAmount) * 100) / 100);
        if (tx.totalAmount > safeAmount && tx.balanceDueDate && /^\d{4}-\d{2}-\d{2}$/.test(tx.balanceDueDate)) {
          payload.balanceDueDate = tx.balanceDueDate;
        }
      }
      if (tx.additionalAmount && tx.additionalAmount > 0) {
        payload.additionalAmount = Math.min(1e9, Math.round(Number(tx.additionalAmount) * 100) / 100);
        if (tx.additionalNote) payload.additionalNote = clampStr(tx.additionalNote, 120);
      }
      if (tx.tipAmount && tx.tipAmount > 0) {
        payload.tipAmount = Math.min(1e9, Math.round(Number(tx.tipAmount) * 100) / 100);
        if (tx.tipNote) payload.tipNote = clampStr(tx.tipNote, 120);
      }
      if (tx.receiptSummary) {
        payload.receiptSummary = clampStr(tx.receiptSummary, 300);
      }
      b.set(doc(db, 'households', householdId, 'transactions', txId), payload);
    });
  }

  const recOps: BatchOp[] = [];
  for (const rec of backup.recurring) {
    const resolvedCat = resolveCategoryForItem(rec.categoryId, rec.categoryName, rec.scope);
    const owner =
      rec.scope === 'personal'
        ? { uid: actorUid, name: actorName || 'Partner' }
        : ensurePerson(rec.ownerName, rec.ownerUid, rec.ownerEmail, 'partner');
    const recId = generateId('rec');
    const safeAmount = Math.max(0.01, Math.min(1e9, Number(rec.amount) || 1));
    const safeTitle = clampStr(rec.title, 100) || 'Recurring Payment';

    const recKey = `${safeTitle.toLowerCase()}|${Math.round(safeAmount * 100)}|${rec.frequency}|${rec.scope}`;
    if (mode === 'merge' && seenRecKeys.has(recKey)) {
      duplicatesSkipped++;
      continue;
    }
    seenRecKeys.add(recKey);

    recOps.push((b) =>
      b.set(doc(db, 'households', householdId, 'recurring', recId), {
        title: safeTitle,
        amount: safeAmount,
        frequency: rec.frequency,
        type: rec.type,
        scope: rec.scope,
        categoryId: resolvedCat.id,
        categoryName: resolvedCat.name,
        nextDueDate: /^\d{4}-\d{2}-\d{2}$/.test(rec.nextDueDate)
          ? rec.nextDueDate
          : new Date().toISOString().slice(0, 10),
        ownerUid: owner.uid,
        ownerName: owner.name,
        isTaxDeductible: Boolean(rec.isTaxDeductible),
        isActive: rec.isActive !== false,
        notes: clampStr(rec.notes, 300),
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  // Commit collaborators and categories before transactions/recurring so everything resolves cleanly
  if (collabOps.length > 0) {
    await commitOps(collabOps, `households/${householdId}/collaborators`);
  }
  if (createCatOps.length > 0) {
    await commitOps(createCatOps, `households/${householdId}/categories`);
  }
  if (txOps.length > 0) {
    await commitOps(txOps, `households/${householdId}/transactions`);
  }
  if (recOps.length > 0) {
    await commitOps(recOps, `households/${householdId}/recurring`);
  }

  if (mode === 'replace' && backup.household) {
    await updateHouseholdSettings(householdId, {
      ...(backup.household.currency ? { currency: backup.household.currency } : {}),
      ...(backup.household.name ? { name: backup.household.name } : {}),
      ...(typeof backup.household.bankBalance === 'number' && Number.isFinite(backup.household.bankBalance)
        ? { bankBalance: backup.household.bankBalance }
        : {}),
    });
  }

  return {
    categoriesAdded,
    transactionsAdded: txOps.length,
    recurringAdded: recOps.length,
    collaboratorsAdded,
    duplicatesSkipped,
  };
}

export async function repairTransactionPayers(
  householdId: string,
  txs: Transaction[],
  members: HouseholdMember[]
): Promise<number> {
  if (!householdId || !txs.length || !members.length) return 0;
  const batch = writeBatch(db);
  let count = 0;
  for (const tx of txs) {
    if (count >= 400) break;
    const payer = resolveTransactionPayer(tx, members);
    if (!payer) continue;
    const uidMismatch = tx.paidByUid !== payer.uid;
    const nameMismatch = Boolean(
      payer.name &&
        tx.paidByName &&
        tx.paidByName.trim().toLowerCase() !== payer.name.trim().toLowerCase()
    );

    let paymentsChanged = false;
    let repairedPayments: TransactionPayment[] | undefined;
    if (Array.isArray(tx.payments) && tx.payments.length > 0) {
      repairedPayments = tx.payments.map((p) => {
        const resolvedP = resolveTransactionPayer(
          { paidByUid: p.paidByUid, paidByName: p.paidByName },
          members
        );
        const pUidMismatch = p.paidByUid !== resolvedP.uid;
        const pNameMismatch = Boolean(
          resolvedP.name &&
            p.paidByName &&
            p.paidByName.trim().toLowerCase() !== resolvedP.name.trim().toLowerCase()
        );
        if (pUidMismatch || pNameMismatch) {
          paymentsChanged = true;
          return {
            ...p,
            paidByUid: resolvedP.uid,
            paidByName: resolvedP.name,
          };
        }
        return p;
      });
    }

    if (uidMismatch || nameMismatch || paymentsChanged) {
      const updatePayload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (uidMismatch || nameMismatch) {
        updatePayload.paidByUid = payer.uid;
        updatePayload.paidByName = payer.name;
      }
      if (paymentsChanged && repairedPayments) {
        updatePayload.payments = sanitizeTransactionPayments(
          repairedPayments,
          tx.date,
          payer.uid,
          payer.name
        );
      }
      batch.update(doc(db, 'households', householdId, 'transactions', tx.id), updatePayload);
      count++;
    }
  }
  if (count > 0) {
    try {
      await batch.commit();
      console.log(`[MoneyLedger] Auto-repaired ${count} transaction payer mismatches in Firestore.`);
    } catch (err) {
      console.warn('[MoneyLedger] Auto-repair transactions warning:', err);
    }
  }
  return count;
}

/**
 * Safely deduplicates empty legacy starter categories and renames "Taxes & Subscriptions" -> "Subscriptions".
 * NEVER deletes a category that has any transaction or recurring rule referencing it.
 */
export async function cleanupDuplicateStarterCategories(
  householdId: string,
  currentUid: string,
  categories: Category[],
  transactions: Transaction[],
  recurring: RecurringObligation[]
): Promise<{ renamed: number; removed: number }> {
  if (!householdId || !currentUid || categories.length === 0) {
    return { renamed: 0, removed: 0 };
  }

  const usedCatIds = new Set<string>();
  for (const tx of transactions) {
    if (tx.categoryId) usedCatIds.add(tx.categoryId);
  }
  for (const rec of recurring) {
    if (rec.categoryId) usedCatIds.add(rec.categoryId);
  }

  const lowerNames = categories.map((c) => ({
    id: c.id,
    lower: (c.name || '').trim().toLowerCase(),
  }));

  const hasOtherMatching = (selfId: string, pattern: RegExp) =>
    lowerNames.some((entry) => entry.id !== selfId && pattern.test(entry.lower));

  const batch = writeBatch(db);
  let renamed = 0;
  let removed = 0;

  for (const cat of categories) {
    const canModify =
      !cat.scope || cat.scope === 'shared' || cat.createdByUid === currentUid;
    if (!canModify) continue;

    const lower = (cat.name || '').trim().toLowerCase();
    const isEmpty = !usedCatIds.has(cat.id);

    // 1. Rename "Taxes & Subscriptions" or "Taxes and Subscriptions" -> "Subscriptions"
    if (lower === 'taxes & subscriptions' || lower === 'taxes and subscriptions') {
      const hasSubscriptions = hasOtherMatching(cat.id, /^subscriptions$/);
      if (hasSubscriptions && isEmpty) {
        batch.delete(doc(db, 'households', householdId, 'categories', cat.id));
        removed++;
      } else {
        batch.update(doc(db, 'households', householdId, 'categories', cat.id), {
          name: 'Subscriptions',
          updatedAt: serverTimestamp(),
        });
        renamed++;
      }
      continue;
    }

    // 2. Remove empty duplicate "Mutual Funds & SIPs" if "Mutual Funds" exists, otherwise rename to "SIPs"
    if (lower === 'mutual funds & sips' || lower === 'mutual funds and sips') {
      if (isEmpty && hasOtherMatching(cat.id, /mutual\s*fund/)) {
        batch.delete(doc(db, 'households', householdId, 'categories', cat.id));
        removed++;
      } else if (!hasOtherMatching(cat.id, /^sips?$/)) {
        batch.update(doc(db, 'households', householdId, 'categories', cat.id), {
          name: 'SIPs',
          updatedAt: serverTimestamp(),
        });
        renamed++;
      }
      continue;
    }

    // 3. Remove empty duplicate "LIC & Health Insurance" when "LIC Premium" or "Health Insurance" already exist
    if (
      isEmpty &&
      (lower === 'lic & health insurance' || lower === 'lic and health insurance') &&
      hasOtherMatching(cat.id, /\blic\b|health\s*insurance|term\s*insurance/)
    ) {
      batch.delete(doc(db, 'households', householdId, 'categories', cat.id));
      removed++;
      continue;
    }

    // 4. Remove empty duplicate "EMIs & Loans" when specific loan categories (Car Loan / Personal Loan) already exist
    if (
      isEmpty &&
      (lower === 'emis & loans' || lower === 'emis and loans') &&
      hasOtherMatching(cat.id, /\bloan\b/)
    ) {
      batch.delete(doc(db, 'households', householdId, 'categories', cat.id));
      removed++;
      continue;
    }
  }

  if (renamed > 0 || removed > 0) {
    try {
      await batch.commit();
      console.log(
        `[MoneyLedger] Cleaned up categories: ${renamed} renamed, ${removed} empty duplicates removed.`
      );
    } catch (err) {
      console.warn('[MoneyLedger] Non-fatal category cleanup warning:', err);
      return { renamed: 0, removed: 0 };
    }
  }

  return { renamed, removed };
}




