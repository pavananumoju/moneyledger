import {
  allowMethod,
  authenticateRequest,
  getVapidConfig,
  isValidPushSubscription,
  loadWarmSubscriptions,
  readJsonBody,
  saveWarmSubscriptions,
  type StoredSubscription,
  type VercelReq,
  type VercelRes,
} from '../_lib/pushServer.js';

export default async function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'POST')) return;
  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  const { householdId, subscription } = await readJsonBody<{
    householdId?: string;
    subscription?: unknown;
  }>(req);

  if (
    !householdId ||
    typeof householdId !== 'string' ||
    householdId.length > 128 ||
    !isValidPushSubscription(subscription)
  ) {
    res.status(400).json({ error: 'Invalid or missing subscription details' });
    return;
  }

  const subs = loadWarmSubscriptions();
  const existingIdx = subs.findIndex((s) => s.subscription.endpoint === subscription.endpoint);

  const record: StoredSubscription = {
    id: `${auth.uid}_${Date.now()}`,
    householdId,
    uid: auth.uid,
    subscription,
    updatedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    subs[existingIdx] = record;
  } else {
    subs.push(record);
  }

  saveWarmSubscriptions(subs);
  const { isEphemeralVapid } = getVapidConfig();
  const householdCount = subs.filter((s) => s.householdId === householdId).length;
  res.status(200).json({ ok: true, count: householdCount, isEphemeralVapid });
}
