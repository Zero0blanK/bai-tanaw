// Extra Nmap flags a user may add to a scan. Allowlist only: anything not listed is refused, because free-form flags
// could write or read files on the worker (-oN, -iL), run arbitrary scripts (--script=/path), or send traffic the
// scope check never approved (--top-ports, -D, --proxies). Host, ports and timing have their own fields.
// The API checks the flags when the scan starts; the worker checks them again before running Nmap.

/** Script categories a user may pick. External, intrusive, brute, dos, exploit and malware scripts are always excluded. */
export const NMAP_SCRIPT_CATEGORIES = ['default', 'safe', 'discovery', 'version', 'vuln'] as const;
const SCRIPT_EXCLUDE = 'not external and not intrusive and not brute and not dos and not exploit and not malware';

type FlagRule = { kind: 'switch' } | { kind: 'int'; min: number; max: number; suffix?: string } | { kind: 'scripts' };

const RULES: Record<string, FlagRule> = {
  '-sT': { kind: 'switch' },
  '-n': { kind: 'switch' },
  '--open': { kind: 'switch' },
  '--reason': { kind: 'switch' },
  '--version-light': { kind: 'switch' },
  '--version-all': { kind: 'switch' },
  '--version-intensity': { kind: 'int', min: 0, max: 9 },
  '--max-rate': { kind: 'int', min: 1, max: 1000 },
  '--scan-delay': { kind: 'int', min: 0, max: 5000, suffix: 'ms' },
  '--script': { kind: 'scripts' },
};

export const NMAP_ALLOWED_FLAGS = Object.keys(RULES);
export const NMAP_FLAGS_MAX_LENGTH = 200;

export type NmapFlagsResult = { ok: true; args: string[] } | { ok: false; error: string };

/**
 * Parses user-typed flags ("--open --version-intensity 5 --script=safe,vuln") into argv entries Nmap gets as is.
 * Values may follow the flag after a space or "=". Returns the normalized argv, or why it was refused.
 */
export function parseNmapFlags(input: string): NmapFlagsResult {
  if (input.length > NMAP_FLAGS_MAX_LENGTH) return { ok: false, error: `Nmap flags may be at most ${NMAP_FLAGS_MAX_LENGTH} characters` };
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  const args: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] as string;
    const eq = token.indexOf('=');
    const name = eq > 0 ? token.slice(0, eq) : token;
    const rule = RULES[name];
    if (!rule) return { ok: false, error: `Nmap flag "${name.slice(0, 40)}" is not allowed. Allowed: ${NMAP_ALLOWED_FLAGS.join(' ')}` };
    if (seen.has(name)) return { ok: false, error: `Nmap flag ${name} is given twice` };
    seen.add(name);

    if (rule.kind === 'switch') {
      if (eq > 0) return { ok: false, error: `Nmap flag ${name} takes no value` };
      args.push(name);
      continue;
    }
    let value = eq > 0 ? token.slice(eq + 1) : tokens[i + 1];
    if (eq <= 0) i += 1;
    if (value === undefined || value === '') return { ok: false, error: `Nmap flag ${name} needs a value` };

    if (rule.kind === 'int') {
      if (rule.suffix && value.endsWith(rule.suffix)) value = value.slice(0, -rule.suffix.length);
      if (!/^\d{1,5}$/.test(value)) return { ok: false, error: `Nmap flag ${name} needs a whole number` };
      const n = Number(value);
      if (n < rule.min || n > rule.max) return { ok: false, error: `Nmap flag ${name} must be between ${rule.min} and ${rule.max}` };
      args.push(name, `${n}${rule.suffix ?? ''}`);
      continue;
    }

    const categories = value.split(',').map((c) => c.trim().toLowerCase());
    const unknown = categories.find((c) => !(NMAP_SCRIPT_CATEGORIES as readonly string[]).includes(c));
    if (unknown !== undefined) {
      return { ok: false, error: `--script takes script categories only: ${NMAP_SCRIPT_CATEGORIES.join(', ')} (got "${unknown.slice(0, 40)}")` };
    }
    const picked = [...new Set(categories)];
    args.push(`--script=(${picked.join(' or ')}) and ${SCRIPT_EXCLUDE}`);
  }
  return { ok: true, args };
}
