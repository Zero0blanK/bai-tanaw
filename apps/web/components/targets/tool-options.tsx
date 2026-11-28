'use client';

import { NMAP_ALLOWED_FLAGS, NMAP_SCRIPT_CATEGORIES, NMAP_TIMINGS, NmapOptions, ZAP_MAX_DEPTH, ZapOptions, type NmapOptionsInput, type ScanOptionsInput, type ZapOptionsInput } from '@tanaw/shared';
import { useState } from 'react';
import { Alert, Spinner } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/form';
import { useApi } from '@/hooks/useApi';

interface ScanAddon {
  id: string;
  name: string;
  description: string;
  status: string;
  rules: number;
}

/** Installed ZAP add-ons that bring scan rules. Unticked ones have their rules switched off for this scan only. */
function ZapAddonChoice({ excluded = [] }: { excluded?: string[] | undefined }) {
  const addons = useApi<ScanAddon[]>('/zap/addons');
  // Tracked only to warn when everything is unticked; the form still reads the checkboxes themselves.
  const [off, setOff] = useState<Set<string>>(() => new Set(excluded));
  const allOff = Boolean(addons.data && addons.data.length > 0 && addons.data.every((a) => off.has(a.id)));
  return (
    <fieldset className="sm:col-span-2">
      <legend className="text-sm font-bold text-black">ZAP add-ons in this scan</legend>
      <p className="mt-0.5 text-xs text-ink-500">
        Untick an add-on to leave its scan rules out of this scan only. It stays installed. Admins install more in Settings → ZAP
        add-ons.
      </p>
      {addons.loading && !addons.data && <Spinner />}
      {addons.error && <Alert kind="error">{addons.error}</Alert>}
      {addons.data && addons.data.length === 0 && <p className="mt-2 text-sm text-ink-500">No installed add-on brings scan rules.</p>}
      {allOff && (
        <div className="mt-2">
          <Alert kind="warning">Every add-on is unticked: ZAP will crawl the site but run almost no scan rules, so it will find very little.</Alert>
        </div>
      )}
      {addons.data && addons.data.length > 0 && (
        <ul className="mt-2 grid max-h-64 grid-cols-1 gap-x-4 gap-y-1.5 overflow-y-auto sm:grid-cols-2">
          {addons.data.map((a) => (
            <li key={a.id}>
              {/* Every listed id is sent once, so unticked ones can be told apart from ones that weren't shown. */}
              <input type="hidden" name="zap_addon_listed" value={a.id} />
              <label className="flex items-start gap-2 text-sm text-ink-700" title={a.description}>
                <input
                  type="checkbox"
                  name="zap_addon"
                  value={a.id}
                  defaultChecked={!excluded.includes(a.id)}
                  onChange={(e) =>
                    setOff((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.delete(a.id);
                      else next.add(a.id);
                      return next;
                    })
                  }
                  className="mt-1"
                />
                <span>
                  {a.name} <span className="text-xs text-ink-500">({a.rules} rule{a.rules === 1 ? '' : 's'}, {a.status})</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

const TIMING_LABEL: Record<(typeof NMAP_TIMINGS)[number], string> = {
  T2: 'Polite (slow, gentle on the server)',
  T3: 'Normal',
  T4: 'Aggressive (faster, noisier)',
};

/**
 * Named inputs for the Nmap and/or ZAP options, starting from `initial` (a target's saved options). Read them back
 * with readToolOptions(new FormData(form)). Remount with a new key to reset them.
 */
export function ToolOptionFields({ tools, idPrefix, initial }: { tools: Array<'nmap' | 'zap'>; idPrefix: string; initial?: ScanOptionsInput | undefined }) {
  const nmap = initial?.nmap;
  const zap = initial?.zap;
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      {tools.includes('nmap') && (
        <>
          <Field label="Nmap timing" htmlFor={id('nmap-timing')}>
            <Select id={id('nmap-timing')} name="nmap_timing" defaultValue={nmap?.timing ?? 'T3'}>
              {NMAP_TIMINGS.map((t) => (
                <option key={t} value={t}>
                  {TIMING_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-700">
            <input type="checkbox" name="nmap_version" defaultChecked={nmap?.version_detection ?? true} />
            Detect service versions (-sV)
          </label>
          <Field
            label="Extra Nmap flags"
            htmlFor={id('nmap-flags')}
            className="sm:col-span-2"
            hint={`Allowed: ${NMAP_ALLOWED_FLAGS.join(' ')}. --script takes categories only (${NMAP_SCRIPT_CATEGORIES.join(', ')}); intrusive, external, brute, dos and exploit scripts never run.`}
          >
            <Input id={id('nmap-flags')} name="nmap_flags" defaultValue={nmap?.flags ?? ''} placeholder="--open --version-intensity 5 --script safe" autoComplete="off" spellCheck={false} />
          </Field>
        </>
      )}
      {tools.includes('zap') && (
        <>
          <Field label="ZAP spider time (minutes)" htmlFor={id('zap-minutes')} hint="Leave empty for the server default. The server sets the maximum.">
            <Input id={id('zap-minutes')} name="zap_minutes" defaultValue={zap?.spider_minutes ?? ''} type="number" inputMode="numeric" min={1} max={60} step={1} />
          </Field>
          <Field label="ZAP crawl depth" htmlFor={id('zap-depth')} hint={`How many links deep the spider goes (1-${ZAP_MAX_DEPTH}, default 5).`}>
            <Input id={id('zap-depth')} name="zap_depth" defaultValue={zap?.max_depth ?? ''} type="number" inputMode="numeric" min={1} max={ZAP_MAX_DEPTH} step={1} />
          </Field>
          <ZapAddonChoice excluded={zap?.exclude_addons} />
          <label className="flex items-start gap-2 text-sm text-ink-700 sm:col-span-2">
            <input type="checkbox" name="zap_active" defaultChecked={zap?.active_scan ?? false} className="mt-1" />
            <span>
              Active scan (sends attacks). Only works when the server allows it, and only with written approval to attack the
              target.
            </span>
          </label>
        </>
      )}
    </>
  );
}

/** A whole number, or undefined when the field is empty. Anything else is an error (no silent 0). */
function wholeNumber(raw: FormDataEntryValue | null, label: string): number | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  if (!/^\d+$/.test(text)) throw new Error(`${label} must be a whole number`);
  return Number(text);
}

/** Listed add-ons that were unticked. Nothing is sent when every one stays ticked. */
function excludedAddons(form: FormData): { exclude_addons?: string[] } {
  const kept = new Set(form.getAll('zap_addon').map(String));
  const excluded = form
    .getAll('zap_addon_listed')
    .map(String)
    .filter((id) => !kept.has(id));
  return excluded.length > 0 ? { exclude_addons: excluded } : {};
}

/** Builds the nmap/zap request fields from the form. Throws an Error with a readable message when a value is invalid. */
export function readToolOptions(form: FormData, tools: Array<'nmap' | 'zap'>): { nmap?: NmapOptionsInput; zap?: ZapOptionsInput } {
  const out: { nmap?: NmapOptionsInput; zap?: ZapOptionsInput } = {};
  if (tools.includes('nmap')) {
    const flags = String(form.get('nmap_flags') ?? '').trim();
    const parsed = NmapOptions.safeParse({
      timing: form.get('nmap_timing') ?? undefined,
      version_detection: form.get('nmap_version') === 'on',
      ...(flags ? { flags } : {}),
    });
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('; '));
    out.nmap = parsed.data;
  }
  if (tools.includes('zap')) {
    const raw = {
      spider_minutes: wholeNumber(form.get('zap_minutes'), 'ZAP spider time'),
      max_depth: wholeNumber(form.get('zap_depth'), 'ZAP crawl depth'),
      ...(form.get('zap_active') === 'on' ? { active_scan: true } : {}),
      ...excludedAddons(form),
    };
    const parsed = ZapOptions.safeParse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)));
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    if (Object.keys(parsed.data).length > 0) out.zap = parsed.data;
  }
  return out;
}
