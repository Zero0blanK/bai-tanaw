'use client';

import type { FindingStatus, Severity } from '@tanaw/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { FindingStatusBadge, SeverityBadge } from '@/components/shared/badges';
import { Badge } from '@/components/ui/badge';
import { formatDateTime, humanize } from '@/lib/utils';
import type { AuditLog } from '@/types/api';

type Meta = Record<string, unknown>;

const REASON_LABEL: Record<string, string> = {
  unknown_email: 'Unknown email address',
  bad_password: 'Incorrect password',
  inactive: 'Account is inactive',
  bad_current_password: 'Incorrect current password',
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function str(v: unknown): string | null {
  if (typeof v === 'string' && v.trim() !== '') return v;
  return null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function bool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null;
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
}

function rec(v: unknown): Meta | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Meta) : null;
}

function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

function formatScalar(v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    if (ISO_DATE_RE.test(v)) return formatDateTime(v);
    return v;
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return 'none';
    return v.map((item) => formatScalar(item)).join(', ');
  }
  const obj = rec(v);
  if (obj) {
    const entries = Object.entries(obj).filter(([, val]) => val !== undefined && val !== null && val !== '');
    if (entries.length === 0) return 'none';
    return entries.map(([k, val]) => `${humanize(k)}: ${formatScalar(val)}`).join(' · ');
  }
  return String(v);
}

const linkCls = 'font-semibold text-black underline decoration-ink-300 underline-offset-4 hover:decoration-black';

function TargetLink({ log }: { log: AuditLog }) {
  if (!log.target) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink-500">
      <span>Target:</span>
      <Link href={`/targets/${log.target.id}`} className={linkCls}>
        {log.target.name}
      </Link>
    </span>
  );
}

function DetailChips({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-700">
      {items.map((item, i) => (
        <span key={`${item.label}-${i}`} className="inline-flex items-center gap-1">
          <span className="font-semibold text-ink-500">{item.label}:</span>
          <span className="text-ink-800">{item.value}</span>
        </span>
      ))}
    </div>
  );
}

function renderActionDetails(log: AuditLog, m: Meta): { primary: ReactNode; showTarget?: boolean } {
  const targetLink = log.target ? (
    <Link href={`/targets/${log.target.id}`} className={linkCls}>
      {log.target.name}
    </Link>
  ) : null;

  switch (log.action) {
    case 'login_success':
      return { primary: <span className="text-xs text-ink-600">Signed in successfully</span> };

    case 'logout':
      return { primary: <span className="text-xs text-ink-600">Signed out</span> };

    case 'password_changed':
      return { primary: <span className="text-xs text-ink-600">Password updated; all sessions revoked</span> };

    case 'login_failed': {
      const email = str(m.email);
      const reason = str(m.reason);
      const attempts = num(m.attempts);
      return {
        primary: (
          <div className="space-y-0.5 text-xs">
            <p className="font-medium text-ink-800">
              {reason ? (REASON_LABEL[reason] ?? humanize(reason)) : 'Sign-in rejected'}
              {email && <span className="text-ink-500"> · {email}</span>}
            </p>
            {attempts !== null && <p className="text-ink-500">Failed attempts: {attempts}</p>}
          </div>
        ),
      };
    }

    case 'login_locked': {
      const email = str(m.email);
      const attempts = num(m.attempts);
      const lockedUntil = str(m.locked_until);
      const context = str(m.context);
      return {
        primary: (
          <div className="space-y-0.5 text-xs">
            <p className="font-medium text-ink-800">
              Account locked{context ? ` (${humanize(context).toLowerCase()})` : ''}
              {email && <span className="text-ink-500"> · {email}</span>}
            </p>
            <DetailChips
              items={[
                ...(attempts !== null ? [{ label: 'Attempts', value: attempts }] : []),
                ...(lockedUntil ? [{ label: 'Locked until', value: formatDateTime(lockedUntil) }] : []),
              ]}
            />
          </div>
        ),
      };
    }

    case 'refresh_reuse_detected': {
      const tokenId = str(m.token_id);
      return {
        primary: (
          <div className="text-xs">
            <p className="font-medium text-red-700">Rotated refresh token reused — all active sessions revoked</p>
            {tokenId && <p className="font-mono text-[11px] text-ink-500">Token {shortId(tokenId)}</p>}
          </div>
        ),
      };
    }

    case 'user_created':
    case 'user_deleted': {
      const email = str(m.email);
      const role = str(m.role);
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-ink-800">{email ?? 'User'}</span>
            {role && <Badge tone="slate">{humanize(role)}</Badge>}
          </div>
        ),
      };
    }

    case 'user_updated': {
      const changes = rec(m.changes) ?? {};
      const previous = rec(m.previous) ?? {};
      const parts: ReactNode[] = [];
      if (typeof changes.role === 'string') {
        const prevRole = str(previous.role);
        parts.push(
          <span key="role">
            Role: {prevRole ? `${humanize(prevRole)} → ` : ''}
            <b>{humanize(changes.role)}</b>
          </span>,
        );
      }
      if (typeof changes.is_active === 'boolean') {
        const prevActive = bool(previous.is_active);
        parts.push(
          <span key="active">
            Status: {prevActive !== null ? `${prevActive ? 'Active' : 'Inactive'} → ` : ''}
            <b>{changes.is_active ? 'Active' : 'Inactive'}</b>
          </span>,
        );
      }
      if (typeof changes.name === 'string') {
        parts.push(
          <span key="name">
            Name: <b>{changes.name}</b>
          </span>,
        );
      }
      const userId = str(m.user_id);
      return {
        primary: (
          <div className="space-y-0.5 text-xs text-ink-800">
            {parts.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{parts}</div>
            ) : (
              <span>User settings updated</span>
            )}
            {userId && <p className="font-mono text-[11px] text-ink-400">User {shortId(userId)}</p>}
          </div>
        ),
      };
    }

    case 'target_created': {
      const name = str(m.name);
      const baseUrl = str(m.base_url);
      return {
        primary: (
          <div className="space-y-0.5 text-xs">
            <p className="font-medium text-ink-800">
              {targetLink ?? name ?? 'Target created'}
              {baseUrl && <span className="ml-2 font-mono text-[11px] text-ink-500">{baseUrl}</span>}
            </p>
          </div>
        ),
        showTarget: false,
      };
    }

    case 'target_updated': {
      const change = str(m.change);
      const changes = strArray(m.changes);
      const options = rec(m.options);
      if (change === 'scan_options' && options) {
        const items = Object.entries(options).map(([tool, val]) => ({
          label: humanize(tool),
          value: formatScalar(val),
        }));
        return {
          primary: (
            <div className="space-y-0.5 text-xs">
              <p className="font-medium text-ink-800">Updated scan options</p>
              <DetailChips items={items} />
            </div>
          ),
          showTarget: true,
        };
      }
      return {
        primary: (
          <div className="text-xs text-ink-800">
            {changes.length > 0 ? `Updated ${changes.map((c) => humanize(c).toLowerCase()).join(', ')}` : 'Target updated'}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'scope_rule_added':
    case 'scope_rule_deleted': {
      const inScope = bool(m.in_scope);
      const assetType = str(m.asset_type);
      const value = str(m.value);
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {inScope !== null && <Badge tone={inScope ? 'green' : 'red'}>{inScope ? 'In scope' : 'Out of scope'}</Badge>}
            {assetType && <span className="font-semibold text-ink-700">{humanize(assetType)}</span>}
            {value && <code className="break-all bg-ink-50 px-1.5 py-0.5 font-mono text-[11px] text-black">{value}</code>}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'scope_blocked': {
      const reason = str(m.reason);
      const context = str(m.context);
      const tool = str(m.tool);
      const host = str(m.host);
      const value = str(m.value);
      const request = rec(m.request);
      const requestedTarget =
        str(request?.url) ??
        (str(request?.host) ? `${str(request?.host)}${request?.port ? `:${String(request.port)}` : ''}` : null) ??
        value ??
        host;
      return {
        primary: (
          <div className="space-y-1 text-xs">
            <p className="font-semibold text-red-700">{reason ?? 'Blocked by scope rules'}</p>
            <DetailChips
              items={[
                ...(context ? [{ label: 'Where', value: humanize(context) }] : []),
                ...(tool ? [{ label: 'Tool', value: humanize(tool) }] : []),
                ...(requestedTarget ? [{ label: 'Asset', value: <code className="font-mono text-[11px]">{requestedTarget}</code> }] : []),
              ]}
            />
          </div>
        ),
        showTarget: true,
      };
    }

    case 'scan_started': {
      const tools = strArray(m.tools);
      const skipped = strArray(m.skipped);
      const tool = str(m.tool);
      const scanId = str(m.scan_id);
      const params = rec(m.params);
      if (tools.length > 0) {
        return {
          primary: (
            <div className="space-y-0.5 text-xs">
              <p className="font-medium text-ink-800">Full assessment: {tools.map(humanize).join(', ')}</p>
              {skipped.length > 0 && <p className="text-ink-500">Skipped: {skipped.map(humanize).join(', ')}</p>}
            </div>
          ),
          showTarget: true,
        };
      }
      const subject = str(params?.url) ?? (str(params?.host) ? `${str(params?.host)}${str(params?.ports) ? ` (ports ${str(params?.ports)})` : ''}` : null);
      return {
        primary: (
          <div className="space-y-0.5 text-xs">
            <p className="font-medium text-ink-800">
              {scanId ? (
                <Link href={`/scans/${scanId}`} className={linkCls}>
                  {tool ? humanize(tool) : 'View scan'}
                </Link>
              ) : (
                <span>{tool ? humanize(tool) : 'Scan'}</span>
              )}
              {subject && <span className="ml-2 font-mono text-[11px] text-ink-500">{subject}</span>}
            </p>
          </div>
        ),
        showTarget: true,
      };
    }

    case 'assessment_aborted': {
      const scans = num(m.scans);
      const jobs = num(m.jobs);
      const tools = strArray(m.tools);
      return {
        primary: (
          <div className="space-y-0.5 text-xs">
            <p className="font-medium text-ink-800">
              Cancelled {scans ?? 0} scan{scans === 1 ? '' : 's'}
              {jobs !== null ? ` and ${jobs} queued job${jobs === 1 ? '' : 's'}` : ''}
            </p>
            {tools.length > 0 && <p className="text-ink-500">Tools: {tools.map(humanize).join(', ')}</p>}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'report_imported': {
      const tool = str(m.tool);
      const filename = str(m.filename);
      const results = num(m.results);
      const scanId = str(m.scan_id);
      return {
        primary: (
          <div className="space-y-0.5 text-xs">
            <p className="font-medium text-ink-800">
              {scanId ? (
                <Link href={`/scans/${scanId}`} className={linkCls}>
                  {tool ? `${humanize(tool)} import` : 'Imported report'}
                </Link>
              ) : (
                <span>{tool ? `${humanize(tool)} import` : 'Imported report'}</span>
              )}
              {filename && <span className="ml-2 font-mono text-[11px] text-ink-600">{filename}</span>}
            </p>
            {results !== null && (
              <p className="text-ink-500">
                {results} result{results === 1 ? '' : 's'} parsed
              </p>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'ai_requested': {
      const task = str(m.task);
      const auto = bool(m.auto);
      const scanId = str(m.scan_id);
      const findingId = str(m.finding_id);
      const label = task === 'REMEDIATE' ? 'Suggest remediation' : auto ? 'Auto-interpret scan results' : 'Interpret scan results';
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-ink-800">{label}</span>
            {scanId && (
              <Link href={`/scans/${scanId}`} className={linkCls}>
                Open scan
              </Link>
            )}
            {findingId && (
              <Link href={`/findings/${findingId}`} className={linkCls}>
                Open finding
              </Link>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'finding_created': {
      const findingId = str(m.finding_id);
      const title = str(m.title);
      return {
        primary: (
          <div className="text-xs">
            {findingId ? (
              <Link href={`/findings/${findingId}`} className={linkCls}>
                {title ?? `Finding ${shortId(findingId)}`}
              </Link>
            ) : (
              <span className="font-medium text-ink-800">{title ?? 'Manual finding recorded'}</span>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'finding_verified': {
      const findingId = str(m.finding_id);
      const from = str(m.from) as FindingStatus | null;
      const to = str(m.to) as FindingStatus | null;
      const finalSev = str(m.final_severity) as Severity | null;
      const cvss = num(m.cvss_score);
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {from && <FindingStatusBadge status={from} />}
            {from && to && <span aria-hidden>→</span>}
            {to && <FindingStatusBadge status={to} />}
            {finalSev && <SeverityBadge severity={finalSev} />}
            {cvss !== null && <span className="font-semibold tabular-nums text-ink-700">CVSS {cvss.toFixed(1)}</span>}
            {findingId && (
              <Link href={`/findings/${findingId}`} className={`ml-1 ${linkCls}`}>
                View finding
              </Link>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'remediation_set': {
      const findingId = str(m.finding_id);
      const fromAnalysis = str(m.from_analysis);
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-ink-800">{fromAnalysis ? 'Accepted AI remediation draft' : 'Saved remediation text'}</span>
            {findingId && (
              <Link href={`/findings/${findingId}`} className={linkCls}>
                View finding
              </Link>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'evidence_added': {
      const findingId = str(m.finding_id);
      const type = str(m.type);
      const hasFile = bool(m.has_file);
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {type && <Badge tone="brand">{humanize(type)}</Badge>}
            <span className="text-ink-700">{hasFile ? 'Uploaded file evidence' : 'Added technical evidence'}</span>
            {findingId && (
              <Link href={`/findings/${findingId}`} className={linkCls}>
                View finding
              </Link>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'report_exported': {
      const findings = num(m.findings);
      return {
        primary: (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-ink-800">
              Generated report ({findings ?? 0} finding{findings === 1 ? '' : 's'})
            </span>
            {log.target_id && (
              <Link href={`/reports/${log.target_id}`} className={linkCls}>
                Open report
              </Link>
            )}
          </div>
        ),
        showTarget: true,
      };
    }

    case 'settings_updated': {
      const setting = str(m.setting);
      if (setting === 'ai') {
        return {
          primary: (
            <div className="space-y-0.5 text-xs">
              <p className="font-medium text-ink-800">AI provider settings</p>
              <DetailChips
                items={[
                  ...(str(m.provider) ? [{ label: 'Provider', value: humanize(str(m.provider)!) }] : []),
                  ...(str(m.model) ? [{ label: 'Model', value: str(m.model) }] : []),
                  ...(str(m.key) ? [{ label: 'API key', value: humanize(str(m.key)!) }] : []),
                ]}
              />
            </div>
          ),
        };
      }
      if (setting === 'email') {
        if (bool(m.test_sent)) {
          return { primary: <span className="text-xs font-medium text-ink-800">Email settings · Sent test email</span> };
        }
        if (bool(m.reset)) {
          return { primary: <span className="text-xs font-medium text-ink-800">Email settings · Reset to defaults</span> };
        }
        return {
          primary: (
            <div className="space-y-0.5 text-xs">
              <p className="font-medium text-ink-800">Email notification settings</p>
              <DetailChips
                items={[
                  ...(bool(m.enabled) !== null ? [{ label: 'Status', value: bool(m.enabled) ? 'Enabled' : 'Disabled' }] : []),
                  ...(str(m.host) ? [{ label: 'SMTP', value: `${str(m.host)}${num(m.port) ? `:${num(m.port)}` : ''}` }] : []),
                  ...(num(m.recipients) !== null ? [{ label: 'Recipients', value: num(m.recipients) }] : []),
                  ...(str(m.pass) ? [{ label: 'Password', value: humanize(str(m.pass)!) }] : []),
                ]}
              />
            </div>
          ),
        };
      }
      if (setting === 'zap_addons') {
        const change = str(m.change);
        const addonId = str(m.addon_id);
        const addonIds = strArray(m.addon_ids);
        const list = addonIds.length > 0 ? addonIds.join(', ') : addonId;
        return {
          primary: (
            <div className="text-xs text-ink-800">
              <span className="font-medium">ZAP add-ons:</span> {change ? humanize(change) : 'Updated'}
              {list ? <code className="ml-1.5 font-mono text-[11px]">{list}</code> : null}
            </div>
          ),
        };
      }
      if (setting === 'runtime') {
        const values = rec(m.values);
        const changed = strArray(m.changed);
        const items = values
          ? Object.entries(values).map(([k, v]) => ({ label: humanize(k), value: formatScalar(v) }))
          : changed.map((k) => ({ label: 'Changed', value: humanize(k) }));
        return {
          primary: (
            <div className="space-y-0.5 text-xs">
              <p className="font-medium text-ink-800">Runtime settings</p>
              <DetailChips items={items} />
            </div>
          ),
        };
      }
      break;
    }
  }

  // Generic readable fallback for any other action or future metadata keys (never raw JSON).
  const entries = Object.entries(m).filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (entries.length === 0) {
    return { primary: <span className="text-xs text-ink-400">-</span>, showTarget: true };
  }
  return {
    primary: (
      <DetailChips
        items={entries.map(([k, v]) => ({
          label: humanize(k),
          value: formatScalar(v),
        }))}
      />
    ),
    showTarget: true,
  };
}

export function AuditDetails({ log }: { log: AuditLog }) {
  const m = log.metadata ?? {};
  const { primary, showTarget } = renderActionDetails(log, m);

  return (
    <div className="space-y-1">
      {primary}
      {showTarget && <TargetLink log={log} />}
    </div>
  );
}
