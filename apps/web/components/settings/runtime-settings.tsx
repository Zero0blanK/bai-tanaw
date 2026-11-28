'use client';

import { RuntimeSettingsBody } from '@tanaw/shared';
import { Save } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { useApi } from '@/hooks/useApi';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export type RuntimeKey =
  | 'nmap_default_ports'
  | 'tool_timeout_minutes'
  | 'zap_spider_max_minutes'
  | 'worker_concurrency'
  | 'max_import_size_mb'
  | 'ai_daily_limit'
  | 'ai_max_input_chars'
  | 'ollama_url';

type RuntimeValues = Record<RuntimeKey, string | number>;

interface RuntimeView {
  effective: RuntimeValues;
  saved: Partial<RuntimeValues>;
  defaults: RuntimeValues;
  updated_at: string | null;
  updated_by: { id: string; name: string } | null;
}

export interface RuntimeField {
  key: RuntimeKey;
  label: string;
  hint: string;
  kind: 'number' | 'text';
  min?: number;
  max?: number;
}

/**
 * Edits some of the runtime limits. An empty field uses the .env value (shown as its placeholder); a filled one
 * overrides it. Only changed fields are sent, so two cards never overwrite each other's fields.
 */
export function RuntimeSettingsCard({ title, description, fields }: { title: string; description: string; fields: RuntimeField[] }) {
  const settings = useApi<RuntimeView>('/settings/runtime');
  const [values, setValues] = useState<Partial<Record<RuntimeKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const data = settings.data;

  useEffect(() => {
    if (!data) return;
    setValues(Object.fromEntries(fields.map((f) => [f.key, data.saved[f.key] === undefined ? '' : String(data.saved[f.key])])));
  }, [data, fields]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const body: Record<string, string | number | null> = {};
    for (const f of fields) {
      const text = (values[f.key] ?? '').trim();
      const before = data.saved[f.key] === undefined ? '' : String(data.saved[f.key]);
      if (text === before) continue;
      if (text === '') body[f.key] = null;
      else if (f.kind === 'number') {
        // Whole numbers only: no silent 0 or truncated decimals.
        if (!/^\d+$/.test(text)) {
          setError(`${f.label} must be a whole number`);
          return;
        }
        body[f.key] = Number(text);
      } else body[f.key] = text;
    }
    if (Object.keys(body).length === 0) {
      toast({ title: 'Nothing changed' });
      return;
    }
    const parsed = RuntimeSettingsBody.safeParse(body);
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => `${fields.find((f) => f.key === i.path[0])?.label ?? String(i.path[0])}: ${i.message}`).join('; '));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api('/settings/runtime', { method: 'PUT', body: parsed.data });
      toast({ title: `${title} saved`, body: 'New values apply to the next request or job.' });
      await settings.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (settings.loading && !data) return <Spinner />;
  if (settings.error || !data) return <Alert kind="error">{settings.error ?? 'Could not load settings'}</Alert>;

  return (
    <Card className="mt-6">
      <CardHeader title={title} description={description} />
      <CardBody>
        <form onSubmit={submit} className="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
          {fields.map((f) => {
            const overridden = data.saved[f.key] !== undefined;
            return (
              <Field
                key={f.key}
                label={f.label}
                htmlFor={`rt-${f.key}`}
                hint={`${f.hint} Empty uses .env (${String(data.defaults[f.key])}).`}
              >
                <div className="flex items-center gap-2">
                  <Input
                    id={`rt-${f.key}`}
                    value={values[f.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    placeholder={String(data.defaults[f.key])}
                    inputMode={f.kind === 'number' ? 'numeric' : 'text'}
                    {...(f.kind === 'number' ? { type: 'number', min: f.min, max: f.max, step: 1 } : { type: 'text' })}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {overridden ? <Badge tone="blue">Settings</Badge> : <Badge tone="slate">.env</Badge>}
                </div>
              </Field>
            );
          })}
          {error && (
            <div className="sm:col-span-2">
              <Alert kind="error">{error}</Alert>
            </div>
          )}
          <div className="sm:col-span-2">
            <Button type="submit" loading={saving}>
              <Save className="h-4 w-4" aria-hidden />
              Save
            </Button>
          </div>
        </form>
        {data.updated_at && (
          <p className="mt-4 text-xs text-ink-500">
            Last changed {formatDateTime(data.updated_at)}
            {data.updated_by ? ` by ${data.updated_by.name}` : ''}.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

export const SCANNING_FIELDS: RuntimeField[] = [
  { key: 'nmap_default_ports', label: 'Nmap default ports', hint: 'Ports Nmap checks when a scan names none, e.g. 80,443 or 8000-8100.', kind: 'text' },
  { key: 'tool_timeout_minutes', label: 'Tool time limit (minutes)', hint: 'Longest one Nmap or ZAP scan may run, 1-60.', kind: 'number', min: 1, max: 60 },
  { key: 'zap_spider_max_minutes', label: 'ZAP spider maximum (minutes)', hint: 'The most a user may pick for the spider, 1-60.', kind: 'number', min: 1, max: 60 },
  { key: 'worker_concurrency', label: 'Jobs at once', hint: 'How many scans and AI jobs the worker runs together, 1-10. Applies within 30 s.', kind: 'number', min: 1, max: 10 },
  { key: 'max_import_size_mb', label: 'Report import limit (MB)', hint: 'Largest Nmap or ZAP report a user may import, 1-50.', kind: 'number', min: 1, max: 50 },
];

export const AI_LIMIT_FIELDS: RuntimeField[] = [
  { key: 'ai_daily_limit', label: 'AI calls per user per day', hint: 'Automatic and manual AI jobs, reset at midnight Philippine time. 0 turns AI off.', kind: 'number', min: 0, max: 1000 },
  { key: 'ai_max_input_chars', label: 'AI input limit (characters)', hint: 'Tool output sent to the AI is cut to this size, 1,000-100,000.', kind: 'number', min: 1000, max: 100000 },
  { key: 'ollama_url', label: 'Ollama URL', hint: 'Where the worker reaches Ollama when it is the provider.', kind: 'text' },
];
