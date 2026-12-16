'use client';

import { SCAN_STATUSES, type ScanStatus } from '@tanaw/shared';
import { FileText, Globe } from 'lucide-react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback } from 'react';
import { RunStatusBadge } from '@/components/shared/badges';
import { useAuth } from '@/components/shared/auth-provider';
import { DetailList, PageHeader } from '@/components/shared/page';
import { AssessmentPanel } from '@/components/targets/assessment-panel';
import { ReportImport, ScanLauncher } from '@/components/targets/scan-launcher';
import { ScopeRules } from '@/components/targets/scope-rules';
import { Card, CardBody, CardHeader, FigureStrip } from '@/components/ui/card';
import { Alert, Empty, Spinner } from '@/components/ui/feedback';
import { Label, Select } from '@/components/ui/form';
import { Table, Td, Th } from '@/components/ui/table';
import { Tabs } from '@/components/ui/tabs';
import { useApi } from '@/hooks/useApi';
import { formatDateTime, humanize } from '@/lib/utils';
import type { Scan, Target } from '@/types/api';

function scanSubject(scan: Scan): string {
  const p = scan.params ?? {};
  if (p.filename) return p.filename;
  if (p.found_url) return p.found_url;
  if (p.url) return p.discover ? `${p.url} and other spec paths` : p.url;
  if (p.host) return p.ports ? `${p.host} : ${p.ports}` : p.host;
  return '-';
}

const linkButton = 'inline-flex h-9 items-center gap-2 border border-black bg-white px-4 text-sm font-semibold text-black transition-colors hover:bg-ink-100';

const TABS = ['assessment', 'scope', 'scans', 'tools'] as const;
type TabKey = (typeof TABS)[number];

export default function TargetDetailPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <TargetDetail />
    </Suspense>
  );
}

function TargetDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const canEdit = can('ADMIN', 'ASSESSOR');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // The open tab lives in the URL (?tab=), so reloads and shared links land on it. Unknown or forbidden → Assessment.
  const requested = params.get('tab');
  const tab: TabKey = TABS.includes(requested as TabKey) && (requested !== 'tools' || canEdit) ? (requested as TabKey) : 'assessment';
  const rawScanStatus = params.get('status');
  const scanStatus: ScanStatus | '' = (SCAN_STATUSES as readonly string[]).includes(rawScanStatus ?? '') ? (rawScanStatus as ScanStatus) : '';
  const setTab = (next: string) => {
    const q = new URLSearchParams(params.toString());
    if (next === 'assessment') q.delete('tab');
    else q.set('tab', next);
    if (next !== 'scans') q.delete('status');
    const qs = q.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const setScanStatus = (next: string) => {
    const q = new URLSearchParams(params.toString());
    q.set('tab', 'scans');
    if (!next) q.delete('status');
    else q.set('status', next);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };
  const target = useApi<Target>(`/targets/${id}`);
  const scans = useApi<Scan[]>(`/targets/${id}/scans`);
  const assessment = useApi<{ findings: Record<string, number> }>(`/targets/${id}/assessment`);
  const reloadScans = scans.reload;
  const reloadAssessment = assessment.reload;
  const refresh = useCallback(() => {
    void reloadScans();
    void reloadAssessment();
  }, [reloadScans, reloadAssessment]);

  const counts = assessment.data?.findings ?? {};
  if (target.loading && !target.data) return <Spinner />;
  if (target.error || !target.data) return <Alert kind="error">{target.error ?? 'Target not found'}</Alert>;
  const t = target.data;

  return (
    <>
      <PageHeader
        crumbs={[{ href: '/targets', label: 'Targets' }]}
        title={t.name}
        description={
          <span className="inline-flex items-center gap-1.5 font-semibold text-black">
            <Globe className="h-4 w-4" aria-hidden />
            {t.base_url}
          </span>
        }
        actions={
          <Link href={`/reports/${t.id}`} className={linkButton}>
            <FileText className="h-4 w-4" aria-hidden />
            Report
          </Link>
        }
      />

      <Tabs
        label="Target sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'assessment', label: 'Assessment' },
          { value: 'scope', label: 'Scope & authorization', count: t.scope_rules?.length ?? 0 },
          { value: 'scans', label: 'Scan history', count: scans.data?.length },
          ...(canEdit ? [{ value: 'tools', label: 'Run one tool & import' }] : []),
        ]}
      />

      {tab === 'assessment' && (
        <div className="space-y-8" role="tabpanel" aria-label="Assessment">
          <AssessmentPanel targetId={t.id} baseUrl={t.base_url} scopeRules={t.scope_rules?.length ?? 0} canRun={canEdit} onChange={refresh} />

          <FigureStrip
            items={[
              { label: 'To verify', value: counts.PENDING ?? 0, tone: counts.PENDING ? 'queue' : 'muted', href: `/findings?target_id=${t.id}&status=PENDING` },
              { label: 'Confirmed', value: counts.CONFIRMED ?? 0, tone: counts.CONFIRMED ? 'signal' : 'muted', href: `/findings?target_id=${t.id}&status=CONFIRMED` },
              { label: 'Fixed', value: counts.FIXED ?? 0, tone: counts.FIXED ? 'done' : 'muted', href: `/findings?target_id=${t.id}&status=FIXED` },
              { label: 'Dismissed', value: (counts.REJECTED ?? 0) + (counts.FALSE_POSITIVE ?? 0), tone: 'muted', note: 'Rejected or false positive' },
              { label: 'Scans', value: scans.data?.length ?? 0, href: `/targets/${t.id}?tab=scans` },
            ]}
          />
        </div>
      )}

      {tab === 'scope' && (
        <div role="tabpanel" aria-label="Scope and authorization">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-8">
              <ScopeRules targetId={t.id} rules={t.scope_rules ?? []} canEdit={canEdit} onChange={() => void target.reload()} />
            </div>
            <Card className="lg:col-span-4">
              <CardHeader title="Authorization" description="What the team is allowed to test, and when." />
              <CardBody>
                <DetailList
                  single
                  items={[
                    ['Authorization note', t.authorization_note || <span className="font-semibold text-amber-700">Not recorded yet</span>],
                    ['Test window', t.test_window_start || t.test_window_end ? `${formatDateTime(t.test_window_start)} to ${formatDateTime(t.test_window_end)}` : 'Any time'],
                    ['Description', t.description || '-'],
                    ['Registered by', t.creator ? `${t.creator.name}, ${formatDateTime(t.created_at)}` : formatDateTime(t.created_at)],
                  ]}
                />
              </CardBody>
            </Card>
          </div>
        </div>
      )}

      {tab === 'scans' && (
        <div role="tabpanel" aria-label="Scan history">
          <Card>
            <CardHeader
              title="Scan history"
              description="Every tool run and imported report for this target, newest first."
              actions={
                <div className="w-44">
                  <Label htmlFor="scan-status-filter" className="sr-only">
                    Scan status
                  </Label>
                  <Select id="scan-status-filter" value={scanStatus} onChange={(e) => setScanStatus(e.target.value)}>
                    <option value="">All statuses</option>
                    {SCAN_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {humanize(st)}
                      </option>
                    ))}
                  </Select>
                </div>
              }
            />
            {scans.loading && !scans.data && <Spinner />}
            {scans.error && (
              <CardBody>
                <Alert kind="error">{scans.error}</Alert>
              </CardBody>
            )}
            {scans.data?.length === 0 && <Empty title="No scans yet">Run the full assessment from the Assessment tab to start.</Empty>}
            {scans.data && scans.data.length > 0 && (() => {
              const visibleScans = scanStatus ? scans.data.filter((s) => s.status === scanStatus) : scans.data;
              if (visibleScans.length === 0) {
                return <Empty title={`No ${humanize(scanStatus).toLowerCase()} scans`}>Try choosing All statuses above.</Empty>;
              }
              return (
                <Table>
                  <thead>
                    <tr>
                      <Th>Tool</Th>
                      <Th>Subject</Th>
                      <Th>Status</Th>
                      <Th className="text-right">Results</Th>
                      <Th className="text-right">Findings</Th>
                      <Th>Started</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleScans.map((s) => (
                      <tr key={s.id} className="transition-colors hover:bg-ink-50/70">
                        <Td>
                          <Link href={`/scans/${s.id}`} className="font-bold text-black underline-offset-4 hover:underline">
                            {humanize(s.tool)}
                          </Link>
                          {s.source === 'IMPORT' && <span className="ml-1.5 text-xs text-ink-500">imported</span>}
                        </Td>
                        <Td className="max-w-xs truncate text-xs text-ink-500" title={scanSubject(s)}>
                          {scanSubject(s)}
                        </Td>
                        <Td>
                          <RunStatusBadge status={s.status} />
                        </Td>
                        <Td className="text-right tabular-nums">{s._count?.results ?? 0}</Td>
                        <Td className="text-right tabular-nums">{s._count?.findings ?? 0}</Td>
                        <Td className="whitespace-nowrap text-ink-500">
                          {formatDateTime(s.created_at)}
                          {s.starter?.name && <span className="block text-xs">{s.starter.name}</span>}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              );
            })()}
          </Card>
        </div>
      )}

      {tab === 'tools' && canEdit && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" role="tabpanel" aria-label="Run one tool and import">
          <ScanLauncher targetId={t.id} baseUrl={t.base_url} onFinished={refresh} />
          <ReportImport targetId={t.id} onImported={refresh} />
        </div>
      )}
    </>
  );
}
