import { AiSettingsBody, EmailSettingsBody, RuntimeSettingsBody, TestEmailBody } from '@tanaw/shared';
import { Router } from 'express';
import { settingController } from '../controllers/setting.controller.js';
import { authenticate, requireRole, ROLE_GROUPS } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import { ZapAddonBulkBody, ZapAddonParams } from '../validations/common.js';

/** Admin-only. The AI key is write-only: GET returns whether one is stored, never the key. */
export function createSettingRouter(): Router {
  const router = Router();
  router.use(authenticate, requireRole(...ROLE_GROUPS.admin));
  router.get('/ai', settingController.getAi);
  router.put('/ai', validate({ body: AiSettingsBody }), settingController.updateAi);
  router.post('/ai/test', settingController.testAi);
  router.get('/runtime', settingController.getRuntime);
  router.put('/runtime', validate({ body: RuntimeSettingsBody }), settingController.updateRuntime);
  router.get('/email', settingController.getEmail);
  router.put('/email', validate({ body: EmailSettingsBody }), settingController.updateEmail);
  router.delete('/email', settingController.resetEmail);
  router.post('/email/test', validate({ body: TestEmailBody }), settingController.testEmail);
  router.get('/zap/addons', settingController.listZapAddons);
  router.post('/zap/addons', validate({ body: ZapAddonBulkBody }), settingController.installZapAddons);
  router.post('/zap/addons/:addonId', validate({ params: ZapAddonParams }), settingController.installZapAddon);
  router.delete('/zap/addons/:addonId', validate({ params: ZapAddonParams }), settingController.uninstallZapAddon);
  return router;
}
