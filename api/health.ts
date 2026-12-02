import { allowMethod, type VercelReq, type VercelRes } from './_lib/pushServer.js';

export default function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'GET')) return;
  res.status(200).json({ ok: true, service: 'moneyledger-api', platform: 'vercel' });
}
