// Nmap service detection (WSTG-INFO-02, NIST 800-115 discovery). Non-destructive by design:
// -sV (version detection) at -T3 (normal timing) unless the user picked otherwise, no scripts, no OS detection, no UDP.
// Users choose from a fixed set (timing T2-T4, version detection on/off), never raw flags.
// Runs with execFile and an argument array; host and ports are validated first.

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isSafeNmapHost, isSafeNmapPorts, NMAP_TIMINGS, parseNmapFlags, type ScanResultInput } from '@tanaw/shared';
import { parseNmapXml } from '@tanaw/shared/node';
import type { Progress, ToolOutput } from './http.js';

const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

export interface NmapRunOptions {
  timing?: string | undefined;
  versionDetection?: boolean | undefined;
  /** User-typed extra flags; only allowlisted ones pass (parseNmapFlags). */
  flags?: string | undefined;
}

const TIMINGS = new Set<string>(NMAP_TIMINGS);

export function buildNmapArgs(host: string, ports: string, options: NmapRunOptions = {}): string[] {
  if (!isSafeNmapHost(host)) throw new Error('Refusing to run Nmap: invalid host');
  if (!isSafeNmapPorts(ports)) throw new Error('Refusing to run Nmap: invalid ports');
  const timing = options.timing ?? 'T3';
  // Stored params are re-checked here: only the known templates ever reach the command line.
  if (!TIMINGS.has(timing)) throw new Error('Refusing to run Nmap: invalid timing');
  const extra = parseNmapFlags(options.flags ?? '');
  if (!extra.ok) throw new Error(`Refusing to run Nmap: ${extra.error}`);
  // "--" ends option parsing, so the host can never be read as a flag.
  return [...(options.versionDetection === false ? [] : ['-sV']), `-${timing}`, '-Pn', '--max-retries', '2', ...extra.args, '-p', ports, '-oX', '-', '--', host];
}

export type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; windowsHide: boolean; onStdout?: ((chunk: string) => void) | undefined; signal?: AbortSignal | undefined },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExec: ExecFileFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    const { onStdout, ...execOptions } = options;
    const child = execFile(file, args, { ...execOptions, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        if (options.signal?.aborted) {
          reject(new Error('Nmap was aborted'));
          return;
        }
        const reason = error.killed ? `Nmap timed out after ${options.timeout} ms` : `Nmap failed: ${stderr.trim() || error.message}`;
        reject(new Error(reason.slice(0, 500)));
        return;
      }
      resolve({ stdout, stderr });
    });
    if (onStdout) child.stdout?.on('data', (chunk: string | Buffer) => onStdout(String(chunk)));
  });

/**
 * Reads Nmap's live progress out of its XML stream (--stats-every adds taskbegin/taskprogress/taskend elements) and
 * reports each one once. Tags can arrive split across chunks, so it keeps the unread tail.
 */
export function nmapProgressReader(onProgress: (msg: string) => void): (chunk: string) => void {
  let buffer = '';
  const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
  return (chunk) => {
    buffer += chunk;
    const re = /<(taskbegin|taskprogress|taskend)\b[^>]*\/>|<port protocol="(\w+)" portid="(\d+)"><state state="(\w+)"/g;
    let last = 0;
    for (const m of buffer.matchAll(re)) {
      last = (m.index ?? 0) + m[0].length;
      if (m[2]) {
        if (m[4] === 'open') onProgress(`Found open port ${m[3]}/${m[2]}`);
        continue;
      }
      const task = attr(m[0], 'task') ?? 'scan';
      if (m[1] === 'taskbegin') onProgress(`Nmap: ${task} started`);
      else if (m[1] === 'taskend') onProgress(`Nmap: ${task} done${attr(m[0], 'extrainfo') ? ` (${attr(m[0], 'extrainfo')})` : ''}`);
      else {
        const remaining = attr(m[0], 'remaining');
        onProgress(`Nmap: ${task} ${attr(m[0], 'percent') ?? '?'}%${remaining ? `, about ${remaining} s left` : ''}`);
      }
    }
    // Keep only what hasn't been read yet, bounded so a huge output can't grow the buffer forever.
    buffer = buffer.slice(last).slice(-4000);
  };
}

/**
 * Wraps the Nmap arguments in `docker run`. Killing the docker client on timeout does not stop the container, so
 * Nmap also gets its own --host-timeout and ends by itself. The image must already be built (--pull never).
 */
export function dockerNmapCommand(image: string, args: string[], timeoutMs: number, name?: string): { file: string; args: string[] } {
  if (!/^[a-z0-9][a-z0-9._/:-]{0,199}$/.test(image)) throw new Error('Refusing to run Nmap: invalid Docker image name');
  const seconds = Math.max(1, Math.floor(timeoutMs / 1000) - 5);
  return {
    file: 'docker',
    // host.docker.internal lets the container reach a target running on this computer.
    args: ['run', '--rm', '--pull', 'never', ...(name ? ['--name', name] : []), '--add-host', 'host.docker.internal:host-gateway', image, '--host-timeout', `${seconds}s`, ...args],
  };
}

export async function runNmap(
  host: string,
  ports: string,
  options: {
    bin: string;
    timeoutMs: number;
    dockerImage?: string | undefined;
    exec?: ExecFileFn;
    onProgress?: Progress;
    /** Aborting kills Nmap, and removes its container in Docker mode. */
    signal?: AbortSignal | undefined;
  } & NmapRunOptions,
): Promise<ToolOutput<ScanResultInput> & { hosts: Array<{ host: string; port?: number | undefined }> }> {
  // --stats-every makes Nmap write progress into its XML every 5 s, which the live log reads as it streams.
  const nmapArgs = [...(options.onProgress ? ['--stats-every', '5s'] : []), ...buildNmapArgs(host, ports, options)];
  // A named container can be removed on abort; killing the docker client alone would leave it running.
  const container = options.dockerImage ? `tanaw-nmap-${randomUUID()}` : undefined;
  const { file, args } = options.dockerImage ? dockerNmapCommand(options.dockerImage, nmapArgs, options.timeoutMs, container) : { file: options.bin, args: nmapArgs };
  const removeContainer = () => {
    if (container) execFile('docker', ['rm', '-f', container], { timeout: 30_000, windowsHide: true }, () => undefined);
  };
  options.signal?.addEventListener('abort', removeContainer, { once: true });
  options.onProgress?.(`Running nmap ${nmapArgs.join(' ')}${options.dockerImage ? ` (in Docker: ${options.dockerImage})` : ''}`);
  const { stdout } = await (options.exec ?? defaultExec)(file, args, {
    timeout: options.timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
    windowsHide: true,
    onStdout: options.onProgress ? nmapProgressReader(options.onProgress) : undefined,
    signal: options.signal,
  }).finally(() => options.signal?.removeEventListener('abort', removeContainer));
  const report = parseNmapXml(stdout);
  return { results: report.results, hosts: report.hosts, raw: { ext: 'xml', content: stdout } };
}
