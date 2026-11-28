'use client';

import { AI_DEFAULT_MODELS, AI_PROVIDERS, AiSettingsBody, aiProviderNeedsAccount, aiProviderNeedsKey, type AiProvider } from '@tanaw/shared';
import { Download, ExternalLink, KeyRound, Lock, PlugZap, Trash2 } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/shared/auth-provider';
import { PageHeader } from '@/components/shared/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/feedback';
import { useConfirm } from '@/components/ui/confirm';
import { Field, Input, SearchInput, Select } from '@/components/ui/form';
import { Table, Td, Th } from '@/components/ui/table';
import { Tabs } from '@/components/ui/tabs';
import { EmailSettingsCard } from '@/components/settings/email-settings';
import { AI_LIMIT_FIELDS, RuntimeSettingsCard, SCANNING_FIELDS } from '@/components/settings/runtime-settings';
import { useToast } from '@/components/ui/toast';
import { useApi } from '@/hooks/useApi';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface AiSettings {
  provider: AiProvider;
  model: string;
  account_id: string | null;
  needs_key: boolean;
  key_stored: boolean;
  key_hint: string | null;
  configured: boolean;
  problem: string | null;
  updated_at: string | null;
  updated_by: { id: string; name: string } | null;
}

const PROVIDER_LABEL: Record<AiProvider, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  cloudflare: 'Cloudflare Workers AI',
  ollama: 'Ollama (local)',
};

const MODEL_HINT: Record<AiProvider, string> = {
  openrouter: 'An OpenRouter model id that supports structured outputs, e.g. openai/gpt-4.1-mini.',
  openai: 'An OpenAI model id, e.g. gpt-4.1-mini.',
  cloudflare: 'A Workers AI model that supports JSON mode, e.g. @cf/meta/llama-3.3-70b-instruct-fp8-fast.',
  ollama: 'A model pulled into Ollama, e.g. llama3.1:8b. The worker reaches Ollama at OLLAMA_URL.',
};

const KEY_PLACEHOLDER: Record<AiProvider, string> = {
  openrouter: 'sk-or-v1-…',
  openai: 'sk-…',
  cloudflare: 'Cloudflare API token with Workers AI permission',
  ollama: '',
};

function AiSettingsCard() {
  const settings = useApi<AiSettings>('/settings/ai');
  const [provider, setProvider] = useState<AiProvider>('openrouter');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [accountId, setAccountId] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  const current = settings.data;
  useEffect(() => {
    if (!current) return;
    setProvider(current.provider);
    setModel(current.model);
    setAccountId(current.account_id ?? '');
  }, [current]);

  async function save(body: unknown, message: string) {
    const parsed = AiSettingsBody.safeParse(body);
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api('/settings/ai', { method: 'PUT', body: parsed.data });
      // The key leaves the browser once; drop it from memory right away.
      setApiKey('');
      toast({ title: 'AI settings saved', body: message });
      await settings.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = apiKey.trim();
    void save(
      {
        provider,
        model: model.trim() || AI_DEFAULT_MODELS[provider],
        ...(key ? { api_key: key } : {}),
        ...(aiProviderNeedsAccount(provider) && accountId.trim() ? { account_id: accountId.trim() } : {}),
      },
      key ? 'The key was encrypted and stored. It will not be shown again.' : 'Provider and model updated.',
    );
  }

  async function test() {
    setTesting(true);
    setNotice(null);
    setError(null);
    try {
      const { data } = await api<{ ok: boolean; detail: string }>('/settings/ai/test', { method: 'POST' });
      setNotice({ kind: data.ok ? 'success' : 'error', text: data.detail });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setTesting(false);
    }
  }

  async function removeKey() {
    const ok = await confirm({
      title: 'Remove the stored API key?',
      body: 'Automatic AI interpretation and "Suggest fix" stop until a new key is saved. The encrypted key is deleted and cannot be recovered from Bai-Tanaw.',
      confirmLabel: 'Remove key',
      tone: 'danger',
    });
    if (!ok) return;
    void save({ provider, model: model.trim() || AI_DEFAULT_MODELS[provider], clear_key: true }, 'The stored key was deleted.');
  }

  if (settings.loading && !current) return <Spinner />;
  if (settings.error) return <Alert kind="error">{settings.error}</Alert>;

  const needsKey = aiProviderNeedsKey(provider);

  return (
    <Card>
      <CardHeader
        title="AI provider"
        description="Used by Interpret with AI and Suggest fix. Tool output is redacted before it is sent."
        actions={
          current &&
          (current.configured ? <Badge tone="green">Ready</Badge> : <Badge tone="amber">Not set up</Badge>)
        }
      />
      <CardBody className="space-y-4">
        {current?.problem && <Alert kind="warning">{current.problem}</Alert>}
        <form onSubmit={submit} className="grid max-w-xl grid-cols-1 gap-4" noValidate>
          <Field label="Provider" htmlFor="ai-provider">
            <Select
              id="ai-provider"
              value={provider}
              onChange={(e) => {
                const next = e.target.value as AiProvider;
                setProvider(next);
                if (!model || Object.values(AI_DEFAULT_MODELS).includes(model)) setModel(AI_DEFAULT_MODELS[next]);
              }}
            >
              {AI_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Model" htmlFor="ai-model" hint={MODEL_HINT[provider]}>
            <Input id="ai-model" value={model} onChange={(e) => setModel(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          {aiProviderNeedsAccount(provider) && (
            <Field label="Account ID" htmlFor="ai-account" hint="The 32-character id on the right of the Cloudflare dashboard (Workers AI → Use REST API).">
              <Input id="ai-account" value={accountId} onChange={(e) => setAccountId(e.target.value)} placeholder="0123456789abcdef0123456789abcdef" autoComplete="off" spellCheck={false} />
            </Field>
          )}
          {needsKey && (
            <Field
              label={provider === 'cloudflare' ? 'API token' : 'API key'}
              htmlFor="ai-key"
              hint={
                current?.key_stored
                  ? `A key ending in ${current.key_hint ?? '…'} is stored. Paste a new one to replace it, or leave this empty to keep it.`
                  : 'Paste the key. It is encrypted on the server before it is stored and is never shown again.'
              }
            >
              <Input
                id="ai-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={current?.key_stored ? `Stored (${current.key_hint ?? '…'})` : KEY_PLACEHOLDER[provider]}
                autoComplete="off"
                spellCheck={false}
                data-1p-ignore
              />
            </Field>
          )}
          {error && <Alert kind="error">{error}</Alert>}
          {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={saving}>
              <Lock className="h-4 w-4" aria-hidden />
              Save
            </Button>
            <Button variant="secondary" onClick={() => void test()} loading={testing} disabled={saving || !current?.configured}>
              <PlugZap className="h-4 w-4" aria-hidden />
              Test connection
            </Button>
            {current?.key_stored && (
              <Button variant="danger" onClick={() => void removeKey()} disabled={saving}>
                <KeyRound className="h-4 w-4" aria-hidden />
                Remove key
              </Button>
            )}
          </div>
        </form>
        <p className="text-xs text-ink-500">
          The key is encrypted with AES-256-GCM using a key derived (scrypt) from the server&apos;s SETTINGS_ENCRYPTION_KEY,
          and only the worker decrypts it, per AI job. Nobody can read it back through the app; only its last 4
          characters are shown.
          {current?.updated_at && (
            <>
              {' '}
              Last changed {formatDateTime(current.updated_at)}
              {current.updated_by ? ` by ${current.updated_by.name}` : ''}.
            </>
          )}
        </p>
      </CardBody>
    </Card>
  );
}

interface ZapAddon {
  id: string;
  name: string;
  description: string;
  version: string;
  status: string;
  installed: boolean;
  mandatory: boolean;
  info_url: string | null;
}

const MATURITY_TONE: Record<string, 'green' | 'amber' | 'orange'> = { release: 'green', beta: 'amber', alpha: 'orange' };

/** Add-ons from the ZAP marketplace. ZAP downloads them itself; installed ones apply to the next ZAP scan. */
function ZapAddonsCard() {
  const addons = useApi<ZapAddon[]>('/settings/zap/addons');
  const [search, setSearch] = useState('');
  const [installedOnly, setInstalledOnly] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (addons.data ?? []).filter(
      (a) => (!installedOnly || a.installed) && (!needle || a.name.toLowerCase().includes(needle) || a.id.toLowerCase().includes(needle) || a.description.toLowerCase().includes(needle)),
    );
  }, [addons.data, search, installedOnly]);
  const installedCount = addons.data?.filter((a) => a.installed).length ?? 0;

  // Same cap as the API: each install can take a while.
  const MAX_BULK = 20;
  const busy = busyId !== null || bulkBusy;
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BULK) next.add(id);
      return next;
    });

  async function installSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBulkBusy(true);
    setError(null);
    try {
      const { data } = await api<{ installed: string[]; failed: Array<{ id: string; error: string }> }>('/settings/zap/addons', { method: 'POST', body: { ids } });
      toast({ title: `${data.installed.length} of ${ids.length} add-ons installed`, body: 'They apply from the next ZAP scan.' });
      if (data.failed.length > 0) setError(`Not installed: ${data.failed.map((f) => `${f.id} (${f.error})`).join('; ')}`);
      setSelected(new Set(data.failed.map((f) => f.id)));
      await addons.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBulkBusy(false);
    }
  }

  async function change(addon: ZapAddon, install: boolean) {
    if (!install) {
      const ok = await confirm({
        title: `Remove ${addon.name}?`,
        body: 'ZAP stops using its rules from the next scan. You can install it again from the marketplace.',
        confirmLabel: 'Remove add-on',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setBusyId(addon.id);
    setError(null);
    try {
      await api(`/settings/zap/addons/${encodeURIComponent(addon.id)}`, { method: install ? 'POST' : 'DELETE' });
      toast({ title: install ? 'Add-on installed' : 'Add-on removed', body: `${addon.name}. It applies from the next ZAP scan.` });
      await addons.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardHeader
        title="ZAP add-ons"
        description="Extra scan rules and tools from the ZAP marketplace. Alpha and beta add-ons find more, with more false positives."
        actions={addons.data && <Badge tone="slate">{installedCount} installed</Badge>}
      />
      <div className="flex flex-wrap items-center gap-4 border-b border-ink-100 px-5 py-3">
        <SearchInput label="Search add-ons" placeholder="Search by name or id" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-[16rem] flex-1 sm:max-w-sm" />
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={installedOnly} onChange={(e) => setInstalledOnly(e.target.checked)} />
          Installed only
        </label>
        <Button className="ml-auto" onClick={() => void installSelected()} loading={bulkBusy} disabled={selected.size === 0 || busy}>
          <Download className="h-4 w-4" aria-hidden />
          Install selected{selected.size > 0 ? ` (${selected.size})` : ''}
        </Button>
      </div>
      {addons.loading && !addons.data && (
        <CardBody>
          <Spinner />
        </CardBody>
      )}
      {(addons.error || error) && (
        <CardBody>
          <Alert kind="error">{error ?? addons.error}</Alert>
        </CardBody>
      )}
      {addons.data && rows.length === 0 && (
        <CardBody>
          <p className="text-sm text-ink-500">No add-ons match.</p>
        </CardBody>
      )}
      {rows.length > 0 && (
        <div className="max-h-[32rem] overflow-y-auto">
          <Table>
            <thead>
              <tr>
                <Th className="w-10">
                  <span className="sr-only">Select</span>
                </Th>
                <Th>Add-on</Th>
                <Th>Maturity</Th>
                <Th>Version</Th>
                <Th className="text-right">Action</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <Td>
                    {!a.installed && (
                      <input
                        type="checkbox"
                        checked={selected.has(a.id)}
                        onChange={() => toggle(a.id)}
                        disabled={busy || (!selected.has(a.id) && selected.size >= MAX_BULK)}
                        aria-label={`Select ${a.name}`}
                      />
                    )}
                  </Td>
                  <Td>
                    <span className="flex items-center gap-1.5 font-semibold text-ink-900">
                      {a.name}
                      {a.info_url && (
                        <a href={a.info_url} target="_blank" rel="noopener noreferrer" className="text-ink-400 hover:text-ink-900" aria-label={`${a.name} documentation`}>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </a>
                      )}
                    </span>
                    <span className="mt-0.5 block max-w-xl text-xs text-ink-500">{a.description}</span>
                  </Td>
                  <Td>{a.status && <Badge tone={MATURITY_TONE[a.status] ?? 'slate'}>{a.status}</Badge>}</Td>
                  <Td className="tabular-nums text-ink-600">{a.version}</Td>
                  <Td className="text-right">
                    {a.installed ? (
                      a.mandatory ? (
                        <span className="text-xs text-ink-500">Built in</span>
                      ) : (
                        <Button size="sm" variant="danger" onClick={() => void change(a, false)} loading={busyId === a.id} disabled={busy}>
                          <Trash2 className="h-4 w-4" aria-hidden />
                          Remove
                        </Button>
                      )
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => void change(a, true)} loading={busyId === a.id} disabled={busy}>
                        <Download className="h-4 w-4" aria-hidden />
                        Install
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Card>
  );
}

const SETTINGS_TABS = [
  { value: 'ai', label: 'AI' },
  { value: 'scanning', label: 'Scanning' },
  { value: 'email', label: 'Email' },
  { value: 'zap', label: 'ZAP add-ons' },
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number]['value'];

export default function SettingsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const { can } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // The open tab lives in the URL (?tab=), so reloads and shared links land on it. Unknown → the first tab.
  const requested = params.get('tab');
  const tab: SettingsTab = SETTINGS_TABS.some((t) => t.value === requested) ? (requested as SettingsTab) : 'ai';
  const setTab = (next: string) => router.replace(next === 'ai' ? pathname : `${pathname}?tab=${encodeURIComponent(next)}`, { scroll: false });

  if (!can('ADMIN')) return <Alert kind="error">Only admins can change settings.</Alert>;
  return (
    <>
      <PageHeader title="Settings" description="Platform settings. Changes are recorded in the audit log." />
      <Tabs label="Settings sections" value={tab} onChange={setTab} tabs={SETTINGS_TABS.map((t) => ({ value: t.value, label: t.label }))} />
      <div role="tabpanel" aria-label={SETTINGS_TABS.find((t) => t.value === tab)?.label}>
        {tab === 'ai' && (
          <>
            <AiSettingsCard />
            <RuntimeSettingsCard title="AI limits" description="How much the AI may be used, and where Ollama runs." fields={AI_LIMIT_FIELDS} />
          </>
        )}
        {tab === 'scanning' && (
          <>
            <Alert kind="info">
              The allowlist of hosts, the active scan switch, secrets and service addresses stay in .env on purpose, so an admin
              account alone can never widen what Bai-Tanaw may attack.
            </Alert>
            <RuntimeSettingsCard title="Scan limits" description="Defaults and limits for every scan. Saved values replace the .env ones." fields={SCANNING_FIELDS} />
          </>
        )}
        {tab === 'email' && <EmailSettingsCard />}
        {tab === 'zap' && <ZapAddonsCard />}
      </div>
    </>
  );
}
