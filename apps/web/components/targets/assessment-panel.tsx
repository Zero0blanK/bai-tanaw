'use client';

import type { JobStatus, ScanOptionsInput, ScanStatus } from '@tanaw/shared';
import { Check, Loader2, Minus, OctagonX, Radar, Save, ShieldCheck, Sparkles, TriangleAlert, UserCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import { useToast } from '@/components/ui/toast';
import { Alert } from '@/components/ui/feedback';
import { useApi } from '@/hooks/useApi';
import { api, errorMessage, streamEvents } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';
import { readToolOptions, ToolOptionFields } from './tool-options';

interface AssessmentScan {
  id: string;
  tool: 'HTTP_CHECK' | 'DNS' | 'OPENAPI' | 'NMAP' | 'ZAP';
  status: ScanStatus;
  error: string | null;
  results: number;
  findings: number;
}

interface AssessmentAi {
  id: string;
  scan_id: string;
  status: JobStatus;
  failed_reason: string | null;
  result: { findings_created?: number } | null;
}

export interface Assessment {
  batch_id: string | null;
  started_at: string | null;
  scans: AssessmentScan[];
  ai: AssessmentAi[];
  findings: Record<string, number>;
}

type StepState = 'idle' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped';

interface Step {
  key: string;
  label: string;
  detail: string;
  state: StepState;
  href?: string;
}

const TOOL_STEPS: Array<{ tool: AssessmentScan['tool']; label: string; what: string }> = [
  { tool: 'HTTP_CHECK', label: 'HTTP check', what: 'headers, cookies, CORS, HTTPS' },
  { tool: 'DNS', label: 'DNS', what: 'records' },
  { tool: 'OPENAPI', label: 'OpenAPI', what: 'endpoints' },
  { tool: 'NMAP', label: 'Nmap', what: 'ports and services' },
  { tool: 'ZAP', label: 'ZAP', what: 'spider and passive scan' },
];

function scanState(s: AssessmentScan | undefined, batch: boolean): StepState {
  if (!s) return batch ? 'skipped' : 'idle';
  if (s.status === 'QUEUED') return 'waiting';
  if (s.status === 'RUNNING') return 'running';
  if (s.status === 'FAILED') return 'failed';
  return 'done';
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Builds the track: scope, each tool, the AI, then the assessor. It is a real sequence, so it is numbered by position. */
function buildSteps(a: Assessment | undefined, targetId: string, scopeRules: number): Step[] {
  const batch = Boolean(a?.batch_id);
  const steps: Step[] = [
    { key: 'scope', label: 'Scope', detail: scopeRules > 0 ? `${plural(scopeRules, 'rule')} enforced` : 'Target host only', state: 'done' },
  ];
  for (const t of TOOL_STEPS) {
    const s = a?.scans.find((x) => x.tool === t.tool);
    const state = scanState(s, batch);
    const detail = !batch
      ? t.what
      : state === 'skipped'
        ? 'Skipped (out of scope)'
        : state === 'failed'
          ? (s?.error ?? 'Failed').slice(0, 60)
          : state === 'done'
            ? `${plural(s?.results ?? 0, 'result')}, ${plural(s?.findings ?? 0, 'finding')}`
            : state === 'running'
              ? 'Running'
              : 'Queued';
    steps.push({ key: t.tool, label: t.label, detail, state, ...(s ? { href: `/scans/${s.id}` } : {}) });
  }

  const ai = a?.ai ?? [];
  const toolsBusy = (a?.scans ?? []).some((s) => s.status === 'QUEUED' || s.status === 'RUNNING');
  const aiBusy = ai.some((j) => j.status === 'WAITING' || j.status === 'ACTIVE');
  const aiDone = ai.filter((j) => j.status === 'COMPLETED');
  const aiFound = aiDone.reduce((n, j) => n + (j.result?.findings_created ?? 0), 0);
  const aiFailed = ai.filter((j) => j.status === 'FAILED');
  let aiState: StepState = 'idle';
  let aiDetail = 'Reads every finished scan';
  if (batch) {
    if (aiBusy) [aiState, aiDetail] = ['running', `Reading ${plural(ai.length - aiDone.length - aiFailed.length, 'scan')}`];
    else if (ai.length === 0) [aiState, aiDetail] = toolsBusy ? ['waiting', 'Starts as scans finish'] : ['skipped', 'Not run: add an API key in Settings'];
    else if (aiFailed.length === ai.length) [aiState, aiDetail] = ['failed', (aiFailed[0]?.failed_reason ?? 'Failed').slice(0, 60)];
    else [aiState, aiDetail] = [toolsBusy ? 'running' : 'done', `${plural(aiFound, 'new finding')}`];
  }
  steps.push({ key: 'ai', label: 'AI analysis', detail: aiDetail, state: aiState });

  const pending = a?.findings.PENDING ?? 0;
  steps.push({
    key: 'verify',
    label: 'Your review',
    detail: pending > 0 ? `${plural(pending, 'finding')} to verify` : 'Nothing waiting',
    state: pending > 0 ? 'waiting' : batch && !toolsBusy && !aiBusy ? 'done' : 'idle',
    href: `/findings?target_id=${targetId}&status=PENDING`,
  });
  return steps;
}

function StepDot({ state, index }: { state: StepState; index: number }) {
  const base = 'relative z-10 grid h-8 w-8 shrink-0 place-items-center text-xs font-bold ring-4 ring-white';
  switch (state) {
    case 'done':
      return (
        <span className={cn(base, 'bg-brand-600 text-white')}>
          <Check className="h-4 w-4" aria-hidden />
        </span>
      );
    case 'running':
      return (
        <span className={cn(base, 'track-active bg-white text-black outline-2 outline-black')}>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        </span>
      );
    case 'failed':
      return (
        <span className={cn(base, 'bg-signal text-white')}>
          <TriangleAlert className="h-4 w-4" aria-hidden />
        </span>
      );
    case 'skipped':
      return (
        <span className={cn(base, 'bg-ink-100 text-ink-400 outline outline-dashed outline-ink-300')}>
          <Minus className="h-4 w-4" aria-hidden />
        </span>
      );
    case 'waiting':
      return <span className={cn(base, 'bg-amber-400 text-black')}>{index}</span>;
    default:
      return <span className={cn(base, 'bg-ink-100 text-ink-500')}>{index}</span>;
  }
}

const STATE_LABEL: Record<StepState, string> = {
  idle: 'not started',
  waiting: 'waiting',
  running: 'in progress',
  done: 'done',
  failed: 'failed',
  skipped: 'skipped',
};

function Track({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4 lg:grid-cols-8" aria-label="Assessment steps">
      {steps.map((step, i) => {
        const connectorDone = step.state === 'done';
        const content = (
          <>
            <div className="flex items-center">
              <StepDot state={step.state} index={i + 1} />
              {i < steps.length - 1 && (
                <span aria-hidden className={cn('hidden h-[3px] flex-1 lg:block', connectorDone ? 'bg-black' : 'bg-ink-200')} />
              )}
            </div>
            <p className={cn('mt-2.5 text-sm font-bold', step.state === 'idle' ? 'text-ink-500' : 'text-black')}>{step.label}</p>
            <p className={cn('mt-0.5 text-xs leading-snug', step.state === 'failed' ? 'font-semibold text-signal' : step.key === 'verify' && step.state === 'waiting' ? 'font-bold text-amber-700' : 'text-ink-500')}>
              {step.detail}
            </p>
            <span className="sr-only">({STATE_LABEL[step.state]})</span>
          </>
        );
        return (
          <li key={step.key} className="min-w-0">
            {step.href ? (
              <Link href={step.href} className="block hover:[&_p:first-of-type]:underline hover:[&_p:first-of-type]:underline-offset-4">
                {content}
              </Link>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ol>
  );
}

interface LogLine {
  n: number;
  t: string;
  level: 'info' | 'warn' | 'error';
  msg: string;
  tool: string;
  scan_id: string;
}

const timeOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '--:--:--' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
};

const MAX_LOG_LINES = 2000;

const isLogLine = (v: unknown): v is LogLine => {
  const l = v as Partial<LogLine> | null;
  return Boolean(l) && typeof l?.msg === 'string' && typeof l.t === 'string' && typeof l.tool === 'string' && typeof l.scan_id === 'string';
};

/**
 * The latest run's log, live: the server streams each line about a second after the worker writes it. Reconnects on
 * its own (1 s, then doubling up to 30 s) when the stream ends or drops. A new run starts the list over.
 */
function useLiveLog(targetId: string): { lines: LogLine[]; connected: boolean } {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let stopped = false;
    void (async () => {
      let backoff = 1000;
      while (!stopped) {
        try {
          setConnected(true);
          await streamEvents(
            `/targets/${targetId}/assessment/logs/stream`,
            (event, data) => {
              if (event === 'batch') setLines([]);
              else if (event === 'line' && isLogLine(data)) setLines((prev) => [...prev, data].slice(-MAX_LOG_LINES));
              backoff = 1000;
            },
            controller.signal,
          );
        } catch {
          // Dropped or refused: wait and try again, unless the panel is gone.
        }
        setConnected(false);
        if (stopped) return;
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    })();
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [targetId]);
  return { lines, connected };
}

/** Progress lines the worker writes while the run goes on. Follows the newest line unless the reader scrolled up. */
function LiveLog({ lines, busy, connected }: { lines: LogLine[]; busy: boolean; connected: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const box = boxRef.current;
    if (box && follow.current) box.scrollTop = box.scrollHeight;
  }, [lines]);
  return (
    <details className="mt-5 border-t border-ink-200 pt-3" open={busy || undefined}>
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold text-black">
        Live log
        {busy && <span className="h-2 w-2 animate-pulse bg-blue-700" aria-hidden />}
        <span className="font-normal text-ink-500">
          ({lines.length} lines, {connected ? 'live' : 'reconnecting…'})
        </span>
      </summary>
      <div
        ref={boxRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="mt-2 max-h-72 overflow-y-auto border border-ink-200 bg-ink-50 p-3 font-mono text-xs leading-relaxed"
        role="log"
        aria-live="polite"
      >
        {lines.length === 0 && <p className="text-ink-500">No log lines yet.</p>}
        {lines.map((l, i) => (
          <p key={`${l.scan_id}-${l.n}-${i}`} className={cn(l.level === 'error' ? 'text-red-700' : l.level === 'warn' ? 'text-amber-700' : 'text-ink-800')}>
            <span className="text-ink-400">{timeOf(l.t)}</span> <span className="font-bold">[{l.tool.replace('_', ' ')}]</span> {l.msg}
          </p>
        ))}
      </div>
    </details>
  );
}

export function AssessmentPanel({ targetId, baseUrl, scopeRules, canRun, onChange }: { targetId: string; baseUrl: string; scopeRules: number; canRun: boolean; onChange: () => void }) {
  const assessment = useApi<Assessment>(`/targets/${targetId}/assessment`);
  const log = useLiveLog(targetId);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const optionsRef = useRef<HTMLFormElement>(null);
  const [aborting, setAborting] = useState(false);
  const confirm = useConfirm();
  const saved = useApi<ScanOptionsInput & { updated_at: string | null }>(`/targets/${targetId}/scan-options`);
  // The form starts from the saved options; any edit makes it dirty until it is saved or discarded.
  const [dirty, setDirty] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const [savingOptions, setSavingOptions] = useState(false);
  const toast = useToast();
  const [notice, setNotice] = useState<string | null>(null);
  const a = assessment.data;
  const busy =
    Boolean(a?.scans.some((s) => s.status === 'QUEUED' || s.status === 'RUNNING')) ||
    Boolean(a?.ai.some((j) => j.status === 'WAITING' || j.status === 'ACTIVE'));

  // Poll while anything in the run is still moving; refresh the rest of the page each time.
  const { reload } = assessment;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => {
      void reload();
      onChange();
    }, 2000);
    return () => clearInterval(timer);
  }, [busy, reload, onChange]);

  async function abort() {
    const ok = await confirm({
      title: 'Abort this assessment?',
      body: 'Scans still running are stopped and queued ones are cancelled. Scans that already finished keep their results and findings. You can run the assessment again later.',
      confirmLabel: 'Abort assessment',
      tone: 'danger',
    });
    if (!ok) return;
    setAborting(true);
    setError(null);
    try {
      const res = await api<{ aborted_scans: number; aborted_jobs: number }>(`/targets/${targetId}/assessment/abort`, { method: 'POST' });
      setNotice(`Assessment aborted: ${res.data.aborted_scans} scan${res.data.aborted_scans === 1 ? '' : 's'} stopped.`);
      await reload();
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setAborting(false);
    }
  }

  async function saveOptions() {
    if (!optionsRef.current) return;
    let body: ReturnType<typeof readToolOptions>;
    try {
      body = readToolOptions(new FormData(optionsRef.current), ['nmap', 'zap']);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setSavingOptions(true);
    setError(null);
    try {
      await api(`/targets/${targetId}/scan-options`, { method: 'PUT', body });
      await saved.reload();
      setDirty(false);
      setFormVersion((v) => v + 1);
      toast({ title: 'Scan options saved', body: 'The next run uses them.' });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSavingOptions(false);
    }
  }

  function discardOptions() {
    setDirty(false);
    setError(null);
    setFormVersion((v) => v + 1);
  }

  async function run() {
    setError(null);
    setNotice(null);
    if (dirty) {
      setError('Save or discard your scan option changes first.');
      return;
    }
    // No options in the request: the API uses the target's saved ones.
    const body = {};
    setStarting(true);
    try {
      const res = await api<{ runs: unknown[]; skipped: Array<{ tool: string; reason: string }> }>(`/targets/${targetId}/scans/all`, { method: 'POST', body });
      // Each skip carries its own reason (scope, or an option the server refuses), so show it as is.
      if (res.data.skipped.length > 0) setNotice(`Skipped ${res.data.skipped.map((s) => `${s.tool.replace('_', ' ')} (${s.reason})`).join('; ')}.`);
      await reload();
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  }

  const steps = buildSteps(a, targetId, scopeRules);

  return (
    <section className="relative border-2 border-black bg-white">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black px-5 pt-4 pb-4">
        <div className="max-w-xl">
          <h2 className="flex items-center gap-2 font-display text-2xl font-extrabold text-black">
            <Radar className="h-6 w-6 text-black" aria-hidden />
            Assessment
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-600">
            Runs every tool against <span className="font-bold text-black">{baseUrl}</span> within its scope. Each finished scan becomes
            findings automatically, and the AI reads it for anything the rules miss. Nothing is confirmed until you verify it.
          </p>
          {a?.started_at && <p className="mt-2 text-xs text-ink-500">Last run started {formatDateTime(a.started_at)}</p>}
        </div>
        {canRun && (
          <div className="flex flex-wrap gap-2">
            {busy && (
              <Button size="lg" variant="danger" onClick={() => void abort()} loading={aborting}>
                {!aborting && <OctagonX className="h-[18px] w-[18px]" aria-hidden />}
                Abort
              </Button>
            )}
            <Button size="lg" onClick={() => void run()} loading={starting} disabled={busy || dirty} title={dirty ? 'Save or discard your scan option changes first' : undefined}>
              {!starting && <ShieldCheck className="h-[18px] w-[18px]" aria-hidden />}
              {busy ? 'Assessment running' : a?.batch_id ? 'Run again' : 'Run full assessment'}
            </Button>
          </div>
        )}
      </div>
      <div className="px-5 py-4">
        {assessment.error ? <Alert kind="error">{assessment.error}</Alert> : <Track steps={steps} />}
        {canRun && (
          <details className="mt-5 border-t border-ink-200 pt-3">
            <summary className="cursor-pointer text-sm font-bold text-black">Scan options (Nmap and ZAP)</summary>
            {busy && <p className="mt-2 text-sm text-ink-600">Scan options are locked while the assessment runs.</p>}
            {saved.error && <Alert kind="error">{saved.error}</Alert>}
            {saved.data && (
              <form
                key={`${formVersion}-${saved.data.updated_at ?? 'none'}`}
                ref={optionsRef}
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveOptions();
                }}
                onChange={() => setDirty(true)}
                noValidate
              >
                <fieldset disabled={busy || savingOptions} className="mt-3 grid max-w-3xl grid-cols-1 gap-3 disabled:opacity-60 sm:grid-cols-2">
                  <ToolOptionFields tools={['nmap', 'zap']} idPrefix="assess" initial={saved.data} />
                </fieldset>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button type="submit" loading={savingOptions} disabled={!dirty || busy}>
                    <Save className="h-4 w-4" aria-hidden />
                    Save options
                  </Button>
                  <Button variant="secondary" onClick={discardOptions} disabled={!dirty || savingOptions}>
                    Discard changes
                  </Button>
                  {dirty && <span className="text-sm font-semibold text-amber-700">Unsaved changes: save them before running.</span>}
                  {!dirty && saved.data.updated_at && <span className="text-xs text-ink-500">Saved {formatDateTime(saved.data.updated_at)}</span>}
                </div>
              </form>
            )}
          </details>
        )}
        {a?.batch_id && <LiveLog lines={log.lines} busy={busy} connected={log.connected} />}
        {(error || notice) && (
          <div className="mt-5 space-y-2">
            {error && <Alert kind="error">{error}</Alert>}
            {notice && <Alert kind="info">{notice}</Alert>}
          </div>
        )}
        {a && !a.batch_id && !canRun && <p className="mt-4 text-sm text-ink-500">No assessment has been run on this target yet.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-ink-200 px-5 py-2 text-xs text-ink-600">
        <span className="flex items-center gap-1.5">
          <UserCheck className="h-3.5 w-3.5" aria-hidden />
          Tools and AI only suggest. An assessor confirms.
        </span>
        <span className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
          Secrets are removed before anything reaches the AI.
        </span>
      </div>
    </section>
  );
}
