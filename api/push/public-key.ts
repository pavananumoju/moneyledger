import { allowMethod, getVapidConfig, type VercelReq, type VercelRes } from '../_lib/pushServer.js';

export default function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'GET')) return;
  const { publicKey, isEphemeralVapid } = getVapidConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ publicKey, isEphemeralVapid });
}
