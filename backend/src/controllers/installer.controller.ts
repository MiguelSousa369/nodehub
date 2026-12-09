import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { buildInstaller, getInstallerStatus, INSTALLER_FILE, INSTALLER_OS } from '../services/installer.service';
import { getSettings } from '../services/settings.service';
import { audit } from '../utils/audit';

/** ?os=windows (default) or ?os=linux */
const OsQuerySchema = z.object({ os: z.enum(INSTALLER_OS).default('windows') });

// GET /api/installer/status
export async function status(req: Request, res: Response, next: NextFunction) {
  try {
    const { os } = OsQuerySchema.parse(req.query);
    res.json(await getInstallerStatus(os));
  } catch (err) {
    next(err);
  }
}

// GET /api/installer
export async function download(req: Request, res: Response, next: NextFunction) {
  try {
    const { os } = OsQuerySchema.parse(req.query);
    const file = await buildInstaller((await getSettings()).language, os);   // messages in the team language
    audit('installer.downloaded', req.user!, { os });   // it contains the Tailscale auth key
    res
      .type('application/octet-stream')
      .set('Content-Disposition', `attachment; filename="${INSTALLER_FILE[os]}"`)
      .set('Cache-Control', 'no-store')
      .send(file);
  } catch (err) {
    next(err);
  }
}
