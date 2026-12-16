'use client';

import { FINDING_CATEGORIES, FINDING_SOURCES, FINDING_STATUSES, SCAN_STATUSES, SEVERITIES, type Severity } from '@tanaw/shared';
import { ArrowRight, ExternalLink, FileText, History, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useAuth } from '@/components/shared/auth-provider';
import { SEVERITY_COLOR, SeverityBadge, SOURCE_LABEL } from '@/components/shared/badges';
import { HBarChart, type BarDatum } from '@/components/shared/bar-chart';
import { PageHeader } from '@/components/shared/page';
import { Card, CardHeader, FigureStrip } from '@/components/ui/card';
import { Alert, Empty, SkeletonRows, Spinner } from '@/components/ui/feedback';
import { Label, Select } from '@/components/ui/form';
import { useApi } from '@/hooks/useApi';
import { useReloadOn } from '@/hooks/useReloadOn';
import { PENDING_CHANGED_EVENT } from '@/lib/api';
import { humanize } from '@/lib/utils';
import type { Counts, Dashboard, Finding, Target } from '@/types/api';

/** Chart axis labels must fit one line; the full names are on the Findings page. */
const CHART_CATEGORY: Record<(typeof FINDING_CATEGORIES)[number], string> = {
  AUTHENTICATION: 'Authentication',
  ACCESS_CONTROL: 'Access control',
  SECURITY_CONFIG: 'Config & HTTPS',
};

function bars<T extends string>(
  counts: Counts,
  keys: readonly T[],
  options?: {
    label?: (k: T) => string;
    color?: (k: T) => string;
    href?: (k: T) => string;
  },
): BarDatum[] {
  const labelFn = options?.label ?? humanize;
  return keys.map((k) => ({
    label: labelFn(k),
    value: counts[k] ?? 0,
    ...(options?.color ? { color: options.color(k) } : {}),
    ...(options?.href ? { href: options.href(k) } : {}),
  }));
}

function age(iso: string): string {
  const hours = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (hours < 1) return 'just now';
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

function ChartAction({ href, label = 'View all' }: { href: string; label?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs font-bold text-black underline-offset-4 hover:underline">
      {label}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </Link>
  );
}

/** The latest findings waiting for a decision, newest first. Each opens in the Findings queue. */
function Queue({ targetId }: { targetId: string }) {
  const queue = useApi<Finding[]>('/findings', { target_id: targetId, status: 'PENDING', limit: 6 });
  useReloadOn(PENDING_CHANGED_EVENT, queue.reload);
  const href = `/findings?${targetId ? `target_id=${targetId}&` : ''}status=PENDING`;
  return (
    <Card className="lg:col-span-8">
      <CardHeader
        title="Verification queue"
        description="Suggested by tool rules and the AI; nothing counts until an assessor decides."
        actions={
          <Link href={href} className="inline-flex items-center gap-1 text-sm font-bold text-black underline-offset-4 hover:underline">
            Open queue
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        }
      />
      {queue.loading && !queue.data && <SkeletonRows rows={5} label="Loading the queue" />}
      {queue.error && (
        <div className="px-5 pb-5">
          <Alert kind="error">{queue.error}</Alert>
        </div>
      )}
      {queue.data?.length === 0 && <Empty title="The queue is empty">Every finding has a decision. Run an assessment to look again.</Empty>}
      {queue.data && queue.data.length > 0 && (
        <ol className="border-t border-black">
          {queue.data.map((f) => (
            <li key={f.id} className="border-b border-ink-200 last:border-b-0">
              <Link href={`/findings?${targetId ? `target_id=${targetId}&` : ''}status=PENDING&focus=${f.id}`} className="group grid grid-cols-[auto_1fr_auto] items-center gap-x-3 px-4 py-2 transition-colors hover:bg-ink-50">
                <span aria-hidden className="h-7 w-1.5" style={{ backgroundColor: f.ai_severity ? SEVERITY_COLOR[f.ai_severity] : 'var(--color-ink-200)' }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-black group-hover:underline group-hover:underline-offset-4">{f.title}</span>
                  <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-ink-500">
                    <span className="truncate">{f.target?.name}</span>
                    <span aria-hidden className="text-ink-300">/</span>
                    <span>{SOURCE_LABEL[f.source]}</span>
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <SeverityBadge severity={f.ai_severity} />
                  <span className="w-8 text-right text-xs tabular-nums text-ink-400">{age(f.created_at)}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-ink-300 transition-transform group-hover:translate-x-0.5 group-hover:text-black" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/** Confirmed findings by severity as clickable proportional rules: each row filters Confirmed findings by severity. */
function SeverityLedger({ counts, targetQuery }: { counts: Counts; targetQuery: string }) {
  const total = SEVERITIES.reduce((a, s) => a + (counts[s] ?? 0), 0);
  const max = Math.max(1, ...SEVERITIES.map((s) => counts[s] ?? 0));
  return (
    <Card>
      <CardHeader
        title="Confirmed by severity"
        description={total ? `${total} confirmed in total · click a row to filter` : 'No confirmed findings yet'}
        actions={<ChartAction href={`/findings?${targetQuery}status=CONFIRMED`} label="View all" />}
      />
      <ul className="border-t border-black">
        {SEVERITIES.map((s: Severity) => {
          const n = counts[s] ?? 0;
          return (
            <li key={s} className="border-b border-ink-200 last:border-b-0">
              <Link
                href={`/findings?${targetQuery}status=CONFIRMED&severity=${s}`}
                className="group grid grid-cols-[5rem_1fr_2rem_auto] items-center gap-3 px-4 py-1.5 transition-colors hover:bg-ink-50"
              >
                <span className="text-sm font-semibold text-black group-hover:underline group-hover:underline-offset-4">{humanize(s)}</span>
                <span className="h-2 bg-ink-100" aria-hidden>
                  <span className="block h-2 transition-all" style={{ width: `${(n / max) * 100}%`, backgroundColor: SEVERITY_COLOR[s] }} />
                </span>
                <span className={`text-right text-sm font-bold tabular-nums ${n ? 'text-black' : 'text-ink-300'}`}>{n}</span>
                <ArrowRight className="h-3.5 w-3.5 text-ink-300 transition-transform group-hover:translate-x-0.5 group-hover:text-black" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function QuickActions({ canAssess, selectedTarget }: { canAssess: boolean; selectedTarget: Target | undefined }) {
  const actions = [
    {
      href: selectedTarget ? `/targets/${selectedTarget.id}` : '/targets',
      label: selectedTarget ? `Assess ${selectedTarget.name}` : 'Run an assessment',
      help: selectedTarget ? 'Open target assessment & scope controls' : 'Pick a target; every tool runs in one go',
      icon: ShieldCheck,
      show: canAssess,
    },
    {
      href: selectedTarget ? `/reports/${selectedTarget.id}` : '/reports',
      label: selectedTarget ? `Report for ${selectedTarget.name}` : 'Open a report',
      help: 'Confirmed and fixed findings, ready to export as PDF',
      icon: FileText,
      show: true,
    },
    ...(selectedTarget
      ? [
          {
            href: `/targets/${selectedTarget.id}?tab=scans`,
            label: 'Scan history',
            help: `Inspect tool runs and imports for ${selectedTarget.name}`,
            icon: History,
            show: true,
          },
        ]
      : []),
  ].filter((a) => a.show);

  return (
    <Card>
      <CardHeader title="Next steps" />
      <ul className="border-t border-black">
        {actions.map(({ href, label, help, icon: Icon }) => (
          <li key={label} className="border-b border-ink-200 last:border-b-0">
            <Link href={href} className="group flex items-center gap-3 px-4 py-2 transition-colors hover:bg-ink-50">
              <Icon className="h-5 w-5 shrink-0 text-black" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-black">{label}</span>
                <span className="block truncate text-xs text-ink-500">{help}</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5 group-hover:text-black" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function DashboardView() {
  const { can } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const targets = useApi<Target[]>('/targets');
  const targetId = params.get('target_id') ?? '';
  const dash = useApi<Dashboard>('/dashboard', { target_id: targetId });
  useReloadOn(PENDING_CHANGED_EVENT, dash.reload);

  const selectedTarget = targets.data?.find((t) => t.id === targetId);
  const singleTarget = !targetId && targets.data?.length === 1 ? targets.data[0] : undefined;
  const scanTargetId = targetId || singleTarget?.id || '';
  const q = targetId ? `target_id=${targetId}&` : '';
  const allFindingsHref = `/findings${targetId ? `?target_id=${targetId}` : ''}`;
  const scansHref = scanTargetId ? `/targets/${scanTargetId}?tab=scans` : '/targets';

  function setTargetId(next: string) {
    const nextParams = new URLSearchParams(params.toString());
    if (!next) nextParams.delete('target_id');
    else nextParams.set('target_id', next);
    const qs = nextParams.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <>
      <PageHeader
        title="Overview"
        description="Where the assessment stands. Click any figure, row, or chart bar to jump straight to the filtered view."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-64">
              <Label htmlFor="dash-target" className="sr-only">
                Target
              </Label>
              <Select id="dash-target" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                <option value="">All targets</option>
                {targets.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </div>
            {selectedTarget && (
              <Link
                href={`/targets/${selectedTarget.id}`}
                className="inline-flex h-9 items-center gap-1.5 border border-black bg-white px-3 text-sm font-semibold text-black transition-colors hover:bg-ink-100"
              >
                Open target
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </Link>
            )}
          </div>
        }
      />
      {dash.error && <Alert kind="error">{dash.error}</Alert>}
      {dash.loading && !dash.data && <Spinner />}
      {dash.data && (
        <div className="space-y-5">
          <FigureStrip
            items={[
              { label: 'To verify', value: dash.data.totals.pending_review, tone: dash.data.totals.pending_review ? 'queue' : 'muted', href: `/findings?${q}status=PENDING` },
              { label: 'Confirmed, open', value: dash.data.totals.open_confirmed, tone: dash.data.totals.open_confirmed ? 'signal' : 'muted', href: `/findings?${q}status=CONFIRMED` },
              { label: 'Fixed', value: dash.data.totals.fixed, tone: dash.data.totals.fixed ? 'done' : 'muted', href: `/findings?${q}status=FIXED` },
              { label: 'All findings', value: dash.data.totals.findings, href: allFindingsHref },
            ]}
          />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Queue targetId={targetId} />
            <div className="space-y-4 lg:col-span-4">
              <SeverityLedger counts={dash.data.findings.confirmed_by_severity} targetQuery={q} />
              <QuickActions canAssess={can('ADMIN', 'ASSESSOR')} selectedTarget={selectedTarget} />
            </div>
          </div>

          <section aria-labelledby="breakdown">
            <h2 id="breakdown" className="mb-3 border-b-2 border-black pb-1.5 font-display text-xl font-extrabold text-black">
              Breakdown
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              <HBarChart
                title="Waiting, by suggested severity"
                description="Tool rules and the AI. Not verified yet."
                actions={<ChartAction href={`/findings?${q}status=PENDING`} />}
                data={bars(dash.data.findings.pending_by_ai_severity, SEVERITIES, {
                  color: (s) => SEVERITY_COLOR[s],
                  href: (s) => `/findings?${q}status=PENDING&severity=${s}`,
                })}
                emptyText="Nothing waiting"
              />
              <HBarChart
                title="Findings by status"
                actions={<ChartAction href={allFindingsHref} />}
                data={bars(dash.data.findings.by_status, FINDING_STATUSES, {
                  href: (st) => `/findings?${q}status=${st}`,
                })}
              />
              <HBarChart
                title="Findings by category"
                actions={<ChartAction href={allFindingsHref} />}
                data={bars(dash.data.findings.by_category, FINDING_CATEGORIES, {
                  label: (c) => CHART_CATEGORY[c],
                  href: (c) => `/findings?${q}category=${c}`,
                })}
              />
              <HBarChart
                title="Findings by source"
                actions={<ChartAction href={allFindingsHref} />}
                data={bars(dash.data.findings.by_source, FINDING_SOURCES, {
                  label: (k) => SOURCE_LABEL[k],
                  href: (src) => `/findings?${q}source=${src}`,
                })}
              />
              <HBarChart
                title="Scans by status"
                actions={<ChartAction href={scansHref} label={scanTargetId ? 'Scan history' : 'Targets'} />}
                data={bars(dash.data.scans.by_status, SCAN_STATUSES, {
                  href: (st) => (scanTargetId ? `/targets/${scanTargetId}?tab=scans&status=${st}` : '/targets'),
                })}
                emptyText="No scans yet"
              />
            </div>
          </section>
        </div>
      )}
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <DashboardView />
    </Suspense>
  );
}
