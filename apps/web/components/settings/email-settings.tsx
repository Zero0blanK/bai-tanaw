'use client';

import { EmailSettingsBody } from '@tanaw/shared';
import { Lock, RotateCcw, Send } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/shared/auth-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm';
import { Alert, Spinner } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { useApi } from '@/hooks/useApi';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface EmailView {
  source: 'settings' | 'env';
  enabled: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  user: string | null;
  pass_stored: boolean;
  pass_hint: string | null;
  from: string;
  notify_to: string[];
  problem: string | null;
  updated_at: string | null;
  updated_by: { id: string; name: string } | null;
}

/** SMTP settings for the assessment result emails, plus a test email. The password is write-only. */
export function EmailSettingsCard() {
  const settings = useApi<EmailView>('/settings/email');
  const { user } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const [form, setForm] = useState({ enabled: false, host: '', port: '587', secure: false, user: '', pass: '', from: '', notify_to: '' });
  const [testTo, setTestTo] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const data = settings.data;

  useEffect(() => {
    if (!data) return;
    setForm({
      enabled: data.enabled,
      host: data.host ?? '',
      port: String(data.port),
      secure: data.secure,
      user: data.user ?? '',
      pass: '',
      from: data.from,
      notify_to: data.notify_to.join(', '),
    });
  }, [data]);
  useEffect(() => {
    if (user?.email && !testTo) setTestTo(user.email);
  }, [user, testTo]);

  const set = (k: keyof typeof form) => (value: string | boolean) => setForm((f) => ({ ...f, [k]: value }));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d+$/.test(form.port.trim())) {
      setError('Port must be a whole number');
      return;
    }
    const parsed = EmailSettingsBody.safeParse({
      enabled: form.enabled,
      host: form.host.trim() || null,
      port: Number(form.port.trim()),
      secure: form.secure,
      user: form.user.trim() || null,
      ...(form.pass ? { pass: form.pass } : {}),
      from: form.from.trim(),
      notify_to: form.notify_to
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => `${String(i.path[0] ?? 'form')}: ${i.message}`).join('; '));
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api('/settings/email', { method: 'PUT', body: parsed.data });
      // The password leaves the browser once; drop it from memory right away.
      setForm((f) => ({ ...f, pass: '' }));
      toast({ title: 'Email settings saved', body: 'The next assessment email uses them.' });
      await settings.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    const ok = await confirm({
      title: 'Go back to the .env email settings?',
      body: 'The saved SMTP settings and the stored password are deleted. Emails then use SMTP_HOST and the other values from .env.',
      confirmLabel: 'Reset to .env',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api('/settings/email', { method: 'DELETE' });
      toast({ title: 'Email settings reset to .env' });
      await settings.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function test() {
    setTesting(true);
    setNotice(null);
    setError(null);
    try {
      const { data: r } = await api<{ ok: boolean; detail: string }>('/settings/email/test', { method: 'POST', body: { to: testTo.trim() } });
      setNotice({ kind: r.ok ? 'success' : 'error', text: r.detail });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setTesting(false);
    }
  }

  if (settings.loading && !data) return <Spinner />;
  if (settings.error || !data) return <Alert kind="error">{settings.error ?? 'Could not load email settings'}</Alert>;

  return (
    <Card>
      <CardHeader
        title="Assessment emails"
        description="When a full assessment finishes, the worker emails a summary to the person who started it and to the extra recipients."
        actions={
          <div className="flex gap-2">
            <Badge tone={data.source === 'settings' ? 'blue' : 'slate'}>{data.source === 'settings' ? 'Saved in Settings' : 'From .env'}</Badge>
            {data.enabled && !data.problem ? <Badge tone="green">On</Badge> : <Badge tone="amber">Off</Badge>}
          </div>
        }
      />
      <CardBody className="space-y-4">
        {data.problem && data.enabled && <Alert kind="warning">{data.problem}</Alert>}
        <form onSubmit={save} className="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
          <label className="flex items-center gap-2 text-sm font-bold text-black sm:col-span-2">
            <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled')(e.target.checked)} />
            Send assessment emails
          </label>
          <Field label="SMTP host" htmlFor="smtp-host" hint="In development, 127.0.0.1 with port 1025 is Mailpit (http://localhost:8025).">
            <Input id="smtp-host" value={form.host} onChange={(e) => set('host')(e.target.value)} placeholder="smtp.example.com" autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Port" htmlFor="smtp-port" hint="587 for STARTTLS, 465 for TLS, 1025 for Mailpit.">
            <Input id="smtp-port" type="number" min={1} max={65535} step={1} inputMode="numeric" value={form.port} onChange={(e) => set('port')(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm text-ink-700 sm:col-span-2">
            <input type="checkbox" checked={form.secure} onChange={(e) => set('secure')(e.target.checked)} />
            TLS from the start (port 465). Leave off for STARTTLS.
          </label>
          <Field label="User name" htmlFor="smtp-user" hint="Leave empty if the server needs no sign-in.">
            <Input id="smtp-user" value={form.user} onChange={(e) => set('user')(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field
            label="Password"
            htmlFor="smtp-pass"
            hint={
              data.pass_stored
                ? `A password${data.pass_hint ? ` ending in ${data.pass_hint}` : ''} is stored. Type a new one to replace it, or leave this empty to keep it.`
                : 'Encrypted on the server and never shown again.'
            }
          >
            <Input id="smtp-pass" type="password" value={form.pass} onChange={(e) => set('pass')(e.target.value)} autoComplete="new-password" data-1p-ignore />
          </Field>
          <Field label="From" htmlFor="smtp-from" className="sm:col-span-2">
            <Input id="smtp-from" value={form.from} onChange={(e) => set('from')(e.target.value)} placeholder="Bai-Tanaw <no-reply@example.com>" />
          </Field>
          <Field label="Extra recipients" htmlFor="smtp-to" className="sm:col-span-2" hint="Comma-separated, up to 20. The person who started the run always gets the email.">
            <Input id="smtp-to" value={form.notify_to} onChange={(e) => set('notify_to')(e.target.value)} placeholder="lead@example.com, team@example.com" />
          </Field>
          {error && (
            <div className="sm:col-span-2">
              <Alert kind="error">{error}</Alert>
            </div>
          )}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" loading={saving}>
              <Lock className="h-4 w-4" aria-hidden />
              Save
            </Button>
            {data.source === 'settings' && (
              <Button variant="danger" onClick={() => void reset()} disabled={saving}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                Reset to .env
              </Button>
            )}
          </div>
        </form>

        <div className="max-w-3xl border-t border-ink-200 pt-4">
          <p className="text-sm font-bold text-black">Send a test email</p>
          <p className="mt-0.5 text-xs text-ink-500">Uses the settings shown as saved above, not unsaved changes.</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Field label="To" htmlFor="smtp-test-to" className="min-w-[16rem] flex-1">
              <Input id="smtp-test-to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
            </Field>
            <Button variant="secondary" onClick={() => void test()} loading={testing} disabled={!testTo.trim()}>
              <Send className="h-4 w-4" aria-hidden />
              Send test
            </Button>
          </div>
          {notice && (
            <div className="mt-3">
              <Alert kind={notice.kind}>{notice.text}</Alert>
            </div>
          )}
        </div>
        {data.updated_at && (
          <p className="text-xs text-ink-500">
            Last changed {formatDateTime(data.updated_at)}
            {data.updated_by ? ` by ${data.updated_by.name}` : ''}.
          </p>
        )}
      </CardBody>
    </Card>
  );
}
