'use client';

import { FINDING_CATEGORIES, SEVERITIES, type Severity } from '@tanaw/shared';
import { Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { EvidenceImage } from '@/components/findings/evidence-panel';
import { RemediationText } from '@/components/findings/remediation-text';
import { ResultSummary } from '@/components/scans/result-row';
import { CATEGORY_LABEL, FindingStatusBadge, SEVERITY_COLOR, SeverityBadge } from '@/components/shared/badges';
import { TanawMark } from '@/components/shared/brand';
import { PageHeader } from '@/components/shared/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FigureStrip } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/feedback';
import { Table, Td, Th } from '@/components/ui/table';
import { useApi } from '@/hooks/useApi';
import { formatDateTime, humanize } from '@/lib/utils';
import type { Report, ReportFinding } from '@/types/api';

function Section({ title, children, keepTogether = false }: { title: string; children: ReactNode; keepTogether?: boolean }) {
  return (
    <section className={keepTogether ? 'break-inside-avoid-page space-y-4' : 'space-y-4'}>
      <h2 className="break-after-avoid border-b-2 border-black pb-2 font-display text-2xl font-extrabold text-black">{title}</h2>
      {children}
    </section>
  );
}

function findingCode(index: number): string {
  return `F-${String(index + 1).padStart(2, '0')}`;
}

function overallRisk(findings: ReportFinding[]): { label: string; severity: Severity | null; guidance: string } {
  const open = findings.filter((f) => f.status === 'CONFIRMED');
  if (open.length === 0) {
    if (findings.length > 0) {
      return {
        label: 'Remediated',
        severity: null,
        guidance: `All ${findings.length} confirmed finding${findings.length === 1 ? '' : 's'} in this assessment have been verified as fixed.`,
      };
    }
    return {
      label: 'No open confirmed risks',
      severity: null,
      guidance: 'No confirmed vulnerabilities are currently open for this target.',
    };
  }
  const highest = SEVERITIES.find((sev) => open.some((f) => f.severity === sev)) ?? 'INFO';
  const guidance: Record<Severity, string> = {
    CRITICAL: 'Immediate remediation required. Critical vulnerabilities pose an urgent risk of compromise.',
    HIGH: 'Prioritize remediation promptly. High-severity issues can significantly affect confidentiality, integrity, or availability.',
    MEDIUM: 'Schedule remediation in the near term to reduce exposure and harden security controls.',
    LOW: 'Address during routine maintenance to improve defense-in-depth.',
    INFO: 'Informational observations recorded for security hardening and awareness.',
  };
  return { label: `${humanize(highest)} risk`, severity: highest, guidance: guidance[highest] };
}

function formatDuration(startedAt: string | null, finishedAt: string | null): string {
  if (!startedAt || !finishedAt) return '-';
  const secs = Math.max(0, Math.round((new Date(finishedAt).getTime() - new Date(startedAt).getTime()) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

/** Pretty-prints JSON strings when evidence was stored as minified JSON without a linked scan_result. */
function formatEvidenceText(content: string): string {
  const trimmed = content.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return content;
    }
  }
  return content;
}

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const report = useApi<Report>(`/targets/${id}/report`);

  useEffect(() => {
    if (!report.data) return;
    const prev = document.title;
    document.title = `Bai-Tanaw Security Report - ${report.data.target.name}`;
    return () => {
      document.title = prev;
    };
  }, [report.data]);

  if (report.loading && !report.data) return <Spinner label="Building the report…" />;
  if (report.error || !report.data) return <Alert kind="error">{report.error ?? 'Report not available'}</Alert>;
  const r = report.data;
  const s = r.summary;
  const risk = overallRisk(r.findings);
  const openCount = r.findings.filter((f) => f.status === 'CONFIRMED').length;
  const fixedCount = r.findings.filter((f) => f.status === 'FIXED').length;
  const doneScans = r.scans.filter((sc) => sc.status === 'DONE').length;
  const maxSeverityCount = Math.max(1, ...SEVERITIES.map((sev) => s.confirmed_by_severity[sev] ?? 0));

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          crumbs={[
            { href: '/targets', label: 'Targets' },
            { href: `/targets/${r.target.id}`, label: r.target.name },
          ]}
          title="Security assessment report"
          description="Confirmed and fixed findings only. Use Export PDF and choose “Save as PDF” in the print dialog."
          actions={
            <Button onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden />
              Export PDF
            </Button>
          }
        />
      </div>

      <article className="space-y-8 border-t-[6px] border-black bg-white pt-8 print:space-y-6 print:border-0 print:pt-0">
        {/* Report Cover Header */}
        <header className="space-y-5 border-b-2 border-black pb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <TanawMark className="h-7 w-7 shrink-0" />
              <span className="font-display text-lg font-extrabold tracking-tight text-black">Bai-Tanaw</span>
              <span className="text-xs font-semibold uppercase tracking-wider text-ink-500">Security Assessment Report</span>
            </div>
            <Badge tone="slate">Confidential · Authorized Assessment</Badge>
          </div>

          <div>
            <h1 className="font-display text-4xl leading-tight font-extrabold text-black sm:text-5xl print:text-4xl">{r.target.name}</h1>
            <p className="mt-2 font-mono text-sm font-semibold text-ink-700">{r.target.base_url}</p>
            {r.target.description && <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-600">{r.target.description}</p>}
          </div>

          <dl className="grid grid-cols-2 gap-4 border-t border-ink-200 pt-4 text-xs sm:grid-cols-4">
            <div>
              <dt className="font-bold uppercase tracking-wide text-ink-500">Overall posture</dt>
              <dd className="mt-1 flex items-center gap-1.5 font-bold text-black">
                {risk.severity ? <SeverityBadge severity={risk.severity} /> : <Badge tone="green">{risk.label}</Badge>}
              </dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-wide text-ink-500">Report findings</dt>
              <dd className="mt-1 font-semibold text-black tabular-nums">
                {openCount} open · {fixedCount} fixed
              </dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-wide text-ink-500">Test window</dt>
              <dd className="mt-1 text-ink-800">
                {r.target.test_window_start || r.target.test_window_end
                  ? `${formatDateTime(r.target.test_window_start)} – ${formatDateTime(r.target.test_window_end)}`
                  : 'Authorized window'}
              </dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-wide text-ink-500">Generated</dt>
              <dd className="mt-1 text-ink-800">{formatDateTime(r.generated_at)}</dd>
            </div>
          </dl>
        </header>

        {/* 1. Executive summary */}
        <Section title="1. Executive summary" keepTogether>
          <div className="border-l-4 border-black bg-ink-50 px-4 py-3 text-sm">
            <p className="font-bold text-black">Assessment verdict: {risk.label}</p>
            <p className="mt-1 leading-relaxed text-ink-700">{risk.guidance}</p>
            <p className="mt-2 leading-relaxed text-ink-700">
              Bai-Tanaw assessed <b>{r.target.name}</b> ({r.target.base_url}) across {doneScans} completed scan{doneScans === 1 ? '' : 's'}
              {r.methodology.tools.length > 0 ? ` using ${r.methodology.tools.map(humanize).join(', ')}` : ''}. This report includes{' '}
              <b>{openCount}</b> open confirmed finding{openCount === 1 ? '' : 's'} and <b>{fixedCount}</b> verified fixed finding{fixedCount === 1 ? '' : 's'}.
              {s.pending_review > 0 ? ` ${s.pending_review} unverified candidate finding${s.pending_review === 1 ? ' remains' : 's remain'} in the review queue and ${s.pending_review === 1 ? 'is' : 'are'} excluded from this report.` : ''}
            </p>
          </div>

          <FigureStrip
            items={[
              { label: 'Confirmed, open', value: s.open_confirmed, tone: s.open_confirmed ? 'signal' : 'muted' },
              { label: 'Fixed', value: s.fixed, tone: s.fixed ? 'done' : 'muted' },
              { label: 'Pending review', value: s.pending_review, tone: s.pending_review ? 'queue' : 'muted' },
              { label: 'Completed scans', value: doneScans },
            ]}
          />

          <div className="grid grid-cols-1 gap-6 pt-2 sm:grid-cols-2">
            {/* Confirmed by severity */}
            <div className="border border-ink-200 p-4">
              <h3 className="border-b border-black pb-1.5 text-sm font-bold text-black">Open confirmed by severity</h3>
              <ul className="mt-2 divide-y divide-ink-100">
                {SEVERITIES.map((sev) => {
                  const n = s.confirmed_by_severity[sev] ?? 0;
                  return (
                    <li key={sev} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3 py-1.5 text-xs">
                      <span className="font-semibold text-black">{humanize(sev)}</span>
                      <span className="h-2 bg-ink-100" aria-hidden>
                        <span className="block h-2" style={{ width: `${(n / maxSeverityCount) * 100}%`, backgroundColor: SEVERITY_COLOR[sev] }} />
                      </span>
                      <span className={`text-right font-bold tabular-nums ${n ? 'text-black' : 'text-ink-400'}`}>{n}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Findings by assessment category */}
            <div className="border border-ink-200 p-4">
              <h3 className="border-b border-black pb-1.5 text-sm font-bold text-black">Findings by assessment category</h3>
              <table className="mt-2 w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-ink-200 text-ink-500">
                    <th className="py-1.5 font-semibold">Category</th>
                    <th className="py-1.5 text-right font-semibold">Open</th>
                    <th className="py-1.5 text-right font-semibold">Fixed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {FINDING_CATEGORIES.map((cat) => {
                    const catOpen = r.findings.filter((f) => f.category === cat && f.status === 'CONFIRMED').length;
                    const catFixed = r.findings.filter((f) => f.category === cat && f.status === 'FIXED').length;
                    return (
                      <tr key={cat}>
                        <td className="py-2 pr-2 font-medium text-ink-800">{CATEGORY_LABEL[cat]}</td>
                        <td className={`py-2 text-right font-bold tabular-nums ${catOpen ? 'text-signal' : 'text-ink-400'}`}>{catOpen}</td>
                        <td className={`py-2 text-right font-bold tabular-nums ${catFixed ? 'text-[var(--color-success-600)]' : 'text-ink-400'}`}>{catFixed}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Section>

        {/* 2. Findings summary matrix */}
        <Section title="2. Findings summary">
          {r.findings.length === 0 ? (
            <p className="text-sm text-ink-600">No confirmed or fixed findings have been recorded for this target yet.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th className="w-16">ID</Th>
                  <Th>Finding</Th>
                  <Th>Severity</Th>
                  <Th className="text-right">CVSS</Th>
                  <Th>OWASP / WSTG</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {r.findings.map((f, i) => {
                  const code = findingCode(i);
                  return (
                    <tr key={f.id}>
                      <Td className="font-mono text-xs font-bold text-black">{code}</Td>
                      <Td>
                        <a href={`#finding-${code}`} className="font-bold text-black underline-offset-4 hover:underline print:no-underline">
                          {f.title}
                        </a>
                        <div className="mt-0.5 text-xs text-ink-500">
                          {CATEGORY_LABEL[f.category]} · <span className="font-mono break-all">{f.affected_asset}</span>
                        </div>
                      </Td>
                      <Td>
                        <SeverityBadge severity={f.severity} />
                      </Td>
                      <Td className="text-right font-bold tabular-nums text-black">{f.cvss_score !== null ? f.cvss_score.toFixed(1) : '-'}</Td>
                      <Td className="text-xs text-ink-700">{[f.owasp_top10, f.wstg_id].filter(Boolean).join(' / ') || '-'}</Td>
                      <Td>
                        <FindingStatusBadge status={f.status} />
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Section>

        {/* 3. Scope and authorization */}
        <Section title="3. Scope and authorization" keepTogether>
          <dl className="divide-y divide-ink-200 border-y border-ink-200 text-sm">
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Target URL</dt>
              <dd className="font-mono text-xs text-ink-800">{r.target.base_url}</dd>
            </div>
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Authorization</dt>
              <dd className="text-ink-800">{r.target.authorization_note ?? 'Not recorded.'}</dd>
            </div>
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Test window</dt>
              <dd className="text-ink-800">
                {r.target.test_window_start || r.target.test_window_end
                  ? `${formatDateTime(r.target.test_window_start)} to ${formatDateTime(r.target.test_window_end)}`
                  : 'Not restricted.'}
              </dd>
            </div>
          </dl>

          {r.scope.length > 0 && (
            <div className="pt-1">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-600">Defined scope boundaries</h3>
              <Table>
                <thead>
                  <tr>
                    <Th>Boundary</Th>
                    <Th>Asset type</Th>
                    <Th>Value</Th>
                    <Th>Notes</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.scope.map((rule, i) => (
                    <tr key={i}>
                      <Td>
                        <Badge tone={rule.in_scope ? 'green' : 'red'}>{rule.in_scope ? 'In scope' : 'Out of scope'}</Badge>
                      </Td>
                      <Td className="text-xs font-medium">{humanize(rule.asset_type)}</Td>
                      <Td className="font-mono text-xs break-all">{rule.value}</Td>
                      <Td className="text-xs text-ink-600">{rule.notes ?? '-'}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Section>

        {/* 4. Methodology and AI governance */}
        <Section title="4. Methodology and AI governance" keepTogether>
          <dl className="divide-y divide-ink-200 border-y border-ink-200 text-sm">
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Assessment process</dt>
              <dd className="text-ink-800">{r.methodology.phases.join(' → ')}</dd>
            </div>
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Standards & frameworks</dt>
              <dd className="text-ink-800">{r.methodology.frameworks.join(' · ')}</dd>
            </div>
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Assessment categories</dt>
              <dd className="text-ink-800">
                {FINDING_CATEGORIES.map((c) => CATEGORY_LABEL[c]).join(' · ')}
              </dd>
            </div>
            <div className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-[11rem_1fr]">
              <dt className="font-bold text-black">Tools executed</dt>
              <dd className="text-ink-800">{r.methodology.tools.length > 0 ? r.methodology.tools.map(humanize).join(', ') : 'None yet'}</dd>
            </div>
          </dl>

          <div className="border border-ink-200 bg-ink-50 p-4 text-xs leading-relaxed text-ink-700">
            <p className="font-bold text-black">AI usage and safeguards (OWASP LLM Top 10 alignment)</p>
            <p className="mt-1">
              AI assisted with two bounded tasks: interpreting scan results and drafting remediation guidance. All scan data passed through automated redaction before AI processing so credentials, tokens, cookies, and personal contact data were never transmitted. Strict schema validation constrained AI output to structured data, and a human assessor independently verified every finding below with technical evidence before inclusion in this report.
            </p>
          </div>
        </Section>

        {/* 5. Detailed findings */}
        <Section title="5. Detailed findings">
          {r.findings.length === 0 ? (
            <p className="text-sm text-ink-600">No confirmed findings.</p>
          ) : (
            <div className="space-y-8 print:space-y-6">
              {r.findings.map((f, i) => {
                const code = findingCode(i);
                return (
                  <article key={f.id} id={`finding-${code}`} className="border-t-2 border-black pt-4">
                    {/* Finding header — kept together with its metadata grid */}
                    <div className="break-inside-avoid">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-bold text-ink-500">{code}</p>
                          <h3 className="text-xl font-extrabold leading-snug text-black">{f.title}</h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={f.severity} />
                          <FindingStatusBadge status={f.status} />
                          {f.cvss_score !== null && (
                            <Badge tone="slate">
                              CVSS {f.cvss_score.toFixed(1)}
                              {f.cvss_rating ? ` (${humanize(f.cvss_rating)})` : ''}
                            </Badge>
                          )}
                        </div>
                      </div>

                      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 border-y border-ink-200 bg-ink-50 px-3 py-2.5 text-xs text-ink-700 sm:grid-cols-2">
                        <div>
                          <span className="font-bold text-black">Category:</span> {CATEGORY_LABEL[f.category]}
                        </div>
                        <div>
                          <span className="font-bold text-black">Source:</span> {humanize(f.source)}
                          {f.ai_suggested_severity && ` (suggested ${humanize(f.ai_suggested_severity)})`}
                        </div>
                        <div className="sm:col-span-2 break-all">
                          <span className="font-bold text-black">Affected asset:</span> <span className="font-mono">{f.affected_asset}</span>
                        </div>
                        <div>
                          <span className="font-bold text-black">OWASP Top 10:</span> {f.owasp_top10 ?? '-'}
                        </div>
                        <div>
                          <span className="font-bold text-black">WSTG ID:</span> {f.wstg_id ?? '-'}
                        </div>
                        {f.cvss_vector && (
                          <div className="sm:col-span-2 break-all">
                            <span className="font-bold text-black">CVSS v3.1 vector:</span> <span className="font-mono text-[11px]">{f.cvss_vector}</span>
                          </div>
                        )}
                        {f.cve_ids.length > 0 && (
                          <div className="sm:col-span-2">
                            <span className="font-bold text-black">CVE references:</span>{' '}
                            <span className="font-mono">{f.cve_ids.join(', ')}</span>
                          </div>
                        )}
                        {f.verified && (
                          <div className="sm:col-span-2">
                            <span className="font-bold text-black">Latest decision:</span> {humanize(f.verified.status)} by {f.verified.by} on {formatDateTime(f.verified.at)}
                          </div>
                        )}
                      </dl>
                    </div>

                    {/* Description */}
                    <div className="mt-4">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-black">Technical description</h4>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink-800">{f.description}</p>
                    </div>

                    {/* Evidence */}
                    <div className="mt-4">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-black">Technical evidence ({f.evidence.length})</h4>
                      {f.evidence.length === 0 ? (
                        <p className="mt-1 text-xs text-ink-500">None attached.</p>
                      ) : (
                        <ul className="mt-2 space-y-2.5">
                          {f.evidence.map((e) => (
                            <li key={e.id} className="break-inside-avoid border border-ink-200 bg-ink-50 p-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <Badge tone="brand">{humanize(e.type)}</Badge>
                                <span className="text-[11px] text-ink-500">{formatDateTime(e.created_at)}</span>
                              </div>
                              {e.scan_result ? (
                                <div className="mt-2 text-sm text-ink-800">
                                  <ResultSummary type={e.scan_result.type} data={e.scan_result.data} />
                                </div>
                              ) : e.content ? (
                                <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words border border-ink-200 bg-white p-2 font-mono text-[11px] leading-relaxed text-ink-800 print:max-h-none">
                                  {formatEvidenceText(e.content)}
                                </pre>
                              ) : null}
                              {e.has_file && e.type === 'SCREENSHOT' && (
                                <figure className="mt-2">
                                  <EvidenceImage evidenceId={e.id} alt={`Screenshot evidence for ${f.title}`} />
                                  <figcaption className="mt-1 text-[11px] text-ink-500">Attached screenshot evidence ({code})</figcaption>
                                </figure>
                              )}
                              {e.has_file && e.type !== 'SCREENSHOT' && !e.content && (
                                <p className="mt-1.5 text-ink-600">Attached text file stored in Bai-Tanaw evidence archive.</p>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Remediation */}
                    <div className="mt-4 break-inside-avoid">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-black">Remediation recommendation</h4>
                      <div className="mt-1.5 border-l-2 border-black pl-3">
                        {f.remediation ? <RemediationText text={f.remediation} compact /> : <p className="text-sm text-ink-500">Not written yet.</p>}
                      </div>
                    </div>

                    {/* Verification trail */}
                    {f.history.length > 0 && (
                      <div className="mt-4 break-inside-avoid">
                        <h4 className="text-xs font-bold uppercase tracking-wide text-black">Verification history</h4>
                        <ol className="mt-1.5 divide-y divide-ink-200 border-y border-ink-200 text-xs">
                          {f.history.map((h, idx) => (
                            <li key={idx} className="py-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-black">
                                  {humanize(h.from)} → {humanize(h.to)}
                                </span>
                                <span className="text-ink-500">
                                  by {h.by} · {formatDateTime(h.at)}
                                </span>
                              </div>
                              <p className="mt-0.5 whitespace-pre-wrap text-ink-700">{h.notes}</p>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </Section>

        {/* 6. Scans performed */}
        <Section title="6. Scans performed">
          {r.scans.length === 0 ? (
            <p className="text-sm text-ink-600">No scans recorded for this target.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Tool</Th>
                  <Th>Source</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Results</Th>
                  <Th>Started</Th>
                  <Th>Finished</Th>
                  <Th className="text-right">Duration</Th>
                </tr>
              </thead>
              <tbody>
                {r.scans.map((sc) => (
                  <tr key={sc.id}>
                    <Td className="font-semibold text-black">{humanize(sc.tool)}</Td>
                    <Td className="text-xs">{humanize(sc.source)}</Td>
                    <Td className="text-xs">{humanize(sc.status)}</Td>
                    <Td className="text-right tabular-nums">{sc.results}</Td>
                    <Td className="whitespace-nowrap text-xs text-ink-600">{formatDateTime(sc.started_at)}</Td>
                    <Td className="whitespace-nowrap text-xs text-ink-600">{formatDateTime(sc.finished_at)}</Td>
                    <Td className="text-right text-xs tabular-nums text-ink-600">{formatDuration(sc.started_at, sc.finished_at)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Section>

        <footer className="break-inside-avoid border-t-2 border-black pt-4 text-xs text-ink-500">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Generated by Bai-Tanaw · {r.target.name}</span>
            <span>{formatDateTime(r.generated_at)}</span>
          </div>
          <p className="mt-1">
            Only human-verified confirmed and fixed findings are included in this report. All outbound scans were constrained to authorized target scope.
          </p>
        </footer>
      </article>
    </>
  );
}
