import { describe, expect, it } from 'vitest';
import { parseNmapFlags } from './nmapFlags.js';

describe('parseNmapFlags', () => {
  it('normalizes allowed flags, with values after a space or =', () => {
    expect(parseNmapFlags(' --open  --version-intensity 5 --max-rate=100 --scan-delay 200ms -n ')).toEqual({
      ok: true,
      args: ['--open', '--version-intensity', '5', '--max-rate', '100', '--scan-delay', '200ms', '-n'],
    });
    expect(parseNmapFlags('')).toEqual({ ok: true, args: [] });
  });

  it('turns --script categories into an expression that always excludes dangerous scripts', () => {
    const out = parseNmapFlags('--script safe,VULN,safe');
    expect(out).toEqual({
      ok: true,
      args: ['--script=(safe or vuln) and not external and not intrusive and not brute and not dos and not exploit and not malware'],
    });
  });

  it.each([
    ['-oN /tmp/x', /not allowed/],
    ['-iL /etc/passwd', /not allowed/],
    ['--top-ports 100', /not allowed/],
    ['--script=/tmp/evil.nse', /categories only/],
    ['--script exploit', /categories only/],
    ['--script', /needs a value/],
    ['--version-intensity 10', /between 0 and 9/],
    ['--max-rate abc', /whole number/],
    ['--open=1', /takes no value/],
    ['--open --open', /twice/],
    ['-sS', /not allowed/],
    ['x'.repeat(201), /at most 200/],
  ])('refuses %s', (input, error) => {
    const out = parseNmapFlags(input);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(error);
  });
});
