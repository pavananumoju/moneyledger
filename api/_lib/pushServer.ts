import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as webPush from 'web-push';
import type { PushSubscription } from 'web-push';

export interface VercelReq {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  on?: (event: string, listener: (chunk: Buffer | string) => void) => void;
}

export interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
  send: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

export const HIGH_PRIORITY_PUSH_OPTIONS = {
  TTL: 86400,
  urgency: 'high' as const,
};

interface FirebaseProjectInfo {
  projectId: string;
  databaseId: string;
}

function loadFirebaseProjectInfo(): FirebaseProjectInfo {
  let projectId = (process.env.FIREBASE_PROJECT_ID || 'gcp-nestledger').trim();
  let databaseId = (
    process.env.FIREBASE_DATABASE_ID || 'ai-studio-6d07e6bf-f41e-41b6-bde1-f4c2e2979d64'
  ).trim();

  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (!process.env.FIREBASE_PROJECT_ID && parsed.projectId) {
        projectId = parsed.projectId;
      }
      if (!process.env.FIREBASE_DATABASE_ID && parsed.firestoreDatabaseId) {
        databaseId = parsed.firestoreDatabaseId;
      }
    }
  } catch {
    // Keep defaults when config file is absent in isolated lambda bundle
  }

  return { projectId, databaseId };
}

export const FIREBASE_INFO = loadFirebaseProjectInfo();

interface VapidState {
  publicKey: string;
  privateKey: string;
  isEphemeralVapid: boolean;
}

let cachedVapid: VapidState | null = null;

export function getVapidConfig(): VapidState {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();

  if (envPublic && envPrivate) {
    if (!cachedVapid || cachedVapid.publicKey !== envPublic || cachedVapid.privateKey !== envPrivate) {
      webPush.setVapidDetails('mailto:support@moneyledger.app', envPublic, envPrivate);
      cachedVapid = {
        publicKey: envPublic,
        privateKey: envPrivate,
        isEphemeralVapid: false,
      };
    }
    return cachedVapid;
  }

  if (!cachedVapid) {
    const generated = webPush.generateVAPIDKeys();
    webPush.setVapidDetails('mailto:support@moneyledger.app', generated.publicKey, generated.privateKey);
    cachedVapid = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      isEphemeralVapid: true,
    };
    console.warn(
      '[MoneyLedger Push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY missing in Vercel env vars; using ephemeral key.'
    );
  }

  return cachedVapid;
}

export { webPush };

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase auth certificates (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + Math.max(300, maxAgeSec) * 1000;
  return cachedCerts;
}

function decodeBase64Url(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(normalized + padding, 'base64');
}

export async function verifyFirebaseIdToken(
  token: string
): Promise<{ uid: string; email?: string } | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf-8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf-8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
    if (payload.aud !== FIREBASE_INFO.projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_INFO.projectId}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    const certs = await getFirebasePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();

    const sigBuf = decodeBase64Url(parts[2]);
    if (!verifier.verify(cert, sigBuf)) return null;

    return { uid: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}

export async function authenticateRequest(
  req: VercelReq,
  res: VercelRes
): Promise<{ uid: string; token: string } | null> {
  const rawHeader = req.headers.authorization;
  const authHeader = Array.isArray(rawHeader) ? rawHeader[0] || '' : rawHeader || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  const token = authHeader.slice(7).trim();
  const decoded = await verifyFirebaseIdToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
    return null;
  }
  return { uid: decoded.uid, token };
}

export function allowMethod(req: VercelReq, res: VercelRes, expected: 'GET' | 'POST'): boolean {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return false;
  }
  if (req.method !== expected) {
    res.setHeader('Allow', expected);
    res.status(405).json({ error: `Method ${req.method || 'UNKNOWN'} not allowed` });
    return false;
  }
  return true;
}

export async function readJsonBody<T = Record<string, unknown>>(req: VercelReq): Promise<T> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as T;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as T;
    } catch {
      return {} as T;
    }
  }
  if (Buffer.isBuffer(req.body)) {
    try {
      return JSON.parse(req.body.toString('utf-8')) as T;
    } catch {
      return {} as T;
    }
  }
  if (typeof req.on !== 'function') {
    return {} as T;
  }
  return new Promise<T>((resolve) => {
    const chunks: Buffer[] = [];
    req.on!('data', (chunk) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on!('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve((raw ? JSON.parse(raw) : {}) as T);
      } catch {
        resolve({} as T);
      }
    });
  });
}

// --- Push Endpoint Host Allowlist (matches server.ts) ---
const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
  '.webpush.microsoft.com',
];

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'jmt17.google.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

export function isAllowedPushEndpoint(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length < 16 || rawUrl.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
      return false;
    }
    if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
    return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function isValidPushSubscription(sub: unknown): sub is PushSubscription {
  if (!sub || typeof sub !== 'object') return false;
  const candidate = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (!isAllowedPushEndpoint(candidate.endpoint)) return false;
  if (
    !candidate.keys ||
    typeof candidate.keys.p256dh !== 'string' ||
    candidate.keys.p256dh.length < 20 ||
    candidate.keys.p256dh.length > 256 ||
    typeof candidate.keys.auth !== 'string' ||
    candidate.keys.auth.length < 10 ||
    candidate.keys.auth.length > 128
  ) {
    return false;
  }
  return true;
}

export interface StoredSubscription {
  id: string;
  householdId: string;
  uid: string;
  subscription: PushSubscription;
  updatedAt: string;
}

const TMP_SUBSCRIPTIONS_FILE = '/tmp/moneyledger-subscriptions.json';

export function loadWarmSubscriptions(): StoredSubscription[] {
  try {
    if (fs.existsSync(TMP_SUBSCRIPTIONS_FILE)) {
      const content = fs.readFileSync(TMP_SUBSCRIPTIONS_FILE, 'utf-8');
      const parsed = JSON.parse(content);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // Ignore warm cache read error
  }
  return [];
}

export function saveWarmSubscriptions(subs: StoredSubscription[]): void {
  try {
    fs.writeFileSync(TMP_SUBSCRIPTIONS_FILE, JSON.stringify(subs), 'utf-8');
  } catch {
    // Ephemeral cache write is best-effort on serverless
  }
}

interface FirestoreDoc {
  name?: string;
  fields?: Record<string, { stringValue?: string }>;
}

/**
 * Queries household pushSubscriptions from Firestore using the caller's verified Firebase ID token,
 * ensuring serverless cold starts still discover every registered device.
 */
export async function fetchFirestoreSubscriptions(
  householdId: string,
  idToken: string
): Promise<Array<{ docName: string; uid: string; subscription: PushSubscription }>> {
  if (!householdId || !/^[a-zA-Z0-9_-]{1,128}$/.test(householdId)) {
    return [];
  }
  try {
    const url =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_INFO.projectId)}` +
      `/databases/${encodeURIComponent(FIREBASE_INFO.databaseId)}` +
      `/documents/households/${encodeURIComponent(householdId)}/pushSubscriptions?pageSize=50`;

    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) {
      return [];
    }

    const payload = (await resp.json()) as { documents?: FirestoreDoc[] };
    const docs = Array.isArray(payload.documents) ? payload.documents : [];
    const results: Array<{ docName: string; uid: string; subscription: PushSubscription }> = [];

    for (const d of docs) {
      const f = d.fields || {};
      const endpoint = f.endpoint?.stringValue || '';
      const p256dh = f.p256dh?.stringValue || '';
      const auth = f.auth?.stringValue || '';
      const uid = f.uid?.stringValue || '';
      const sub = { endpoint, keys: { p256dh, auth } };
      if (isValidPushSubscription(sub) && d.name) {
        results.push({ docName: d.name, uid, subscription: sub });
      }
    }

    return results;
  } catch {
    return [];
  }
}

export async function deleteFirestoreDoc(docName: string, idToken: string): Promise<void> {
  try {
    const url = `https://firestore.googleapis.com/v1/${docName}`;
    await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    // Best-effort stale token cleanup
  }
}
