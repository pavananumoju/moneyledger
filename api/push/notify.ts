import type { PushSubscription } from 'web-push';
import {
  allowMethod,
  authenticateRequest,
  deleteFirestoreDoc,
  fetchFirestoreSubscriptions,
  getVapidConfig,
  HIGH_PRIORITY_PUSH_OPTIONS,
  isValidPushSubscription,
  loadWarmSubscriptions,
  readJsonBody,
  saveWarmSubscriptions,
  type VercelReq,
  type VercelRes,
  webPush,
} from '../_lib/pushServer.js';

export default async function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'POST')) return;
  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  const {
    householdId,
    senderEndpoint,
    title,
    body,
    tag,
    data,
    subscriptions: clientSubscriptions,
  } = await readJsonBody<{
    householdId?: string;
    senderEndpoint?: string | null;
    title?: string;
    body?: string;
    tag?: string;
    data?: Record<string, unknown>;
    subscriptions?: Array<{ uid?: string; subscription?: unknown }>;
  }>(req);

  if (!householdId || typeof householdId !== 'string' || !title || typeof title !== 'string') {
    res.status(400).json({ error: 'Missing notification payload' });
    return;
  }

  getVapidConfig();

  const senderUid = auth.uid;
  const warmSubs = loadWarmSubscriptions();
  const cloudSubs = await fetchFirestoreSubscriptions(householdId, auth.token);

  const docNameByEndpoint = new Map<string, string>();
  const mergedByEndpoint = new Map<string, { uid: string; subscription: PushSubscription }>();

  for (const s of warmSubs) {
    if (s.householdId === householdId && isValidPushSubscription(s.subscription)) {
      mergedByEndpoint.set(s.subscription.endpoint, {
        uid: s.uid,
        subscription: s.subscription,
      });
    }
  }

  if (Array.isArray(clientSubscriptions)) {
    for (const entry of clientSubscriptions.slice(0, 25)) {
      if (entry && isValidPushSubscription(entry.subscription)) {
        mergedByEndpoint.set(entry.subscription.endpoint, {
          uid: typeof entry.uid === 'string' ? entry.uid : '',
          subscription: entry.subscription,
        });
      }
    }
  }

  for (const s of cloudSubs) {
    docNameByEndpoint.set(s.subscription.endpoint, s.docName);
    mergedByEndpoint.set(s.subscription.endpoint, {
      uid: s.uid,
      subscription: s.subscription,
    });
  }

  const allHouseholdTargets = Array.from(mergedByEndpoint.values());
  const hasOtherMembers = allHouseholdTargets.some((t) => t.uid && t.uid !== senderUid);

  const targets = allHouseholdTargets
    .filter((t) => {
      if (senderEndpoint && t.subscription.endpoint === senderEndpoint) {
        return false;
      }
      if (!senderEndpoint && hasOtherMembers && t.uid === senderUid) {
        return false;
      }
      return true;
    })
    .slice(0, 20);

  if (targets.length === 0) {
    res.status(200).json({
      sent: 0,
      failed: 0,
      totalTargets: 0,
      deadEndpoints: [],
      reason: 'No other subscribed devices found for this household',
    });
    return;
  }

  const safeTitle = title.trim().slice(0, 120);
  const safeBody = (typeof body === 'string' ? body.trim() : 'New partner finance activity').slice(
    0,
    320
  );
  const safeTag =
    typeof tag === 'string' && tag.trim()
      ? tag.trim().slice(0, 80)
      : `ml-alert-${Date.now()}`;

  const payload = JSON.stringify({
    title: safeTitle,
    body: safeBody,
    data: data && typeof data === 'object' ? data : { url: '/' },
    tag: safeTag,
  });

  const deadEndpoints = new Set<string>();
  let sentCount = 0;
  let failedCount = 0;

  await Promise.allSettled(
    targets.map(async (target) => {
      try {
        await webPush.sendNotification(target.subscription, payload, HIGH_PRIORITY_PUSH_OPTIONS);
        sentCount++;
      } catch (err: unknown) {
        failedCount++;
        const pushErr = err as { statusCode?: number; body?: string; message?: string };
        const statusCode = pushErr?.statusCode;
        console.warn(
          `[MoneyLedger Push] Delivery failed (${statusCode || 'err'}) for endpoint ${target.subscription.endpoint.slice(0, 48)}...:`,
          pushErr?.body || pushErr?.message || err
        );
        if (statusCode === 410 || statusCode === 404) {
          deadEndpoints.add(target.subscription.endpoint);
        }
      }
    })
  );

  if (deadEndpoints.size > 0) {
    saveWarmSubscriptions(warmSubs.filter((s) => !deadEndpoints.has(s.subscription.endpoint)));
    await Promise.allSettled(
      Array.from(deadEndpoints).map(async (ep) => {
        const docName = docNameByEndpoint.get(ep);
        if (docName) {
          await deleteFirestoreDoc(docName, auth.token);
        }
      })
    );
  }

  res.status(200).json({
    sent: sentCount,
    failed: failedCount,
    totalTargets: targets.length,
    deadEndpoints: Array.from(deadEndpoints),
  });
}
