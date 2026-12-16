'use client';

import { renderRemediationDraft } from '@tanaw/shared';
import { CheckCircle2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { RemediationText } from '@/components/findings/remediation-text';
import { JobBanner } from '@/components/shared/job-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Alert } from '@/components/ui/feedback';
import { Textarea } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { useApi } from '@/hooks/useApi';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import type { AiAnalysis, FindingDetail, Job, RemediationDraft } from '@/types/api';

function Draft({ analysis, onAccept, accepting }: { analysis: AiAnalysis; onAccept?: () => void; accepting: boolean }) {
  const d = analysis.output as unknown as RemediationDraft;
  return (
    <div className="space-y-2 border-l-[3px] border-[#6b3fd1] bg-ink-50 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="purple">
            <Sparkles className="h-3 w-3" aria-hidden />
            AI draft
          </Badge>
          <Badge tone={d.confidence === 'HIGH' ? 'green' : d.confidence === 'MEDIUM' ? 'amber' : 'red'}>{d.confidence.toLowerCase()} confidence</Badge>
          <span className="text-xs text-ink-500">
            {analysis.model} · {formatDateTime(analysis.created_at)}
          </span>
        </div>
        {onAccept && (
          <Button size="sm" variant="secondary" onClick={onAccept} loading={accepting}>
            Accept as remediation
          </Button>
        )}
      </div>
      <p className="text-ink-800">{d.summary}</p>
      <ol className="list-inside list-decimal space-y-1 text-ink-700">
        {d.steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
      {d.code_example && <pre className="overflow-auto rounded-none bg-ink-900 px-3 py-2 text-xs text-ink-100">{d.code_example}</pre>}
      {d.references.length > 0 && (
        <ul className="list-inside list-disc text-xs text-ink-600">
          {d.references.map((r) => (
            <li key={r} className="break-all">
              {r}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function draftMatchesRemediation(analysis: AiAnalysis, remediation: string): boolean {
  const d = analysis.output as Partial<RemediationDraft>;
  if (typeof d.summary !== 'string' || !Array.isArray(d.steps)) return false;
  const rendered = renderRemediationDraft({
    summary: d.summary,
    steps: d.steps,
    code_example: typeof d.code_example === 'string' ? d.code_example : '',
    references: Array.isArray(d.references) ? d.references : [],
  });
  return rendered.trim() === remediation.trim();
}

export function RemediationPanel({ finding, canEdit, onSaved }: { finding: FindingDetail; canEdit: boolean; onSaved: () => void | Promise<void> }) {
  const drafts = useApi<AiAnalysis[]>(`/findings/${finding.id}/ai`);
  const toast = useToast();
  const [text, setText] = useState(finding.remediation ?? '');
  const [localRemediation, setLocalRemediation] = useState<string | null>(null);
  const [acceptedIds, setAcceptedIds] = useState<Set<string>>(() => new Set());
  const [acceptedAtLocal, setAcceptedAtLocal] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeRemediation = localRemediation ?? finding.remediation;
  const updatedAtMs = new Date(finding.updated_at).getTime();
  const acceptedCutoff = Math.max(Number.isFinite(updatedAtMs) ? updatedAtMs : 0, acceptedAtLocal ?? 0);

  // Only show drafts that have not yet been accepted or superseded by an accepted remediation.
  const pendingDrafts = (drafts.data ?? []).filter((a) => {
    if (acceptedIds.has(a.id)) return false;
    if (!activeRemediation) return true;
    if (draftMatchesRemediation(a, activeRemediation)) return false;
    const createdAtMs = new Date(a.created_at).getTime();
    if (Number.isFinite(createdAtMs) && createdAtMs <= acceptedCutoff) return false;
    return true;
  });

  async function save(body: { remediation: string } | { analysis_id: string }) {
    setBusy('analysis_id' in body ? body.analysis_id : 'manual');
    setError(null);
    try {
      const { data } = await api<{ remediation: string }>(`/findings/${finding.id}/remediation`, { method: 'PATCH', body });
      setText(data.remediation);
      setLocalRemediation(data.remediation);
      setAcceptedAtLocal(Date.now());
      if ('analysis_id' in body) {
        setAcceptedIds((prev) => {
          const next = new Set(prev);
          next.add(body.analysis_id);
          return next;
        });
      }
      setEditing(false);
      toast({ title: 'analysis_id' in body ? 'Remediation accepted' : 'Remediation saved' });
      await onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function suggest() {
    setBusy('suggest');
    setError(null);
    try {
      const { data } = await api<{ job: Job }>(`/findings/${finding.id}/remediation`, { method: 'POST' });
      setJobId(data.job.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Remediation"
        description="Suggestions come from the tool rule, ZAP or the AI. Nothing goes into the report until you accept or write it."
        actions={
          canEdit && (
            <>
              <Button size="sm" variant="secondary" onClick={() => void suggest()} loading={busy === 'suggest'}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                Suggest fix
              </Button>
              {!editing && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setText(activeRemediation ?? '');
                    setEditing(true);
                  }}
                >
                  {activeRemediation ? 'Edit' : 'Write'}
                </Button>
              )}
            </>
          )
        }
      />
      <CardBody className="space-y-4">
        {error && <Alert kind="error">{error}</Alert>}
        <JobBanner key={jobId} jobId={jobId} label="AI remediation draft" onDone={() => void drafts.reload()} />
        {editing ? (
          <div className="space-y-2">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} aria-label="Remediation text" />
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void save({ remediation: text })} loading={busy === 'manual'} disabled={text.trim().length < 10}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : activeRemediation ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-success-600)]">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              Accepted remediation (included in report)
            </div>
            <RemediationText text={activeRemediation} />
          </div>
        ) : finding.suggested_remediation ? (
          <div className="space-y-3 border-l-[3px] border-black bg-ink-50 p-4">
            <p className="text-xs font-bold text-black">Suggested fix ({finding.source === 'AI' ? 'from the AI' : finding.source === 'TOOL' ? 'from the tool rule' : 'suggested'}), not accepted yet</p>
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-800">{finding.suggested_remediation}</pre>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void save({ remediation: finding.suggested_remediation ?? '' })} loading={busy === 'manual'} disabled={(finding.suggested_remediation ?? '').trim().length < 10}>
                  Accept suggestion
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setText(finding.suggested_remediation ?? '');
                    setEditing(true);
                  }}
                >
                  Edit before accepting
                </Button>
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-ink-500">No remediation yet. Use Suggest fix for an AI draft, or write one.</p>
        )}
        {pendingDrafts.map((a) => (
          <Draft key={a.id} analysis={a} accepting={busy === a.id} {...(canEdit ? { onAccept: () => void save({ analysis_id: a.id }) } : {})} />
        ))}
      </CardBody>
    </Card>
  );
}
