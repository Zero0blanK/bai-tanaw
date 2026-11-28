import { uuid } from '@tanaw/shared';
import { z } from 'zod';

export const IdParams = z.object({ id: uuid('id') });

export const ScopeRuleParams = z.object({ id: uuid('id'), ruleId: uuid('ruleId') });

export const ZapAddonParams = z.object({
  addonId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'addonId may only contain letters, digits, - and _'),
});

export const AuditLogQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  action: z.string().max(60).optional(),
  actor_id: uuid('actor_id').optional(),
  target_id: uuid('target_id').optional(),
});
