import fs from 'fs';
import path from 'path';
import { allowMethod, type VercelReq, type VercelRes } from './_lib/pushServer.js';

export default function handler(req: VercelReq, res: VercelRes) {
  if (!allowMethod(req, res, 'GET')) return;

  let version = '1.2.13';
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { version?: string };
      if (pkg.version) version = pkg.version;
    }
  } catch {
    // keep fallback version
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.status(200).json({ version });
}
