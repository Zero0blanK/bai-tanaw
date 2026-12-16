// Request body/query contracts shared by the API (validation) and the web (forms).
// The API wraps these in { params, body, query } objects in apps/api/src/validations.

import { z } from 'zod';
import {
  EVIDENCE_TYPES,
  FINDING_CATEGORIES,
  FINDING_SOURCES,
  FINDING_STATUSES,
  ROLES,
  RUNNABLE_TOOLS,
  SCAN_RESULT_TYPES,
  SCOPE_ASSET_TYPES,
  SEVERITIES,
  AI_PROVIDERS,
  CLOUDFLARE_ACCOUNT_ID_RE,
} from '../enums/index.js';
import { isValidPortSpec, parseHttpUrl } from '../scope.js';
import { NMAP_FLAGS_MAX_LENGTH, parseNmapFlags } from '../nmapFlags.js';

export const uuid = (label: string) => z.uuid(`${label} must be a valid UUID`);

const httpUrl = (label: string) =>
  z
    .string()
    .trim()
    .max(500)
    .refine((v) => parseHttpUrl(v) !== null, `${label} must be a valid http(s) URL without credentials`);

const portSpec = z
  .string()
  .trim()
  .refine(isValidPortSpec, 'ports must look like "80,443" or "8000-8100" (1-65535)');

/** CVSS v3.1 base vector, e.g. CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N */
export const CVSS_VECTOR_RE =
  /^CVSS:3\.1\/AV:[NALP]\/AC:[LH]\/PR:[NLH]\/UI:[NR]\/S:[UC]\/C:[NLH]\/I:[NLH]\/A:[NLH]$/;

/** Login passwords: 12+ chars with upper, lower, digit and symbol. */
export const passwordSchema = z
  .string()
  .min(12, 'password must be at least 12 characters')
  .max(128)
  .regex(/[a-z]/, 'password needs a lowercase letter')
  .regex(/[A-Z]/, 'password needs an uppercase letter')
  .regex(/\d/, 'password needs a digit')
  .regex(/[^A-Za-z0-9]/, 'password needs a symbol');

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ─── Auth & users ─────────────────────────────────────────────────────────────

export const LoginBody = z.object({
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(1).max(128),
});

export const ChangePasswordBody = z
  .object({
    current_password: z.string().min(1).max(128),
    new_password: passwordSchema,
  })
  .refine((b) => b.current_password !== b.new_password, {
    path: ['new_password'],
    message: 'new password must differ from the current one',
  });

/**
 * Admin settings for AI. `api_key` is write-only: send it to set or replace the key, omit it to keep the stored
 * one, or send `clear_key: true` to delete it. The API never returns it.
 */
export const AiSettingsBody = z
  .object({
    provider: z.enum(AI_PROVIDERS),
    model: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9._:/@-]+$/, 'model may only contain letters, digits and . _ : / @ -'),
    api_key: z
      .string()
      .trim()
      .min(16, 'API key looks too short')
      .max(512)
      .regex(/^\S+$/, 'API key must not contain spaces')
      .optional(),
    clear_key: z.boolean().optional(),
    /** Cloudflare only. Not secret: it is part of the API URL. */
    account_id: z.string().trim().toLowerCase().regex(CLOUDFLARE_ACCOUNT_ID_RE, 'account id is the 32-character hex id from the Cloudflare dashboard').optional(),
  })
  .refine((b) => !(b.api_key && b.clear_key), { path: ['clear_key'], message: 'send a new key or clear it, not both' });

/**
 * Runtime limits an admin can change in Settings. Each field: a value overrides .env; null resets it to .env; left
 * out keeps what is saved. The ranges are hard limits, whatever is saved.
 */
export const RuntimeSettingsBody = z
  .object({
    nmap_default_ports: portSpec.nullable().optional(),
    tool_timeout_minutes: z.number().int().min(1).max(60).nullable().optional(),
    zap_spider_max_minutes: z.number().int().min(1).max(60).nullable().optional(),
    worker_concurrency: z.number().int().min(1).max(10).nullable().optional(),
    max_import_size_mb: z.number().int().min(1).max(50).nullable().optional(),
    ai_daily_limit: z.number().int().min(0).max(1000).nullable().optional(),
    ai_max_input_chars: z.number().int().min(1000).max(100_000).nullable().optional(),
    ollama_url: z
      .url({ protocol: /^https?$/, message: 'Ollama URL must be an http(s) URL' })
      .max(300)
      .nullable()
      .optional(),
  })
  .strict();

const smtpHost = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$|^\[[0-9A-Fa-f:.]+\]$/, 'SMTP host must be a host name or IP address');

/** Assessment email settings. Once saved they replace the SMTP settings from .env until reset. */
export const EmailSettingsBody = z
  .object({
    enabled: z.boolean(),
    host: smtpHost.nullable(),
    port: z.number().int().min(1).max(65535),
    /** true = TLS from the first byte (465); false = STARTTLS when the server offers it (587). */
    secure: z.boolean(),
    user: z.string().trim().max(200).nullable(),
    /** Write-only. Left out keeps the stored password. */
    pass: z.string().min(1).max(512).optional(),
    clear_pass: z.boolean().optional(),
    from: z.string().trim().min(3).max(200),
    notify_to: z.array(z.email('each extra recipient must be an email address')).max(20),
  })
  .strict()
  .refine((b) => !(b.pass && b.clear_pass), { path: ['clear_pass'], message: 'send a new password or clear it, not both' })
  .refine((b) => !b.enabled || Boolean(b.host), { path: ['host'], message: 'an SMTP host is needed to send email' });

export const TestEmailBody = z.object({ to: z.email('enter the address to send the test email to') }).strict();

export const CreateUserBody = z.object({
  email: z.email('Enter a valid email address').trim().toLowerCase().max(254),
  name: z.string('Enter a name').trim().min(2, 'Name must be at least 2 characters').max(120, 'Name must be at most 120 characters'),
  password: passwordSchema,
  role: z.enum(ROLES),
});

export const UpdateUserBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    role: z.enum(ROLES).optional(),
    is_active: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nothing to update');

// ─── Targets & scope ──────────────────────────────────────────────────────────

const optionalDate = z.coerce.date().optional();

export const CreateTargetBody = z
  .object({
    name: z.string('Enter a name').trim().min(2, 'Name must be at least 2 characters').max(120, 'Name must be at most 120 characters'),
    base_url: httpUrl('Base URL'),
    description: z.string().max(2000).optional(),
    authorization_note: z.string().max(2000).optional(),
    test_window_start: optionalDate,
    test_window_end: optionalDate,
  })
  .refine((b) => !b.test_window_start || !b.test_window_end || b.test_window_start <= b.test_window_end, {
    message: 'test_window_end must be after test_window_start',
    path: ['test_window_end'],
  });

export const UpdateTargetBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().max(2000).optional(),
  authorization_note: z.string().max(2000).optional(),
  test_window_start: optionalDate,
  test_window_end: optionalDate,
});

export const AddScopeRuleBody = z
  .object({
    asset_type: z.enum(SCOPE_ASSET_TYPES),
    value: z.string().trim().min(1).max(300),
    in_scope: z.boolean().default(true),
    notes: z.string().max(500).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.asset_type === 'PORT_RANGE' && !isValidPortSpec(b.value)) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'PORT_RANGE value must look like "80,443" or "8000-8100"' });
    }
    if (b.asset_type === 'URL' && parseHttpUrl(b.value) === null) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'URL value must be a valid http(s) URL' });
    }
    if (b.asset_type === 'HOST' && !/^[a-z0-9.-]+$/i.test(b.value)) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'HOST value must be a bare hostname or IPv4 address' });
    }
  });

/** Dry-run scope check: "would this URL/host/port be allowed for this target?" */
export const ScopeCheckBody = z
  .object({
    url: z.string().trim().max(500).optional(),
    host: z.string().trim().min(1).max(253).optional(),
    port: z.number().int().min(1).max(65535).optional(),
  })
  .refine((b) => b.url !== undefined || b.host !== undefined, 'give a url or a host');

// ─── Scans ────────────────────────────────────────────────────────────────────

/** Nmap timing templates a user may pick: polite, normal, aggressive. Never raw flags. */
export const NMAP_TIMINGS = ['T2', 'T3', 'T4'] as const;
export const NmapOptions = z
  .object({
    timing: z.enum(NMAP_TIMINGS).optional(),
    /** -sV: ask each open port what service and version it runs. */
    version_detection: z.boolean().optional(),
    /** Extra flags from an allowlist (see parseNmapFlags). Stored as typed; the worker parses them again. */
    flags: z
      .string()
      .trim()
      .max(NMAP_FLAGS_MAX_LENGTH)
      .superRefine((v, ctx) => {
        const out = parseNmapFlags(v);
        if (!out.ok) ctx.addIssue({ code: 'custom', message: out.error });
      })
      .optional(),
  })
  .strict();

export const ZAP_MAX_DEPTH = 10;
export const ZapOptions = z
  .object({
    /** Capped again by the server's ZAP_SPIDER_MAX_MINUTES. */
    spider_minutes: z.number().int().min(1).max(60).optional(),
    max_depth: z.number().int().min(1).max(ZAP_MAX_DEPTH).optional(),
    /** Attacks the target. Refused unless the server sets ZAP_ACTIVE_SCAN_ENABLED=true. */
    active_scan: z.boolean().optional(),
    /** Add-ons whose scan rules are switched off for this scan only (see ZAP_RULE_ADDONS). */
    exclude_addons: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'add-on ids may only contain letters, digits, - and _'))
      .max(100)
      .transform((v) => [...new Set(v)])
      .optional(),
  })
  .strict();

export const StartScanBody = z.object({
  tool: z.enum(RUNNABLE_TOOLS),
  url: httpUrl('url').optional(),
  host: z.string().trim().min(1).max(253).optional(),
  ports: portSpec.optional(),
  nmap: NmapOptions.optional(),
  zap: ZapOptions.optional(),
});

/** A target's saved Nmap and ZAP options; a full assessment uses them unless the request gives its own. */
export const ScanOptionsBody = z.object({ nmap: NmapOptions.optional(), zap: ZapOptions.optional() }).strict();
export type ScanOptionsInput = z.infer<typeof ScanOptionsBody>;

/** Runs every tool against the target in one go. Optional overrides: start URL (HTTP check, ZAP), Nmap ports and options, ZAP options. */
export const RunAllScansBody = z.object({
  url: httpUrl('url').optional(),
  ports: portSpec.optional(),
  nmap: NmapOptions.optional(),
  zap: ZapOptions.optional(),
});

export const ScanResultsQuery = paginationQuery.extend({
  type: z.enum(SCAN_RESULT_TYPES).optional(),
});

// ─── Findings ─────────────────────────────────────────────────────────────────

/** Findings list orders. Severity and CVSS use the confirmed value, else the suggested one; unrated last. */
export const FINDING_SORTS = ['newest', 'oldest', 'severity', 'severity_asc', 'cvss', 'cvss_asc', 'title'] as const;
export type FindingSort = (typeof FINDING_SORTS)[number];

export const ListFindingsQuery = paginationQuery.extend({
  sort: z.enum(FINDING_SORTS).default('newest'),
  target_id: uuid('target_id').optional(),
  status: z.enum(FINDING_STATUSES).optional(),
  category: z.enum(FINDING_CATEGORIES).optional(),
  source: z.enum(FINDING_SOURCES).optional(),
  /** Filter by final severity (confirmed/fixed), suggested severity (pending), or effective severity when status is omitted. */
  severity: z.enum(SEVERITIES).optional(),
  /** Text search over title, affected asset and description (case-insensitive). */
  q: z.string().trim().min(1).max(100).optional(),
});

export const CreateFindingBody = z.object({
  target_id: uuid('target_id'),
  scan_id: uuid('scan_id').optional(),
  title: z.string().trim().min(3).max(200),
  category: z.enum(FINDING_CATEGORIES),
  description: z.string().trim().min(10).max(4000),
  affected_asset: z.string().trim().min(1).max(300),
  owasp_top10: z.string().max(80).optional(),
  wstg_id: z.string().max(40).optional(),
});

/** Statuses an assessor can set. PENDING is never set by hand. */
export const VERIFY_STATUSES = ['CONFIRMED', 'REJECTED', 'FALSE_POSITIVE', 'FIXED'] as const;

export const VerifyFindingBody = z.object({
  status: z.enum(VERIFY_STATUSES),
  notes: z.string().trim().min(5, 'notes must explain how you verified this (at least 5 characters)').max(4000),
  final_severity: z.enum(SEVERITIES).optional(),
  cvss_score: z.number().min(0).max(10).optional(),
  cvss_vector: z.string().regex(CVSS_VECTOR_RE, 'cvss_vector must be a CVSS v3.1 vector').optional(),
  owasp_top10: z.string().max(80).optional(),
  wstg_id: z.string().max(40).optional(),
});

export const SetRemediationBody = z
  .object({
    remediation: z.string().trim().min(10).max(8000).optional(),
    analysis_id: uuid('analysis_id').optional(),
  })
  .refine((b) => Boolean(b.remediation) !== Boolean(b.analysis_id), {
    message: 'Provide exactly one of remediation or analysis_id',
    path: ['remediation'],
  });

export const AddEvidenceBody = z.object({
  type: z.enum(EVIDENCE_TYPES),
  content: z.string().max(20000).optional(),
  scan_result_id: uuid('scan_result_id').optional(),
});

export const DashboardQuery = z.object({ target_id: uuid('target_id').optional() });

export type LoginInput = z.infer<typeof LoginBody>;
export type ChangePasswordInput = z.infer<typeof ChangePasswordBody>;
export type AiSettingsInput = z.infer<typeof AiSettingsBody>;
export type RuntimeSettingsInput = z.infer<typeof RuntimeSettingsBody>;
export type EmailSettingsInput = z.infer<typeof EmailSettingsBody>;
export type CreateUserInput = z.infer<typeof CreateUserBody>;
export type UpdateUserInput = z.infer<typeof UpdateUserBody>;
export type CreateTargetInput = z.infer<typeof CreateTargetBody>;
export type UpdateTargetInput = z.infer<typeof UpdateTargetBody>;
export type AddScopeRuleInput = z.infer<typeof AddScopeRuleBody>;
export type ScopeCheckInput = z.infer<typeof ScopeCheckBody>;
export type StartScanInput = z.infer<typeof StartScanBody>;
export type RunAllScansInput = z.infer<typeof RunAllScansBody>;
export type NmapOptionsInput = z.infer<typeof NmapOptions>;
export type ZapOptionsInput = z.infer<typeof ZapOptions>;
export type ListFindingsInput = z.infer<typeof ListFindingsQuery>;
export type CreateFindingInput = z.infer<typeof CreateFindingBody>;
export type VerifyFindingInput = z.infer<typeof VerifyFindingBody>;
export type SetRemediationInput = z.infer<typeof SetRemediationBody>;
export type AddEvidenceInput = z.infer<typeof AddEvidenceBody>;
