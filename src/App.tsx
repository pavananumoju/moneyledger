import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Bell,
  BellRing,
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LayoutDashboard,
  ListFilter,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  cleanupDuplicateStarterCategories,
  clearAllNotifications,
  ensureKnownHouseholdId,
  ensureUserProfile,
  joinHouseholdByCode,
  markNotificationsRead,
  markRecurringPaid,
  recoverActiveHouseholdForUser,
  sendPartnerTestPush,
  setHouseholdPushSubscriptionsCache,
  updateUserPreferences,
  repairTransactionPayers,
} from './services/householdService';
import type {
  Category,
  Household,
  HouseholdCollaborator,
  HouseholdMember,
  HouseholdNotification,
  HouseholdPushSubscription,
  NavTab,
  RecurringObligation,
  Transaction,
  UserProfile,
} from './types';
import { buildGenericBackupPayload, getTransactionPayments, saveAutoBackupSnapshot } from './utils/backup';
import {
  formatDisplayMoney,
  formatShortDate,
  frequencyLabel,
  getCategoryScope,
  getMonthBounds,
  getMonthPaceComparison,
  getOverdueRecurring,
  getPendingBalancesSummary,
  getTransactionBalance,
  isCategoryActive,
  projectRecurringInRange,
  toISODate,
  triggerHaptic,
} from './utils/finance';
import { clearCacheAndReloadApp } from './utils/appUpdate';
import { APP_TITLE, APP_VERSION } from './version';
import {
  capturePendingInviteFromUrl,
  clearPendingInvite,
} from './utils/inviteQr';
import { AuthGate } from './components/AuthGate';
import { CalendarTimelineView } from './components/CalendarTimelineView';
import { CategoryIcon } from './components/CategoryIcon';
import { EventBooksView } from './components/EventBooksView';
import { HomepageAnalyticsHub } from './components/InteractiveCharts';
import { LedgerHistoryView } from './components/LedgerHistoryView';
import {
  LiveNotificationBanner,
  NotificationSheet,
  type ActiveToastPayload,
} from './components/NotificationCenter';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RecurringCashflowView } from './components/RecurringCashflowView';
import { SettingsView } from './components/SettingsView';
import {
  TransactionModal,
  type TransactionPrefill,
} from './components/TransactionModal';
import {
  NudgePartnerModal,
  type NudgeTargetContext,
} from './components/NudgePartnerModal';
import { usePushNotifications } from './hooks/usePushNotifications';

const TAB_ORDER: NavTab[] = ['overview', 'events', 'recurring', 'ledger', 'settings'];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [householdId, setHouseholdId] = useState<string>('');

  const [household, setHousehold] = useState<Household | null>(null);
  const [householdLoading, setHouseholdLoading] = useState(false);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [collaborators, setCollaborators] = useState<HouseholdCollaborator[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [recurring, setRecurring] = useState<RecurringObligation[]>([]);
  const [notifications, setNotifications] = useState<HouseholdNotification[]>([]);
  const [pushSubscriptions, setPushSubscriptions] = useState<HouseholdPushSubscription[]>([]);
  const [pushRulesMissing, setPushRulesMissing] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [tabDirection, setTabDirection] = useState<number>(1);
  const [focusedEventId, setFocusedEventId] = useState<string | null>(null);
  const [ledgerPendingOnly, setLedgerPendingOnly] = useState(false);
  const [ledgerDateRange, setLedgerDateRange] = useState<{ from: string; to: string } | null>(null);
  const [upcomingWindowDays, setUpcomingWindowDays] = useState<10 | 15 | 30>(15);
  const [recurringScheduleWindow, setRecurringScheduleWindow] = useState<5 | 15 | 30>(30);
  const [dueSoonExpanded, setDueSoonExpanded] = useState(false);
  const [overdueExpanded, setOverdueExpanded] = useState(false);
  const [pendingBalancesExpanded, setPendingBalancesExpanded] = useState(false);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  const [privacyMode, setPrivacyMode] = useState<boolean>(() => {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem('moneyledger_privacy') === 'true';
    }
    return false;
  });
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null);
  const [updatingApp, setUpdatingApp] = useState(false);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [txPrefill, setTxPrefill] = useState<TransactionPrefill | null>(null);
  const [defaultTxDate, setDefaultTxDate] = useState<string | undefined>(undefined);
  const [defaultTxCatId, setDefaultTxCatId] = useState<string | undefined>(undefined);
  const [nudgeModalOpen, setNudgeModalOpen] = useState(false);
  const [nudgeTarget, setNudgeTarget] = useState<NudgeTargetContext | null>(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [liveBanner, setLiveBanner] = useState<ActiveToastPayload | null>(null);
  const [quickPayingId, setQuickPayingId] = useState<string | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string>(() =>
    capturePendingInviteFromUrl()
  );
  const [joiningPendingInvite, setJoiningPendingInvite] = useState(false);
  const [pendingInviteError, setPendingInviteError] = useState<string | null>(null);

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const initialNotifLoadedRef = useRef(false);
  const bannerTimerRef = useRef<number | null>(null);
  const versionCheckedAtRef = useRef<number>(0);
  const notifiedUpdateVersionRef = useRef<string | null>(null);
  const versionUpdatedHandledRef = useRef<boolean>(false);

  const {
    pushSupported,
    permission: pushPermission,
    isPushSubscribed,
    isEphemeralVapid,
    firestoreSyncOk,
    pushEndpoint,
    isIOS,
    isStandalone,
    subscribeToWebPush,
    reRegisterWebPush,
    sendTestPush,
    requestPermission: requestPushPermission,
    showNotification,
    syncAppBadge,
  } = usePushNotifications();

  const [activatingPush, setActivatingPush] = useState(false);

  // Automatically sync Web Push subscription with Firestore & server so device receives lock-screen alerts
  useEffect(() => {
    if (!user || !householdId || pushPermission !== 'granted') return;
    subscribeToWebPush(householdId, user.uid).catch(() => {});
  }, [user, householdId, pushPermission, subscribeToWebPush]);

  const handleActivatePush = async () => {
    if (!household || !user) return;
    setActivatingPush(true);
    try {
      const res = await subscribeToWebPush(household.id, user.uid);
      if (res.ok) {
        showToast('Lock-screen alerts enabled! Sending test notification...');
        await sendTestPush(0);
      } else if (res.reason === 'ios_install_required') {
        showToast('On iPhone, tap Safari Share → Add to Home Screen first');
      } else if (res.reason === 'permission_denied') {
        showToast('Notification permission blocked in phone settings');
      } else {
        showToast('Unable to activate push alerts on this device');
      }
    } finally {
      setActivatingPush(false);
    }
  };

  const presentBanner = useCallback((payload: Omit<ActiveToastPayload, 'id'>, durationMs = 4500) => {
    const id = `banner_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (bannerTimerRef.current) {
      window.clearTimeout(bannerTimerRef.current);
    }
    setLiveBanner({ id, ...payload });
    bannerTimerRef.current = window.setTimeout(() => {
      setLiveBanner((curr) => (curr?.id === id ? null : curr));
    }, durationMs);
  }, []);

  const showToast = useCallback(
    (msg: string) => {
      presentBanner({ variant: 'success', title: msg }, 3200);
    },
    [presentBanner]
  );

  const switchTab = useCallback(
    (next: NavTab) => {
      if (next === activeTab) return;
      triggerHaptic(8);
      const prevIdx = TAB_ORDER.indexOf(activeTab);
      const nextIdx = TAB_ORDER.indexOf(next);
      setTabDirection(nextIdx >= prevIdx ? 1 : -1);
      if (activeTab === 'events' && next !== 'events') {
        setFocusedEventId(null);
      }
      if (activeTab === 'ledger' && next !== 'ledger') {
        setLedgerPendingOnly(false);
        setLedgerDateRange(null);
      }
      if (activeTab === 'recurring' && next !== 'recurring') {
        setRecurringScheduleWindow(30);
      }
      setActiveTab(next);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [activeTab]
  );

  // Handle Service Worker notification click deep-links & background subscription rotation
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; data?: { categoryId?: string } } | null;
      if (!msg?.type) return;
      if (msg.type === 'MONEYLEDGER_NOTIFICATION_CLICK') {
        if (msg.data?.categoryId) {
          setFocusedEventId(msg.data.categoryId);
          switchTab('events');
        }
      } else if (msg.type === 'MONEYLEDGER_PUSH_SUBSCRIPTION_ROTATED' && user && householdId) {
        subscribeToWebPush(householdId, user.uid).catch(() => {});
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, [switchTab, user, householdId, subscribeToWebPush]);

  const toggleDarkMode = () => {
    triggerHaptic(8);
    setDarkMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
        localStorage.setItem('moneyledger_theme', 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('moneyledger_theme', 'light');
      }
      return next;
    });
  };

  const togglePrivacyMode = () => {
    triggerHaptic(8);
    setPrivacyMode((prev) => {
      const next = !prev;
      localStorage.setItem('moneyledger_privacy', String(next));
      return next;
    });
  };

  // Detect post-update launch and show push notification ("App updated to version <number>")
  useEffect(() => {
    if (!authReady || !user || !household || !userProfile || versionUpdatedHandledRef.current) return;
    versionUpdatedHandledRef.current = true;

    try {
      const prevVersion = localStorage.getItem('moneyledger_app_version');
      const swUpdatedFlag = localStorage.getItem('moneyledger_pending_update_notice') === '1';
      if (swUpdatedFlag) {
        localStorage.removeItem('moneyledger_pending_update_notice');
      }

      if (prevVersion && prevVersion !== APP_VERSION) {
        localStorage.setItem('moneyledger_app_version', APP_VERSION);
        const msg = `App updated to version ${APP_VERSION}`;
        showToast(msg);
        void showNotification('MoneyLedger', msg, {
          tag: `ml-app-updated-${APP_VERSION}-${Date.now()}`,
        });
      } else {
        if (!prevVersion) {
          localStorage.setItem('moneyledger_app_version', APP_VERSION);
        }
        if (swUpdatedFlag) {
          showToast(`App reloaded on latest version ${APP_VERSION}`);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [authReady, user, household, userProfile, showToast, showNotification]);

  // Poll /api/version to detect server updates and guide user to Clear Cache & Reload
  useEffect(() => {
    if (!authReady || !user) return;

    const checkServerVersion = async (force = false) => {
      const now = Date.now();
      if (!force && now - versionCheckedAtRef.current < 60 * 1000) return;
      versionCheckedAtRef.current = now;
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        if (data?.version && data.version !== APP_VERSION) {
          setUpdateAvailableVersion(data.version);
          if (notifiedUpdateVersionRef.current !== data.version) {
            notifiedUpdateVersionRef.current = data.version;
            void showNotification(
              'MoneyLedger Update Available',
              `Version ${data.version} is ready — tap Update Now or open Settings to Clear Cache & Reload.`,
              { tag: `ml-update-available-${data.version}` }
            );
          }
        } else if (data?.version === APP_VERSION) {
          setUpdateAvailableVersion(null);
        }
      } catch {
        // ignore offline/network errors
      }
    };

    void checkServerVersion(true);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkServerVersion(false);
      }
    };
    const intervalId = window.setInterval(() => {
      void checkServerVersion(false);
    }, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [authReady, user, showNotification]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        try {
          const profile = await ensureUserProfile(u);
          let activeId = profile.activeHouseholdId || '';
          if (!activeId && profile.knownHouseholdIds && profile.knownHouseholdIds.length > 0) {
            activeId = await recoverActiveHouseholdForUser(u.uid, profile.knownHouseholdIds);
          }
          if (activeId) {
            setHouseholdLoading(true);
            void ensureKnownHouseholdId(u.uid, activeId, profile.knownHouseholdIds);
          }
          setUserProfile({ ...profile, activeHouseholdId: activeId });
          setHouseholdId(activeId);
        } catch (err) {
          console.error('Failed loading user profile:', err);
        }
      } else {
        setUserProfile(null);
        setHouseholdId('');
        setHousehold(null);
        setHouseholdLoading(false);
        setMembers([]);
        setCollaborators([]);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user || !householdId) {
      setHouseholdLoading(false);
      return;
    }

    setHouseholdLoading(true);
    seenNotifIdsRef.current = new Set();
    initialNotifLoadedRef.current = false;

    let disconnectedHandled = false;
    let verifyingAccess = false;
    const handleListenerError = (err: unknown, op: OperationType, path: string) => {
      const code = (err as { code?: string })?.code;
      if (code === 'permission-denied') {
        if (disconnectedHandled || verifyingAccess) return;
        verifyingAccess = true;
        void (async () => {
          try {
            await user.getIdToken(true).catch(() => {});
            const memberCheck = await getDocFromServer(
              doc(db, 'households', householdId, 'members', user.uid)
            );
            if (memberCheck.exists()) {
              verifyingAccess = false;
              return;
            }
          } catch {
            // Confirm disconnect if server verification fails
          }
          disconnectedHandled = true;
          setHouseholdLoading(false);
          const recovered = await recoverActiveHouseholdForUser(
            user.uid,
            (userProfile?.knownHouseholdIds || []).filter((id) => id !== householdId)
          );
          if (recovered) {
            setHouseholdId(recovered);
            setUserProfile((prev) => (prev ? { ...prev, activeHouseholdId: recovered } : prev));
            showToast('Reconnected to your household ledger');
            return;
          }
          setHouseholdId('');
          setHousehold(null);
          setUserProfile((prev) => (prev ? { ...prev, activeHouseholdId: '' } : prev));
          updateUserPreferences(user.uid, { activeHouseholdId: '' }).catch(() => {});
          showToast('Disconnected from shared ledger');
        })();
        return;
      }
      handleFirestoreError(err, op, path);
    };

    const unsubHH = onSnapshot(
      doc(db, 'households', householdId),
      (snap) => {
        if (snap.exists()) {
          setHousehold({ id: snap.id, ...(snap.data() as Omit<Household, 'id'>) });
          setHouseholdLoading(false);
        } else if (!snap.metadata.fromCache) {
          setHousehold(null);
          setHouseholdLoading(false);
          void (async () => {
            const recovered = await recoverActiveHouseholdForUser(
              user.uid,
              (userProfile?.knownHouseholdIds || []).filter((id) => id !== householdId)
            );
            if (recovered) {
              setHouseholdId(recovered);
              setUserProfile((prev) => (prev ? { ...prev, activeHouseholdId: recovered } : prev));
            } else {
              setHouseholdId('');
              setUserProfile((prev) => (prev ? { ...prev, activeHouseholdId: '' } : prev));
              updateUserPreferences(user.uid, { activeHouseholdId: '' }).catch(() => {});
            }
          })();
        }
      },
      (err) => handleListenerError(err, OperationType.GET, `households/${householdId}`)
    );

    const unsubMembers = onSnapshot(
      collection(db, 'households', householdId, 'members'),
      (snap) => {
        setMembers(snap.docs.map((d) => d.data() as HouseholdMember));
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/members`)
    );

    const unsubCollaborators = onSnapshot(
      collection(db, 'households', householdId, 'collaborators'),
      (snap) => {
        setCollaborators(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<HouseholdCollaborator, 'id'>),
          }))
        );
      },
      (err) => {
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied') {
          setCollaborators([]);
          return;
        }
        console.warn('[MoneyLedger] Failed listening to collaborators:', err);
      }
    );

    const unsubCategories = onSnapshot(
      collection(db, 'households', householdId, 'categories'),
      (snap) => {
        const allCats = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Category, 'id'>),
        }));
        setCategories(
          allCats.filter((c) => c.scope !== 'personal' || c.createdByUid === user.uid)
        );
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/categories`)
    );

    const sharedTxMap = new Map<string, Transaction>();
    const personalTxMap = new Map<string, Transaction>();
    const publishMergedTransactions = () => {
      const merged = new Map<string, Transaction>();
      for (const [id, tx] of sharedTxMap) merged.set(id, tx);
      for (const [id, tx] of personalTxMap) merged.set(id, tx);
      const list = Array.from(merged.values()).sort((a, b) => b.date.localeCompare(a.date));
      setTransactions(list);
    };

    const unsubSharedTx = onSnapshot(
      query(
        collection(db, 'households', householdId, 'transactions'),
        where('scope', '==', 'shared')
      ),
      (snap) => {
        sharedTxMap.clear();
        for (const d of snap.docs) {
          sharedTxMap.set(d.id, { id: d.id, ...(d.data() as Omit<Transaction, 'id'>) });
        }
        publishMergedTransactions();
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/transactions`)
    );

    const unsubPersonalTx = onSnapshot(
      query(
        collection(db, 'households', householdId, 'transactions'),
        where('createdByUid', '==', user.uid)
      ),
      (snap) => {
        personalTxMap.clear();
        for (const d of snap.docs) {
          personalTxMap.set(d.id, { id: d.id, ...(d.data() as Omit<Transaction, 'id'>) });
        }
        publishMergedTransactions();
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/transactions`)
    );

    const sharedRecMap = new Map<string, RecurringObligation>();
    const personalRecMap = new Map<string, RecurringObligation>();
    const publishMergedRecurring = () => {
      const merged = new Map<string, RecurringObligation>();
      for (const [id, r] of sharedRecMap) merged.set(id, r);
      for (const [id, r] of personalRecMap) merged.set(id, r);
      setRecurring(Array.from(merged.values()));
    };

    const unsubSharedRec = onSnapshot(
      query(
        collection(db, 'households', householdId, 'recurring'),
        where('scope', '==', 'shared')
      ),
      (snap) => {
        sharedRecMap.clear();
        for (const d of snap.docs) {
          sharedRecMap.set(d.id, { id: d.id, ...(d.data() as Omit<RecurringObligation, 'id'>) });
        }
        publishMergedRecurring();
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/recurring`)
    );

    const unsubPersonalRec = onSnapshot(
      query(
        collection(db, 'households', householdId, 'recurring'),
        where('createdByUid', '==', user.uid)
      ),
      (snap) => {
        personalRecMap.clear();
        for (const d of snap.docs) {
          personalRecMap.set(d.id, { id: d.id, ...(d.data() as Omit<RecurringObligation, 'id'>) });
        }
        publishMergedRecurring();
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/recurring`)
    );

    const unsubNotifs = onSnapshot(
      query(
        collection(db, 'households', householdId, 'notifications'),
        orderBy('createdAt', 'desc'),
        limit(30)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<HouseholdNotification, 'id'>),
        }));
        setNotifications(list);

        if (!initialNotifLoadedRef.current) {
          list.forEach((n) => seenNotifIdsRef.current.add(n.id));
          initialNotifLoadedRef.current = true;
          return;
        }

        for (const n of list) {
          if (!seenNotifIdsRef.current.has(n.id)) {
            seenNotifIdsRef.current.add(n.id);
            if (n.fromUid !== user.uid) {
              triggerHaptic(15);
              presentBanner(
                {
                  variant: n.kind === 'nudge' ? 'nudge' : 'partner',
                  title: n.title,
                  subtitle: n.message,
                  amount: n.targetAmount,
                  categoryId: n.targetCategoryId,
                  fromName: n.fromName,
                },
                6200
              );
              if (
                userProfile?.notificationsEnabled !== false &&
                typeof document !== 'undefined' &&
                document.visibilityState !== 'visible'
              ) {
                showNotification(n.title, n.message, {
                  tag: n.id,
                  data: { categoryId: n.targetCategoryId, kind: n.kind },
                });
              }
            }
          }
        }
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, `households/${householdId}/notifications`)
    );

    const unsubPushSubs = onSnapshot(
      collection(db, 'households', householdId, 'pushSubscriptions'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<HouseholdPushSubscription, 'id'>),
        }));
        setPushSubscriptions(list);
        setHouseholdPushSubscriptionsCache(list);
        setPushRulesMissing(false);
      },
      (err) => {
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied') {
          // Gracefully degrade if updated firestore.rules haven't been deployed yet
          setPushRulesMissing(true);
          setPushSubscriptions([]);
          setHouseholdPushSubscriptionsCache([]);
          return;
        }
        console.warn('[MoneyLedger Push] Failed listening to pushSubscriptions:', err);
      }
    );

    return () => {
      unsubHH();
      unsubMembers();
      unsubCollaborators();
      unsubCategories();
      unsubSharedTx();
      unsubPersonalTx();
      unsubSharedRec();
      unsubPersonalRec();
      unsubNotifs();
      unsubPushSubs();
      setHouseholdPushSubscriptionsCache([]);
    };
  }, [authReady, user, householdId, showNotification, presentBanner, showToast, userProfile?.notificationsEnabled, userProfile?.knownHouseholdIds]);

  const unreadCount = useMemo(() => {
    if (!user) return 0;
    return notifications.filter((n) => !n.readByUids.includes(user.uid)).length;
  }, [notifications, user]);

  useEffect(() => {
    syncAppBadge(unreadCount);
  }, [unreadCount, syncAppBadge]);

  const todayStr = toISODate();
  const currentMonthBounds = useMemo(() => {
    const [yStr, mStr] = todayStr.split('-');
    return getMonthBounds(Number(yStr), Number(mStr) - 1);
  }, [todayStr]);

  const effectiveMembers = useMemo<HouseholdMember[]>(() => {
    const list: HouseholdMember[] = [...members];
    const activeUids = new Set(members.map((m) => m.uid));
    const activeEmails = new Set(
      members.map((m) => (m.email || '').trim().toLowerCase()).filter(Boolean)
    );
    const activeNames = new Set(
      members.map((m) => m.displayName.trim().toLowerCase()).filter(Boolean)
    );

    for (const c of collaborators) {
      const cEmail = (c.email || '').trim().toLowerCase();
      const cName = c.displayName.trim().toLowerCase();
      if (
        (c.linkedUid && activeUids.has(c.linkedUid)) ||
        (c.originalUid && activeUids.has(c.originalUid)) ||
        (cEmail && activeEmails.has(cEmail)) ||
        (cName && activeNames.has(cName))
      ) {
        continue;
      }
      const stableUid = c.originalUid || c.id;
      if (activeUids.has(stableUid)) continue;
      activeUids.add(stableUid);
      if (cEmail) activeEmails.add(cEmail);
      if (cName) activeNames.add(cName);
      list.push({
        uid: stableUid,
        displayName: c.displayName,
        ...(c.email ? { email: c.email } : {}),
        ...(c.photoURL ? { photoURL: c.photoURL } : {}),
        role: c.role || 'partner',
        isRestoredPending: true,
      });
    }
    return list;
  }, [members, collaborators]);

  // Continuously save a lightweight local safety snapshot so an external wipe can always be recovered in 1 tap
  useEffect(() => {
    if (!user || !household) return;
    if (categories.length === 0 && transactions.length === 0 && recurring.length === 0) return;
    const payload = buildGenericBackupPayload(
      household,
      categories,
      transactions,
      recurring,
      effectiveMembers
    );
    saveAutoBackupSnapshot(user.uid, household.id, payload);
  }, [user, household, categories, transactions, recurring, effectiveMembers]);

  const repairedRef = useRef(false);
  useEffect(() => {
    if (!household || transactions.length === 0 || effectiveMembers.length === 0 || repairedRef.current) return;
    repairedRef.current = true;
    repairTransactionPayers(household.id, transactions, effectiveMembers).catch(() => {});
  }, [household, transactions, effectiveMembers]);

  const cleanedCatsRef = useRef(false);
  useEffect(() => {
    if (!household || !user || categories.length === 0 || cleanedCatsRef.current) return;
    cleanedCatsRef.current = true;
    cleanupDuplicateStarterCategories(
      household.id,
      user.uid,
      categories,
      transactions,
      recurring
    ).catch(() => {});
  }, [household, user, categories, transactions, recurring]);

  const dashboardStats = useMemo(() => {
    const [yStr, mStr, dStr] = todayStr.split('-');
    const todayDate = new Date(Number(yStr), Number(mStr) - 1, Number(dStr));

    let monthSpent = 0;
    let sharedTotal = 0;
    const partnerTotals = new Map<string, { name: string; amount: number }>();
    for (const m of effectiveMembers) {
      partnerTotals.set(m.uid, { name: m.displayName, amount: 0 });
    }
    for (const t of transactions) {
      if (t.type !== 'expense') continue;
      for (const p of getTransactionPayments(t, effectiveMembers)) {
        if (p.date < currentMonthBounds.start || p.date > currentMonthBounds.end) continue;
        monthSpent += p.amount;
        if (t.scope === 'shared') {
          sharedTotal += p.amount;
          const prev = partnerTotals.get(p.paidByUid);
          if (prev) prev.amount += p.amount;
          else partnerTotals.set(p.paidByUid, { name: p.paidByName, amount: p.amount });
        }
      }
    }
    monthSpent = Math.round(monthSpent * 100) / 100;
    sharedTotal = Math.round(sharedTotal * 100) / 100;

    const pace = getMonthPaceComparison(transactions, todayDate);

    const totalSavingsAndFds = transactions
      .filter((t) => t.type === 'savings' || t.type === 'fd')
      .reduce((s, t) => s + t.amount, 0);

    const partnerList = Array.from(partnerTotals.values()).sort((a, b) => b.amount - a.amount);
    const splitDiff =
      partnerList.length >= 2
        ? Math.round(sharedTotal / partnerList.length - partnerList[partnerList.length - 1].amount)
        : 0;

    const overdueRecurring = getOverdueRecurring(recurring, todayStr);
    const rolling30End = toISODate(
      new Date(Number(yStr), Number(mStr) - 1, Number(dStr) + 30)
    );
    const rollingWindowEnd = toISODate(
      new Date(Number(yStr), Number(mStr) - 1, Number(dStr) + upcomingWindowDays)
    );
    const next30Occs = projectRecurringInRange(
      recurring,
      todayStr,
      rolling30End,
      todayStr
    );
    const upcomingWindowOccs = next30Occs.filter((o) => o.dueDate <= rollingWindowEnd);
    const upcomingWindowTotal = upcomingWindowOccs.reduce((s, o) => s + o.amount, 0);
    const dueSoon = next30Occs.filter((o) => o.daysUntilDue <= 5);

    const activeEventBooks = categories.filter(
      (c) => isCategoryActive(c) && (c.kind === 'event' || getCategoryScope(c) === 'shared')
    );
    const closedEventBooksCount = categories.filter(
      (c) => !isCategoryActive(c) && (c.kind === 'event' || getCategoryScope(c) === 'shared')
    ).length;
    const eventTotals = activeEventBooks.map((book) => ({
      book,
      total: transactions
        .filter((t) => t.categoryId === book.id)
        .reduce((s, t) => s + t.amount, 0),
    }));

    const pendingBalances = getPendingBalancesSummary(transactions);

    return {
      monthSpent,
      pace,
      totalSavingsAndFds,
      sharedTotal,
      partnerList,
      splitDiff,
      overdueRecurring,
      next30Occs,
      upcomingWindowOccs,
      upcomingWindowTotal,
      dueSoon,
      eventTotals,
      closedEventBooksCount,
      pendingBalances,
    };
  }, [transactions, recurring, categories, effectiveMembers, todayStr, currentMonthBounds, upcomingWindowDays]);

  const openNewTransaction = (opts?: {
    date?: string;
    categoryId?: string;
    prefill?: TransactionPrefill;
  }) => {
    triggerHaptic(8);
    setEditingTx(null);
    setTxPrefill(opts?.prefill || null);
    setDefaultTxDate(opts?.date);
    setDefaultTxCatId(opts?.categoryId);
    setTxModalOpen(true);
  };

  const openEditTransaction = (tx: Transaction) => {
    triggerHaptic(8);
    setEditingTx(tx);
    setTxPrefill(null);
    setDefaultTxDate(undefined);
    setDefaultTxCatId(undefined);
    setTxModalOpen(true);
  };

  if (!authReady || (user && householdId && !household && householdLoading)) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1120] flex items-center justify-center">
        <div className="text-sm font-medium text-slate-500 dark:text-slate-400">
          Loading {APP_TITLE}...
        </div>
      </div>
    );
  }

  if (!user || !householdId || !household || !userProfile) {
    return (
      <MotionConfig reducedMotion="user">
        <AuthGate
          user={user}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          initialInviteCode={pendingInviteCode}
          onConsumePendingInvite={() => {
            clearPendingInvite();
            setPendingInviteCode('');
          }}
          onHouseholdReady={(id) => {
            setHouseholdLoading(true);
            setHouseholdId(id);
            if (userProfile) {
              setUserProfile({ ...userProfile, activeHouseholdId: id });
            }
          }}
        />
        <OfflineIndicator />
      </MotionConfig>
    );
  }

  const currentMember = members.find((m) => m.uid === user.uid);
  const currentName =
    currentMember?.displayName || userProfile.displayName || user.displayName || 'Partner';

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-[21px] h-[21px]" /> },
    { id: 'events', label: 'Books', icon: <BookOpen className="w-[21px] h-[21px]" /> },
    { id: 'recurring', label: 'Recurring', icon: <CalendarClock className="w-[21px] h-[21px]" /> },
    { id: 'ledger', label: 'Ledger', icon: <ListFilter className="w-[21px] h-[21px]" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-[21px] h-[21px]" /> },
  ];

  const handleQuickPayDue = async (recId: string) => {
    const rec = recurring.find((r) => r.id === recId);
    if (!rec) return;
    setQuickPayingId(rec.id);
    try {
      await markRecurringPaid(
        household.id,
        user.uid,
        currentName,
        household.currency,
        rec,
        todayStr
      );
      triggerHaptic(14);
      showToast(`Logged ${rec.title}`);
    } finally {
      setQuickPayingId(null);
    }
  };

  const handleNotificationNavigate = (n: HouseholdNotification) => {
    if (n.targetCategoryId) {
      setFocusedEventId(n.targetCategoryId);
      switchTab('events');
    } else if (n.kind === 'transaction_added') {
      switchTab('ledger');
    } else {
      switchTab('overview');
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen w-full max-w-full bg-[#F8F9FA] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 pb-28 md:pb-12 overflow-x-clip">
        {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
        <header className="sticky top-0 z-30 pt-safe border-b border-slate-200/90 dark:border-slate-800/90 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md no-print">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[52px] md:h-16 flex items-center justify-between gap-4 sm:gap-8">
            <button
              onClick={() => switchTab('overview')}
              className="inline-flex items-baseline gap-1.5 whitespace-nowrap shrink-0 text-left"
            >
              <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                {APP_TITLE}
              </span>
              <span className="text-[11px] font-mono font-medium text-slate-500 dark:text-slate-400">
                v{APP_VERSION}
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => switchTab(item.id)}
                  className={`relative py-2 whitespace-nowrap shrink-0 transition-colors ${
                    activeTab === item.id
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.id === 'events' ? 'Event Books' : item.label}
                  {activeTab === item.id && (
                    <motion.span
                      layoutId="desktopNavIndicator"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute left-0 right-0 bottom-0 h-0.5 bg-teal-600 dark:bg-teal-400 rounded-full"
                    />
                  )}
                </button>
              ))}
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setNudgeTarget(null);
                  setNudgeModalOpen(true);
                }}
                className="min-h-[38px] min-w-[38px] md:min-h-[40px] md:min-w-[40px] flex items-center justify-center rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 active:scale-[0.97] transition-all shrink-0"
                aria-label="Nudge Partner"
                title="Nudge Partner"
              >
                <BellRing className="w-4 h-4" />
              </button>
              <button
                onClick={() => openNewTransaction()}
                className="hidden md:inline-flex min-h-[40px] px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 active:scale-[0.97] transition-all items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Log Entry
              </button>
            </div>
          </div>
        </header>

        <main className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-7 space-y-5 sm:space-y-6">
          {/* QR Deep-Link Connect Banner (when signed-in user scans a partner QR with phone camera) */}
          {pendingInviteCode && pendingInviteCode !== household.inviteCode && (
            <div className="rounded-2xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/90 dark:bg-teal-950/40 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs sm:text-sm font-semibold text-teal-950 dark:text-teal-100">
                  Partner invite QR detected (<span className="font-mono">{pendingInviteCode}</span>)
                </p>
                <p className="text-xs text-teal-800 dark:text-teal-300">
                  Connect your account to this shared household ledger?
                </p>
                {pendingInviteError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 pt-1">
                    {pendingInviteError}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={joiningPendingInvite}
                  onClick={() => {
                    clearPendingInvite();
                    setPendingInviteCode('');
                    setPendingInviteError(null);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-teal-300 dark:border-teal-800 text-xs font-medium text-teal-900 dark:text-teal-200 hover:bg-teal-100/60 dark:hover:bg-teal-900/40"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={joiningPendingInvite}
                  onClick={async () => {
                    setPendingInviteError(null);
                    setJoiningPendingInvite(true);
                    try {
                      const nextId = await joinHouseholdByCode(user, pendingInviteCode);
                      clearPendingInvite();
                      setPendingInviteCode('');
                      setHouseholdId(nextId);
                      setUserProfile((prev) =>
                        prev ? { ...prev, activeHouseholdId: nextId } : prev
                      );
                      switchTab('overview');
                      showToast('Connected to partner household ledger');
                    } catch (err) {
                      setPendingInviteError(
                        err instanceof Error ? err.message : 'Unable to join ledger.'
                      );
                    } finally {
                      setJoiningPendingInvite(false);
                    }
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-60 whitespace-nowrap"
                >
                  {joiningPendingInvite ? 'Connecting...' : 'Connect Now'}
                </button>
              </div>
            </div>
          )}

          {/* App Update Banner */}
          {updateAvailableVersion && updateAvailableVersion !== APP_VERSION && (
            <div className="rounded-2xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/80 dark:bg-teal-950/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-teal-950 dark:text-teal-100">
                  Update v{updateAvailableVersion} is available
                </p>
                <p className="text-xs text-teal-800 dark:text-teal-300">
                  Open Settings to Clear Cache &amp; Reload App for the latest changes.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => switchTab('settings')}
                  className="min-h-[38px] px-3 rounded-xl border border-teal-300 dark:border-teal-800 text-xs font-medium text-teal-900 dark:text-teal-200 hover:bg-teal-100/60 dark:hover:bg-teal-900/40 whitespace-nowrap"
                >
                  Go to Settings
                </button>
                <button
                  type="button"
                  disabled={updatingApp}
                  onClick={() => {
                    setUpdatingApp(true);
                    showToast('Updating app...');
                    void clearCacheAndReloadApp({ markUpdated: true });
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${updatingApp ? 'animate-spin' : ''}`} />
                  {updatingApp ? 'Updating...' : 'Update Now'}
                </button>
              </div>
            </div>
          )}

          {/* Workspace Toolbar */}
          <div className="flex items-center justify-between gap-3 min-w-0 no-print">
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white truncate">
                {household.name}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {effectiveMembers.length} {effectiveMembers.length === 1 ? 'member' : 'partners'} synced · INR
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:block">
                <PWAInstallButton variant="compact" />
              </div>

              <button
                onClick={togglePrivacyMode}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition-all active:scale-95 ${
                  privacyMode
                    ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
                aria-label="Toggle privacy mode"
                title={privacyMode ? 'Show amounts' : 'Hide amounts'}
              >
                {privacyMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>

              <button
                onClick={() => {
                  triggerHaptic(8);
                  setNotifOpen((o) => !o);
                }}
                className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 transition-all relative flex items-center justify-center"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="ml-1 text-[11px] font-mono font-bold text-amber-600 dark:text-amber-400">
                    {unreadCount}
                  </span>
                )}
              </button>

              <button
                onClick={toggleDarkMode}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 transition-all"
                aria-label="Toggle dark mode"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <AnimatePresence mode="wait" custom={tabDirection}>
            {activeTab === 'overview' && (
              <motion.div
                key="overview"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.04 }}
                className="w-full min-w-0 space-y-6"
              >
                {/* 1-Tap Lock-Screen Push Activation Banner */}
                {(!isPushSubscribed || pushPermission !== 'granted') && (
                  <div className="rounded-2xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
                        <Bell className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          Enable Lock-Screen Alerts on this {isIOS ? 'iPhone' : 'Device'}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {isIOS && !isStandalone
                            ? 'To receive alerts when locked, tap Safari Share → "Add to Home Screen", open the app, and tap Enable.'
                            : 'Receive instant alerts on your lock screen when your partner adds entries or sends nudges.'}
                        </p>
                      </div>
                    </div>
                    {(!isIOS || isStandalone) && (
                      <button
                        onClick={handleActivatePush}
                        disabled={activatingPush}
                        className="min-h-[42px] px-4 rounded-xl bg-teal-600 text-white text-xs font-bold hover:bg-teal-700 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 shadow-sm disabled:opacity-60"
                      >
                        {activatingPush ? 'Activating...' : 'Enable Alerts Now'}
                      </button>
                    )}
                  </div>
                )}

                {/* Overdue Obligation Reminder */}
                {dashboardStats.overdueRecurring.length > 0 && (
                  <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 px-4 py-3.5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="text-xs sm:text-sm text-rose-900 dark:text-rose-200 min-w-0">
                        <strong>Overdue obligation:</strong>{' '}
                        {dashboardStats.overdueRecurring[0].title} (
                        <span className="font-mono font-semibold">
                          {formatDisplayMoney(dashboardStats.overdueRecurring[0].amount, household.currency, privacyMode)}
                        </span>
                        ) ·{' '}
                        <span className="font-medium">
                          {frequencyLabel(dashboardStats.overdueRecurring[0].frequency)}
                        </span>{' '}
                        · was due {formatShortDate(dashboardStats.overdueRecurring[0].dueDate)}
                        {dashboardStats.overdueRecurring.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setOverdueExpanded((v) => !v)}
                            className="ml-1.5 inline-flex items-center gap-0.5 font-semibold underline decoration-dotted underline-offset-2 text-rose-800 dark:text-rose-100 hover:text-rose-950 dark:hover:text-white"
                          >
                            {overdueExpanded
                              ? 'Show less'
                              : `+ ${dashboardStats.overdueRecurring.length - 1} more`}
                            {overdueExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {dashboardStats.overdueRecurring.length > 1 && (
                          <button
                            type="button"
                            onClick={() => switchTab('recurring')}
                            className="min-h-[38px] px-3 rounded-xl border border-rose-300 dark:border-rose-800 text-xs font-medium text-rose-900 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 whitespace-nowrap"
                          >
                            View All
                          </button>
                        )}
                        {!overdueExpanded && (
                          <button
                            onClick={() => handleQuickPayDue(dashboardStats.overdueRecurring[0].recurringId)}
                            disabled={quickPayingId === dashboardStats.overdueRecurring[0].recurringId}
                            className="min-h-[38px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            {quickPayingId === dashboardStats.overdueRecurring[0].recurringId
                              ? 'Logging...'
                              : 'Mark Paid'}
                          </button>
                        )}
                      </div>
                    </div>

                    {overdueExpanded && dashboardStats.overdueRecurring.length > 1 && (
                      <div className="pt-2 border-t border-rose-200/80 dark:border-rose-900/60 divide-y divide-rose-200/60 dark:divide-rose-900/40">
                        {dashboardStats.overdueRecurring.map((occ) => (
                          <div
                            key={`overdue-exp-${occ.recurringId}-${occ.dueDate}`}
                            className="py-2 flex items-center justify-between gap-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-rose-950 dark:text-rose-100 truncate">
                                {occ.title}
                              </p>
                              <p className="text-[11px] text-rose-800/90 dark:text-rose-300/90 truncate">
                                Due {formatShortDate(occ.dueDate)} · {frequencyLabel(occ.frequency)} · {occ.categoryName}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-bold text-rose-950 dark:text-rose-100">
                                {formatDisplayMoney(occ.amount, household.currency, privacyMode)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleQuickPayDue(occ.recurringId)}
                                disabled={quickPayingId === occ.recurringId}
                                className="min-h-[32px] px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                              >
                                {quickPayingId === occ.recurringId ? '...' : 'Mark Paid'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Gentle 5-Day Upcoming Obligation Reminder */}
                {dashboardStats.dueSoon.length > 0 && (
                  <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3.5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200 min-w-0">
                        <strong>Upcoming within 5 days:</strong>{' '}
                        {dashboardStats.dueSoon[0].title} (
                        <span className="font-mono font-semibold">
                          {formatDisplayMoney(dashboardStats.dueSoon[0].amount, household.currency, privacyMode)}
                        </span>
                        ) ·{' '}
                        <span className="font-medium">
                          {frequencyLabel(dashboardStats.dueSoon[0].frequency)}
                        </span>{' '}
                        on {formatShortDate(dashboardStats.dueSoon[0].dueDate)}
                        {dashboardStats.dueSoon.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setDueSoonExpanded((v) => !v)}
                            className="ml-1.5 inline-flex items-center gap-0.5 font-semibold underline decoration-dotted underline-offset-2 text-amber-950 dark:text-amber-100 hover:text-amber-700 dark:hover:text-white"
                          >
                            {dueSoonExpanded
                              ? 'Show less'
                              : `+ ${dashboardStats.dueSoon.length - 1} more`}
                            {dueSoonExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setRecurringScheduleWindow(5);
                            switchTab('recurring');
                          }}
                          className="min-h-[38px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 whitespace-nowrap"
                        >
                          View 5d Schedule →
                        </button>
                        {!dueSoonExpanded && (
                          <button
                            onClick={() => handleQuickPayDue(dashboardStats.dueSoon[0].recurringId)}
                            disabled={quickPayingId === dashboardStats.dueSoon[0].recurringId}
                            className="min-h-[38px] px-3.5 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            {quickPayingId === dashboardStats.dueSoon[0].recurringId
                              ? 'Logging...'
                              : 'Mark Paid'}
                          </button>
                        )}
                      </div>
                    </div>

                    {dueSoonExpanded && dashboardStats.dueSoon.length > 1 && (
                      <div className="pt-2 border-t border-amber-200/80 dark:border-amber-900/60 divide-y divide-amber-200/60 dark:divide-amber-900/40">
                        {dashboardStats.dueSoon.map((occ) => (
                          <div
                            key={`duesoon-exp-${occ.recurringId}-${occ.dueDate}`}
                            className="py-2 flex items-center justify-between gap-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-amber-950 dark:text-amber-100 truncate">
                                {occ.title}
                              </p>
                              <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 truncate">
                                {formatShortDate(occ.dueDate)} ·{' '}
                                {occ.daysUntilDue === 0
                                  ? 'Due today'
                                  : occ.daysUntilDue === 1
                                    ? 'Tomorrow'
                                    : `In ${occ.daysUntilDue}d`}{' '}
                                · {frequencyLabel(occ.frequency)} · {occ.categoryName}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-bold text-amber-950 dark:text-amber-100">
                                {formatDisplayMoney(occ.amount, household.currency, privacyMode)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleQuickPayDue(occ.recurringId)}
                                disabled={quickPayingId === occ.recurringId}
                                className="min-h-[32px] px-2.5 rounded-lg bg-amber-600 text-white text-[11px] font-semibold hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                              >
                                {quickPayingId === occ.recurringId ? '...' : 'Mark Paid'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Pending Advance Balances Summary Bar (up to 3 items shown per line + toggle) */}
                {dashboardStats.pendingBalances.count > 0 && (() => {
                  const allPending = dashboardStats.pendingBalances.items;
                  const visiblePending = pendingBalancesExpanded ? allPending : allPending.slice(0, 3);
                  const hiddenCount = Math.max(0, allPending.length - 3);
                  return (
                    <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 text-xs sm:text-sm text-amber-950 dark:text-amber-100">
                          <strong>Pending Advance Balances:</strong>{' '}
                          <span className="font-mono font-bold">
                            {formatDisplayMoney(dashboardStats.pendingBalances.pendingTotal, household.currency, privacyMode)}
                          </span>{' '}
                          remaining across {dashboardStats.pendingBalances.count}{' '}
                          {dashboardStats.pendingBalances.count === 1 ? 'entry' : 'entries'}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setLedgerPendingOnly(true);
                            switchTab('ledger');
                          }}
                          className="text-xs font-semibold text-amber-900 dark:text-amber-200 hover:underline whitespace-nowrap"
                        >
                          Open in Ledger →
                        </button>
                      </div>

                      <div className="divide-y divide-amber-200/70 dark:divide-amber-900/50">
                        {visiblePending.map((tx) => {
                          const rem = getTransactionBalance(tx);
                          return (
                            <div
                              key={tx.id}
                              className="py-2 flex items-center justify-between gap-2.5 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-amber-950 dark:text-amber-100 truncate">
                                  {tx.title}
                                </p>
                                <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 truncate">
                                  {tx.categoryName}
                                  {tx.balanceDueDate
                                    ? ` · Due ${formatShortDate(tx.balanceDueDate)}`
                                    : ''}
                                  {tx.amount <= 0 ? ' · ₹0 advance' : ` · Paid ${formatDisplayMoney(tx.amount, household.currency, privacyMode)}`}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono font-bold text-amber-950 dark:text-amber-100">
                                  {formatDisplayMoney(rem, household.currency, privacyMode)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openEditTransaction(tx)}
                                  className="min-h-[32px] px-3 rounded-lg bg-amber-600 text-white text-[11px] font-semibold hover:bg-amber-700 active:scale-[0.98] transition-all whitespace-nowrap"
                                >
                                  Pay Balance
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {hiddenCount > 0 && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => setPendingBalancesExpanded((v) => !v)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:underline"
                          >
                            {pendingBalancesExpanded ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                Show less
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" />
                                Show {hiddenCount} more pending {hiddenCount === 1 ? 'entry' : 'entries'}
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 4-Column KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
                  <div className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Spent This Month</p>
                    <p className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                      {formatDisplayMoney(dashboardStats.monthSpent, household.currency, privacyMode)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {dashboardStats.pace.deltaPct !== null
                        ? `${dashboardStats.pace.deltaPct <= 0 ? '↓' : '↑'} ${Math.abs(
                            dashboardStats.pace.deltaPct
                          )}% vs last month`
                        : 'Actual logged outflow'}
                    </p>
                  </div>

                  <button
                    onClick={() => switchTab('recurring')}
                    className="min-w-0 text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-teal-500 active:scale-[0.99] transition-all"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      Upcoming (Next {upcomingWindowDays}d)
                    </p>
                    <p className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 truncate">
                      {formatDisplayMoney(dashboardStats.upcomingWindowTotal, household.currency, privacyMode)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {dashboardStats.upcomingWindowOccs.length} scheduled in next {upcomingWindowDays} days
                    </p>
                  </button>

                  <div className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      Savings, MF &amp; FDs
                    </p>
                    <p className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
                      {formatDisplayMoney(dashboardStats.totalSavingsAndFds, household.currency, privacyMode)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                      Cumulative invested
                    </p>
                  </div>

                  <button
                    onClick={() =>
                      dashboardStats.partnerList.length >= 2 && dashboardStats.splitDiff > 0
                        ? switchTab('events')
                        : switchTab('ledger')
                    }
                    className="min-w-0 text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-teal-500 active:scale-[0.99] transition-all"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {dashboardStats.partnerList.length >= 2 && dashboardStats.splitDiff > 0
                        ? 'Shared Fair-Share Split'
                        : 'Shared This Month'}
                    </p>
                    <p className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400 truncate">
                      {dashboardStats.partnerList.length >= 2 && dashboardStats.splitDiff > 0
                        ? formatDisplayMoney(dashboardStats.splitDiff, household.currency, privacyMode)
                        : formatDisplayMoney(dashboardStats.sharedTotal, household.currency, privacyMode)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {dashboardStats.partnerList.length >= 2 && dashboardStats.splitDiff > 0
                        ? `${dashboardStats.partnerList[1].name} → ${dashboardStats.partnerList[0].name}`
                        : 'Across shared entries'}
                    </p>
                  </button>
                </div>

                {/* Tabbed Analytics Charts + Upcoming Date-wise Deductions */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <section className="lg:col-span-7 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
                    <HomepageAnalyticsHub
                      transactions={transactions}
                      categories={categories}
                      members={effectiveMembers}
                      currency={household.currency}
                      privacyMode={privacyMode}
                      onSelectCategory={(catId) => {
                        const matched = categories.find((c) => c.id === catId);
                        if (matched) {
                          setFocusedEventId(matched.id);
                          switchTab('events');
                        } else {
                          switchTab('ledger');
                        }
                      }}
                      onOpenBooks={() => switchTab('events')}
                    />
                  </section>

                  <section className="lg:col-span-5 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                          Coming Up (Next {upcomingWindowDays} Days)
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Rolling EMIs, SIPs, insurance &amp; scheduled bills
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                          {([10, 15, 30] as const).map((days) => (
                            <button
                              key={days}
                              type="button"
                              onClick={() => setUpcomingWindowDays(days)}
                              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                upcomingWindowDays === days
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                              }`}
                            >
                              {days}d
                            </button>
                          ))}
                        </div>
                        <button
                          onClick={() => switchTab('recurring')}
                          className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap"
                        >
                          Manage
                        </button>
                      </div>
                    </div>

                    {dashboardStats.upcomingWindowOccs.length === 0 ? (
                      <div className="py-10 text-center space-y-2">
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          {recurring.filter((r) => r.isActive).length === 0
                            ? 'No active recurring rules scheduled yet.'
                            : `No deductions due in the next ${upcomingWindowDays} days.`}
                        </p>
                        {upcomingWindowDays < 30 && dashboardStats.next30Occs.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setUpcomingWindowDays(30)}
                            className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                          >
                            Show {dashboardStats.next30Occs.length} due in next 30 days
                          </button>
                        ) : (
                          <button
                            onClick={() => switchTab('recurring')}
                            className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                          >
                            Add monthly SIP, loan EMI, insurance, or subscription
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {dashboardStats.upcomingWindowOccs.slice(0, 6).map((occ) => (
                          <div
                            key={`${occ.recurringId}-${occ.dueDate}`}
                            className="py-3 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                {occ.title}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                {formatShortDate(occ.dueDate)} ·{' '}
                                {occ.daysUntilDue === 0
                                  ? 'Due today'
                                  : occ.daysUntilDue === 1
                                    ? 'Tomorrow'
                                    : `In ${occ.daysUntilDue}d`}{' '}
                                · {frequencyLabel(occ.frequency)} · {occ.categoryName}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-sm font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                                {formatDisplayMoney(occ.amount, household.currency, privacyMode)}
                              </span>
                              <button
                                type="button"
                                disabled={quickPayingId === occ.recurringId}
                                onClick={() => handleQuickPayDue(occ.recurringId)}
                                className="min-h-[32px] px-2.5 rounded-lg bg-teal-600 text-white text-[11px] font-semibold hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap"
                              >
                                {quickPayingId === occ.recurringId ? '...' : 'Mark Paid'}
                              </button>
                            </div>
                          </div>
                        ))}
                        {dashboardStats.upcomingWindowOccs.length > 6 && (
                          <div className="pt-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => switchTab('recurring')}
                              className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                            >
                              View all {dashboardStats.upcomingWindowOccs.length} upcoming deductions →
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </div>

                {/* Weekly / Monthly / Calendar / Yearly View */}
                <CalendarTimelineView
                  transactions={transactions}
                  recurring={recurring}
                  categories={categories}
                  currency={household.currency}
                  privacyMode={privacyMode}
                  onAddOnDate={(dateStr) => openNewTransaction({ date: dateStr })}
                  onEditTx={openEditTransaction}
                  onOpenMonthInLedger={(y, m0) => {
                    const bounds = getMonthBounds(y, m0);
                    setLedgerDateRange({ from: bounds.start, to: bounds.end });
                    switchTab('ledger');
                  }}
                />

                {/* Active Event Books */}
                <section className="w-full min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                        Active Events &amp; Shared Books
                      </h2>
                      {dashboardStats.closedEventBooksCount > 0 && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Showing ongoing books · {dashboardStats.closedEventBooksCount} completed in Event Books
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        onClick={() => switchTab('ledger')}
                        className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 hover:underline whitespace-nowrap"
                      >
                        Open Ledger
                      </button>
                      <button
                        onClick={() => switchTab('events')}
                        className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap"
                      >
                        View All
                      </button>
                    </div>
                  </div>
                  {dashboardStats.eventTotals.length === 0 ? (
                    <div className="py-6 text-center space-y-1.5">
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        No active shared events or books right now.
                      </p>
                      <button
                        type="button"
                        onClick={() => switchTab('events')}
                        className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
                      >
                        View all books (including completed) →
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {dashboardStats.eventTotals.map(({ book, total }) => {
                        const pct =
                          book.budgetLimit > 0
                            ? Math.min(100, Math.round((total / book.budgetLimit) * 100))
                            : 0;
                        return (
                          <button
                            key={book.id}
                            onClick={() => {
                              setFocusedEventId(book.id);
                              switchTab('events');
                            }}
                            className="w-full text-left rounded-xl border border-slate-100 dark:border-slate-800 p-3.5 space-y-2 hover:border-teal-500/60 transition-colors group"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0"
                                  style={{ backgroundColor: book.color }}
                                >
                                  <CategoryIcon icon={book.icon} className="w-3.5 h-3.5" />
                                </span>
                                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                                  {book.name}
                                </span>
                              </div>
                              <span className="text-sm font-mono tabular-nums font-bold text-slate-900 dark:text-white shrink-0">
                                {formatDisplayMoney(total, household.currency, privacyMode)}
                              </span>
                            </div>
                            {book.budgetLimit > 0 && (
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{ width: `${Math.max(4, pct)}%`, backgroundColor: book.color }}
                                />
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              </motion.div>
            )}

            {activeTab === 'events' && (
              <motion.div
                key="events"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.04 }}
                className="w-full min-w-0"
              >
                <EventBooksView
                  householdId={household.id}
                  currentUid={user.uid}
                  currency={household.currency}
                  privacyMode={privacyMode}
                  categories={categories}
                  transactions={transactions}
                  recurring={recurring}
                  members={effectiveMembers}
                  initialCategoryId={focusedEventId}
                  onAddTxForCategory={(categoryId) => openNewTransaction({ categoryId })}
                  onOpenNudge={(target) => {
                    triggerHaptic(8);
                    setNudgeTarget(target);
                    setNudgeModalOpen(true);
                  }}
                  onSettleUp={({ categoryId, categoryName, fromUid, toName, amount }) =>
                    openNewTransaction({
                      categoryId,
                      prefill: {
                        title: `Fair-Share Settlement (${categoryName})`,
                        amount,
                        categoryId,
                        paidByUid: fromUid,
                        type: 'expense',
                        scope: 'shared',
                        notes: `Settling 50/50 split with ${toName}`,
                      },
                    })
                  }
                  onEditTx={openEditTransaction}
                  onSuccessToast={showToast}
                />
              </motion.div>
            )}

            {activeTab === 'recurring' && (
              <motion.div
                key="recurring"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.04 }}
                className="w-full min-w-0"
              >
                <RecurringCashflowView
                  household={household}
                  currentUid={user.uid}
                  currentName={currentName}
                  privacyMode={privacyMode}
                  members={effectiveMembers}
                  categories={categories}
                  recurring={recurring}
                  transactions={transactions}
                  initialScheduleWindow={recurringScheduleWindow}
                  onScheduleWindowChange={setRecurringScheduleWindow}
                  onSuccessToast={showToast}
                />
              </motion.div>
            )}

            {activeTab === 'ledger' && (
              <motion.div
                key="ledger"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.04 }}
                className="w-full min-w-0"
              >
                <LedgerHistoryView
                  householdId={household.id}
                  householdName={household.name}
                  currency={household.currency}
                  privacyMode={privacyMode}
                  transactions={transactions}
                  categories={categories}
                  recurring={recurring}
                  members={effectiveMembers}
                  initialPendingOnly={ledgerPendingOnly}
                  onPendingFilterChange={setLedgerPendingOnly}
                  initialDateRange={ledgerDateRange}
                  onDateRangeChange={setLedgerDateRange}
                  onEditTx={openEditTransaction}
                  onRepeatTx={(tx) =>
                    openNewTransaction({
                      date: todayStr,
                      categoryId: tx.categoryId,
                      prefill: {
                        title: tx.title,
                        amount: tx.amount,
                        categoryId: tx.categoryId,
                        paidByUid: tx.paidByUid,
                        type: tx.type,
                        scope: tx.scope,
                        notes: tx.notes,
                      },
                    })
                  }
                  onSuccessToast={showToast}
                />
              </motion.div>
            )}

            {activeTab === 'settings' && (
              <motion.div
                key="settings"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.04 }}
                className="w-full min-w-0"
              >
                <SettingsView
                  household={household}
                  userProfile={userProfile}
                  members={members}
                  collaborators={collaborators}
                  effectiveMembers={effectiveMembers}
                  categories={categories}
                  transactions={transactions}
                  recurring={recurring}
                  darkMode={darkMode}
                  onToggleDarkMode={toggleDarkMode}
                  pushSupported={pushSupported}
                  pushPermission={pushPermission}
                  isPushSubscribed={isPushSubscribed}
                  isEphemeralVapid={isEphemeralVapid}
                  firestoreSyncOk={firestoreSyncOk}
                  pushRulesMissing={pushRulesMissing}
                  pushEndpoint={pushEndpoint}
                  registeredDevices={pushSubscriptions}
                  isIOS={isIOS}
                  isStandalone={isStandalone}
                  onSubscribeWebPush={() => subscribeToWebPush(household.id, user.uid)}
                  onReRegisterWebPush={() => reRegisterWebPush(household.id, user.uid)}
                  onSendTestPush={sendTestPush}
                  onSendPartnerTestPush={() =>
                    sendPartnerTestPush(household.id, user.uid, currentName)
                  }
                  onRequestPushPermission={requestPushPermission}
                  onTestNotification={() => {
                    showNotification(
                      'MoneyLedger Alerts Active',
                      'You will receive real-time alerts whenever your partner adds an entry or sends a nudge.',
                      { tag: 'moneyledger-test' }
                    );
                    presentBanner(
                      {
                        variant: 'partner',
                        title: 'Partner Alerts Ready',
                        subtitle:
                          'Real-time updates & contribution nudges will slide in here and notify your phone.',
                      },
                      5000
                    );
                  }}
                  onSwitchHousehold={(id) => {
                    setHouseholdId(id);
                    if (!id) {
                      setHousehold(null);
                      setUserProfile((prev) =>
                        prev ? { ...prev, activeHouseholdId: '' } : prev
                      );
                    } else {
                      switchTab('overview');
                    }
                  }}
                  onSuccessToast={showToast}
                  updateAvailableVersion={updateAvailableVersion}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Mobile Thumb-Zone Floating Log Entry Button (Bottom Right) */}
        {!txModalOpen && !nudgeModalOpen && !notifOpen && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => openNewTransaction()}
            className="md:hidden fixed right-4 bottom-[calc(74px+env(safe-area-inset-bottom))] z-40 w-11 h-11 rounded-xl bg-teal-600 hover:bg-teal-700 text-white shadow-md shadow-teal-950/20 dark:shadow-black/40 flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 no-print"
            aria-label="Log Entry"
            title="Log Entry"
          >
            <Plus className="w-5 h-5 stroke-[2.5]" />
          </motion.button>
        )}

        {/* Native-Style Mobile Bottom Navigation Dock */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-t border-slate-200/90 dark:border-slate-800/90 grid grid-cols-5 items-center no-print shadow-[0_-4px_20px_rgba(0,0,0,0.04)] dark:shadow-none"
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <motion.button
                key={item.id}
                whileTap={{ scale: 0.9 }}
                onClick={() => switchTab(item.id)}
                className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'text-teal-600 dark:text-teal-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobileNavIndicator"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                    className="absolute top-0 w-9 h-0.5 rounded-full bg-teal-600 dark:bg-teal-400"
                  />
                )}
                <motion.span
                  animate={{ y: active ? -1 : 0, scale: active ? 1.08 : 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                  className={`px-3 py-1 rounded-xl transition-colors ${
                    active ? 'bg-teal-50 dark:bg-teal-950/60' : ''
                  }`}
                >
                  {item.icon}
                </motion.span>
                <span className="text-[10px] font-semibold tracking-tight leading-none">
                  {item.label}
                </span>
              </motion.button>
            );
          })}
        </nav>

        <TransactionModal
          isOpen={txModalOpen}
          onClose={() => setTxModalOpen(false)}
          householdId={household.id}
          currentUid={user.uid}
          currentName={currentName}
          currency={household.currency}
          members={effectiveMembers}
          categories={categories}
          recurring={recurring}
          editingTx={editingTx}
          prefill={txPrefill}
          defaultDate={defaultTxDate}
          defaultCategoryId={defaultTxCatId}
          recentTransactions={transactions}
          onSuccessToast={showToast}
        />

        <NudgePartnerModal
          isOpen={nudgeModalOpen}
          onClose={() => setNudgeModalOpen(false)}
          householdId={household.id}
          currentUid={user.uid}
          currentName={currentName}
          currency={household.currency}
          members={effectiveMembers}
          targetCategory={nudgeTarget}
          overallSharedSpent={dashboardStats.sharedTotal}
          overallSharedGap={dashboardStats.splitDiff}
          onSuccessToast={showToast}
        />

        <NotificationSheet
          isOpen={notifOpen}
          onClose={() => setNotifOpen(false)}
          notifications={notifications}
          currentUid={user.uid}
          currency={household.currency}
          onMarkAllRead={() => markNotificationsRead(household.id, user.uid, notifications)}
          onClearAll={async () => {
            try {
              await clearAllNotifications(household.id, notifications);
              showToast('Notifications cleared');
            } catch {
              showToast('Unable to clear notifications');
            }
          }}
          onSelectNotification={handleNotificationNavigate}
        />

        <LiveNotificationBanner
          banner={liveBanner}
          currency={household.currency}
          onDismiss={() => setLiveBanner(null)}
          onViewBook={(catId) => {
            if (catId) {
              setFocusedEventId(catId);
              switchTab('events');
            } else {
              switchTab('ledger');
            }
          }}
          onLogShare={(catId, amt) => {
            openNewTransaction({
              categoryId: catId,
              prefill: {
                title: 'Partner Share Contribution',
                amount: amt,
                categoryId: catId,
                type: 'expense',
                scope: 'shared',
              },
            });
          }}
        />

        <OfflineIndicator />
      </div>
    </MotionConfig>
  );
}
