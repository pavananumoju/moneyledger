import {
  allowMethod,
  authenticateRequest,
  getVapidConfig,
  HIGH_PRIORITY_PUSH_OPTIONS,
  isValidPushSubscription,
  readJsonBody,
  type VercelReq,
  type VercelRes,
  webPush,
} from '../_lib/pushServer.js';

export default async function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'POST')) return;
  const auth = await authenticateRequest(req, res);
  if (!auth) return;

  const { subscription, delaySeconds } = await readJsonBody<{
    subscription?: unknown;
    delaySeconds?: number;
  }>(req);

  if (!isValidPushSubscription(subscription)) {
    res.status(400).json({ error: 'Invalid push subscription details' });
    return;
  }

  getVapidConfig();

  const payload = JSON.stringify({
    title: 'MoneyLedger Alert',
    body: 'Lock-screen push is working! Your phone will wake when partner entries or nudges arrive.',
    tag: `ml-test-${Date.now()}`,
    data: { url: '/' },
  });

  // Await delay before sending so Vercel serverless does not freeze before notification delivery
  const delayMs = Math.max(0, Math.min(8, Number(delaySeconds) || 0)) * 1000;
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  try {
    await webPush.sendNotification(subscription, payload, HIGH_PRIORITY_PUSH_OPTIONS);
    res.status(200).json({
      ok: true,
      ...(delayMs > 0 ? { scheduledInSeconds: delayMs / 1000 } : {}),
    });
  } catch (err: unknown) {
    const pushErr = err as { statusCode?: number; body?: string; message?: string };
    console.warn(
      '[MoneyLedger Push] Test push failed:',
      pushErr.statusCode || '',
      pushErr.body || pushErr.message || err
    );
    res.status(500).json({ error: pushErr.message || 'Push delivery failed' });
  }
}
