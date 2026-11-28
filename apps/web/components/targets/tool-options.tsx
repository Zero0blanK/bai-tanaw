'use client';

import { NMAP_ALLOWED_FLAGS, NMAP_SCRIPT_CATEGORIES, NMAP_TIMINGS, NmapOptions, ZAP_MAX_DEPTH, ZAP_RULE_SETS, ZapOptions, type NmapOptionsInput, type ZapOptionsInput } from '@tanaw/shared';
import { Field, Input, Select } from '@/components/ui/form';

const TIMING_LABEL: Record<(typeof NMAP_TIMINGS)[number], string> = {
  T2: 'Polite (slow, gentle on the server)',
  T3: 'Normal',
  T4: 'Aggressive (faster, noisier)',
};

/** Named inputs for the Nmap and/or ZAP options. Read them back with readToolOptions(new FormData(form)). */
export function ToolOptionFields({ tools, idPrefix }: { tools: Array<'nmap' | 'zap'>; idPrefix: string }) {
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      {tools.includes('nmap') && (
        <>
          <Field label="Nmap timing" htmlFor={id('nmap-timing')}>
            <Select id={id('nmap-timing')} name="nmap_timing" defaultValue="T3">
              {NMAP_TIMINGS.map((t) => (
                <option key={t} value={t}>
                  {TIMING_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink-700">
            <input type="checkbox" name="nmap_version" defaultChecked />
            Detect service versions (-sV)
          </label>
          <Field
            label="Extra Nmap flags"
            htmlFor={id('nmap-flags')}
            className="sm:col-span-2"
            hint={`Allowed: ${NMAP_ALLOWED_FLAGS.join(' ')}. --script takes categories only (${NMAP_SCRIPT_CATEGORIES.join(', ')}); intrusive, external, brute, dos and exploit scripts never run.`}
          >
            <Input id={id('nmap-flags')} name="nmap_flags" placeholder="--open --version-intensity 5 --script safe" autoComplete="off" spellCheck={false} />
          </Field>
        </>
      )}
      {tools.includes('zap') && (
        <>
          <Field label="ZAP spider time (minutes)" htmlFor={id('zap-minutes')} hint="Leave empty for the server default. The server sets the maximum.">
            <Input id={id('zap-minutes')} name="zap_minutes" type="number" inputMode="numeric" min={1} max={60} step={1} />
          </Field>
          <Field label="ZAP crawl depth" htmlFor={id('zap-depth')} hint={`How many links deep the spider goes (1-${ZAP_MAX_DEPTH}, default 5).`}>
            <Input id={id('zap-depth')} name="zap_depth" type="number" inputMode="numeric" min={1} max={ZAP_MAX_DEPTH} step={1} />
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-bold text-black">ZAP rule sets</legend>
            <p className="mt-0.5 text-xs text-ink-500">
              Release rules are stable. Beta and alpha rules come from the Beta and Alpha rule add-ons (Settings → ZAP add-ons): they
              find more, with more false positives. Unticked sets are switched off for this scan only.
            </p>
            <div className="mt-2 flex flex-wrap gap-4">
              {ZAP_RULE_SETS.map((set) => (
                <label key={set} className="flex items-center gap-2 text-sm text-ink-700">
                  <input type="checkbox" name="zap_rule_sets" value={set} defaultChecked />
                  {set[0]?.toUpperCase() + set.slice(1)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-start gap-2 text-sm text-ink-700 sm:col-span-2">
            <input type="checkbox" name="zap_active" className="mt-1" />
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

/** All three ticked means "whatever ZAP has on", so nothing is sent; none ticked is an error. */
function ruleSets(form: FormData): { rule_sets?: string[] } {
  const picked = form.getAll('zap_rule_sets').map(String);
  if (picked.length === 0) throw new Error('Pick at least one ZAP rule set');
  return picked.length === ZAP_RULE_SETS.length ? {} : { rule_sets: picked };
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
      ...ruleSets(form),
    };
    const parsed = ZapOptions.safeParse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)));
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    if (Object.keys(parsed.data).length > 0) out.zap = parsed.data;
  }
  return out;
}
