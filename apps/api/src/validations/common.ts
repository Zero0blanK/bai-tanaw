import { uuid } from '@tanaw/shared';
import { z } from 'zod';

export const IdParams = z.object({ id: uuid('id') });

export const ScopeRuleParams = z.object({ id: uuid('id'), ruleId: uuid('ruleId') });

const zapAddonId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'add-on ids may only contain letters, digits, - and _');

export const ZapAddonParams = z.object({ addonId: zapAddonId });

/** Installed one after another; each can take a while, so the list is kept short. */
export const ZapAddonBulkBody = z.object({
  ids: z
    .array(zapAddonId)
    .min(1, 'pick at least one add-on')
    .max(20, 'install at most 20 add-ons at once')
    .transform((ids) => [...new Set(ids)]),
});

export const AuditLogQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  action: z.string().max(60).optional(),
  actor_id: uuid('actor_id').optional(),
  target_id: uuid('target_id').optional(),
});
