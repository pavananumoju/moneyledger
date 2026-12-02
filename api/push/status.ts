import {
  allowMethod,
  authenticateRequest,
  fetchFirestoreSubscriptions,
  getVapidConfig,
  loadWarmSubscriptions,
  type VercelReq,
  type VercelRes,
} from '../_lib/pushServer.js';

export default async function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'GET')) return;
  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  const rawHouseholdId = req.query?.householdId;
  const householdId = (Array.isArray(rawHouseholdId) ? rawHouseholdId[0] : rawHouseholdId || '').trim();

  const warmSubs = loadWarmSubscriptions();
  const endpoints = new Set<string>();

  if (householdId) {
    for (const s of warmSubs) {
      if (s.householdId === householdId && s.subscription?.endpoint) {
        endpoints.add(s.subscription.endpoint);
      }
    }
    const cloudSubs = await fetchFirestoreSubscriptions(householdId, auth.token);
    for (const s of cloudSubs) {
      endpoints.add(s.subscription.endpoint);
    }
  }

  const { isEphemeralVapid } = getVapidConfig();
  res.status(200).json({
    ok: true,
    serverCachedCount: endpoints.size,
    isEphemeralVapid,
  });
}
