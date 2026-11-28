import { AiSettingsBody } from '@tanaw/shared';
import type { Request, Response } from 'express';
import { settingService } from '../services/setting.service.js';
import { zapAddonService } from '../services/zapAddon.service.js';
import { ZapAddonBulkBody } from '../validations/common.js';
import { ok } from '../utils/apiResponse.js';
import { currentActor } from '../utils/request.js';

export const settingController = {
  async getAi(_req: Request, res: Response) {
    ok(res, await settingService.getAi());
  },

  async updateAi(req: Request, res: Response) {
    ok(res, await settingService.updateAi(AiSettingsBody.parse(req.body), currentActor(req)), 'AI settings saved');
  },

  async testAi(_req: Request, res: Response) {
    ok(res, await settingService.testAi());
  },

  async listZapAddons(_req: Request, res: Response) {
    ok(res, await zapAddonService.list());
  },

  async installZapAddon(req: Request, res: Response) {
    ok(res, await zapAddonService.install(String(req.params.addonId), currentActor(req)), 'Add-on installed');
  },

  async installZapAddons(req: Request, res: Response) {
    const { ids } = ZapAddonBulkBody.parse(req.body);
    const result = await zapAddonService.installMany(ids, currentActor(req));
    ok(res, result, `${result.installed.length} of ${ids.length} add-ons installed`);
  },

  async uninstallZapAddon(req: Request, res: Response) {
    ok(res, await zapAddonService.uninstall(String(req.params.addonId), currentActor(req)), 'Add-on removed');
  },
};
