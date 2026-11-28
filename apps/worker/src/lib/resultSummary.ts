// One short line per scan result, for the live log. Values that could hold secrets (cookie values, alert evidence)
// are never included; scanLog redacts every line again before storing it.

import type { ScanResultInput } from '@tanaw/shared';

const cut = (s: string | null | undefined, n = 120) => {
  const v = (s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};

export function summarizeResult(r: ScanResultInput): string {
  switch (r.type) {
    case 'HEADER': {
      const d = r.data;
      if (d.check === 'response') return `Response ${d.status} from ${cut(d.url)}${d.location ? ` → ${cut(d.location)}` : ''}`;
      if (d.check === 'security_header') return `Security header ${d.header}: ${d.present ? `present (${cut(d.value, 80)})` : 'MISSING'}`;
      return `Disclosure header ${d.header}: ${cut(d.value, 80)}`;
    }
    case 'COOKIE': {
      const d = r.data;
      const flags = [d.secure ? 'Secure' : 'no Secure', d.http_only ? 'HttpOnly' : 'no HttpOnly', `SameSite=${d.same_site ?? 'unset'}`];
      return `Cookie ${cut(d.name, 60)}: ${flags.join(', ')}`;
    }
    case 'CORS': {
      const d = r.data;
      return `CORS probe from ${d.probe_origin}: allow-origin ${d.allow_origin ?? 'none'}${d.allow_credentials ? ', credentials allowed' : ''}${d.reflects_foreign_origin ? ' (REFLECTS the foreign origin)' : ''}`;
    }
    case 'REDIRECT': {
      const d = r.data;
      if (d.error) return `Plain HTTP ${cut(d.from)}: ${cut(d.error)}`;
      return `Plain HTTP ${cut(d.from)} → ${d.status ?? '?'}${d.location ? ` ${cut(d.location)}` : ''} (${d.redirects_to_https ? 'redirects to HTTPS' : 'NO redirect to HTTPS'})`;
    }
    case 'DNS_RECORD':
      return `DNS ${r.data.record_type} ${cut(r.data.value, 100)}${r.data.ttl !== null ? ` (ttl ${r.data.ttl})` : ''}`;
    case 'ENDPOINT': {
      const d = r.data;
      return `Endpoint ${d.method} ${cut(d.path, 100)}${d.requires_auth ? ' [auth]' : ' [no auth]'}${d.admin_route ? ' [admin]' : ''}`;
    }
    case 'PORT':
      return `Port ${r.data.port}/${r.data.protocol} ${r.data.state} on ${r.data.host}${r.data.reason ? ` (${r.data.reason})` : ''}`;
    case 'SERVICE': {
      const d = r.data;
      return `Service on ${d.port}: ${[d.name, d.product, d.version, d.extra].filter(Boolean).map((v) => cut(v, 60)).join(' ') || 'unknown'}`;
    }
    case 'ALERT':
      return `Alert [${r.data.risk}] ${cut(r.data.name, 100)} (${r.data.instances.length} instance${r.data.instances.length === 1 ? '' : 's'})`;
    default:
      return 'Result';
  }
}
