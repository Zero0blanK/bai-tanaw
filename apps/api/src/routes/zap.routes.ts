import { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticate, requireRole, ROLE_GROUPS } from '../middlewares/auth.js';
import { zapAddonService } from '../services/zapAddon.service.js';
import { ok } from '../utils/apiResponse.js';

/** Read-only ZAP data assessors need to set up a scan. Installing add-ons stays admin-only (Settings). */
export function createZapRouter(): Router {
  const router = Router();
  router.use(authenticate, requireRole(...ROLE_GROUPS.assessor));
  router.get('/addons', async (_req: Request, res: Response) => {
    ok(res, await zapAddonService.listForScans());
  });
  return router;
}
