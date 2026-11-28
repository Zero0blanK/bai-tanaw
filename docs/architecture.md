# Architecture

Bai-Tanaw is a separate platform that assesses one authorized web application (Bayaw Jobs). It runs security tools, imports
their reports, asks an AI to interpret results and draft fixes, and keeps a human assessor in charge of what counts as a
confirmed vulnerability. Setup is in [setup.md](setup.md); the tables are in [schema.md](schema.md).

## 1. Components

```mermaid
flowchart LR
    U["Assessor (browser)"] --> WEB["web<br/>Next.js 15"]
    WEB -->|"REST + JWT<br/>refresh cookie"| API["api<br/>Express 5"]
    API --> PG[("PostgreSQL 16")]
    API -->|"enqueue {jobId}"| R[("Redis 7<br/>BullMQ")]
    R --> WK["worker"]
    WK --> PG
    WK -->|"Nmap (execFile)"| T["Target<br/>(allowlisted hosts only)"]
    WK -->|"ZAP API"| ZAP["ZAP daemon"] --> T
    WK -->|"HTTP / DNS / OpenAPI"| T
    WK -->|"redacted prompt"| AI["OpenRouter, OpenAI,<br/>Cloudflare Workers AI or Ollama"]
    WK -->|"result email (SMTP)"| MAIL["Mail server<br/>(Mailpit in development)"]
    API -->|"ZAP add-ons"| ZAP
    WK -->|"live log lines"| R
    R -->|"live log stream (SSE)"| API
    API --> FS[("storage/")]
    WK --> FS
```

| Component | Folder | Job |
|---|---|---|
| web | `apps/web` | Assessor UI: targets, scope, scans, findings, verification, AI drafts, dashboard, report (PDF via print) |
| api | `apps/api` | REST API under `/api`: auth, roles, scope checks, imports, findings, verification, dashboard, report, settings, abort; queues work and streams the live log |
| worker | `apps/worker` | Runs queued jobs: HTTP check, DNS, OpenAPI, Nmap, ZAP, and the two AI features; writes the live log, sends the result email, closes jobs whose worker died |
| shared | `packages/shared` | One source of truth: enums, Zod schemas, `checkScope`, CVSS; `@tanaw/shared/node` has parsers, `redact()`, storage |
| PostgreSQL | Docker | All data ([schema.md](schema.md)) |
| Redis | Docker | Job queue (`tanaw-assessment`), live log lines (last 300 per scan, 7 days), abort flags, one-email-per-run claims |
| ZAP | Docker | OWASP ZAP daemon; add-ons live in the `zaphome` volume |
| Mailpit | Docker | Catches the result emails in development (web UI on port 8025) |
| Nmap image | `infra/nmap` | Optional: the development worker runs Nmap in it (`NMAP_DOCKER_IMAGE`) when Nmap isn't installed |
| storage | `storage/` (volume) | Raw tool output, imported reports, evidence files |

## 2. Request chain (API)

```
authenticate → requireRole → validate (Zod) → [aiDailyLimit] → controller → service → repository → Prisma
```

- **Controllers** are thin: parse input, call one service, send `{ success, message?, data, errors?, meta? }`.
- **Services** hold the rules (scope, status machine, AI checks). **Repositories** hold every Prisma query.
- **Errors** are `AppError` subclasses turned into JSON by one error middleware: `400` validation, `401`, `403` (role
  or out of scope), `404`, `409`, `413`, `429` (rate limit, lockout, AI cap), `503` (queue down, AI not configured).
- Roles: **ADMIN** (everything, users, audit log), **ASSESSOR** (targets, scans, findings, verification),
  **VIEWER** (read-only, including the report).

Folder map (`apps/api/src`): `config/` env, logger, Prisma, storage · `routes/` one router per resource ·
`middlewares/` auth, validate, rate limits, upload, AI cap, errors · `controllers/` · `services/` · `repositories/` ·
`queues/` BullMQ producer · `utils/` responses, errors, crypto, JWT · `scripts/` seed, schema docs.

## 3. Assessment workflow

The demo follows NIST SP 800-115: **Define scope → Reconnaissance → Scanning → Security assessment → AI analysis →
Findings verification → Risk assessment → Report**.

| Step | Where in Bai-Tanaw |
|---|---|
| Define scope | Register the target (allowlisted host only), add HOST / URL / PORT_RANGE rules, optional test window |
| Reconnaissance | DNS lookup, OpenAPI endpoint list, Nmap service detection (all started by one "Run full assessment") |
| Scanning | HTTP security check, OWASP ZAP spider + passive scan, or import Nmap/ZAP reports |
| Security assessment | Fixed rules turn every scan into PENDING tool findings; manual WSTG tests for the 3 categories are recorded as manual findings with evidence |
| AI analysis | Automatic interpretation of every finished scan (feature 1), told which findings already exist; "Suggest fix" on a finding (feature 2) |
| Verification | An assessor confirms, rejects or marks false positive, with notes and evidence |
| Risk assessment | Final severity + CVSS v3.1 (Bai-Tanaw computes the score from the vector), OWASP Top 10, WSTG ID |
| Report | Confirmed and fixed findings only, with evidence, history, remediation; export to PDF |

## 4. Job flow

```mermaid
sequenceDiagram
    participant W as web
    participant A as api
    participant DB as PostgreSQL
    participant Q as Redis (BullMQ)
    participant K as worker
    participant T as target
    W->>A: POST /targets/:id/scans {tool, url?, host?, ports?}
    A->>A: checkScope for every host/URL/port + test window
    A->>DB: insert scan (QUEUED) + job (WAITING) in one transaction
    A->>Q: add {jobId}
    A-->>W: 202 {scan, job}
    loop every 2s
        W->>A: GET /jobs/:id
    end
    Q->>K: job
    K->>DB: job ACTIVE, scan RUNNING
    K->>K: same scope + window checks again
    K->>T: run the tool (each extra request scope-checked too)
    K->>DB: results + tool findings + scan DONE (one transaction), job COMPLETED
    K->>DB: INTERPRET job (if AI is set up and under the cap)
    K->>Q: add {jobId}
    Q->>K: INTERPRET: redacted results + known findings → AI → new PENDING findings
    W->>A: GET /targets/:id/assessment (every 3s while anything runs)
```

"Run full assessment" (`POST /targets/:id/scans/all`) creates one scan + job per tool in a single transaction, all
sharing a `batch_id`; a tool whose requests fall outside scope (or whose options the server refuses) is skipped and
audited while the others run. Without options in the request it uses the target's saved scan options
(`GET/PUT /targets/:id/scan-options`, stored in `app_settings`, refused with `409` while the target is scanning).

- **Live log.** The worker appends short, redacted, numbered lines per scan to Redis. `GET
  /targets/:id/assessment/logs/stream` is a server-sent events stream: the lines so far, then each new one about a
  second after it is written. The web reads it with the session's token and reconnects on its own.
- **Abort.** `POST /targets/:id/assessment/abort` removes jobs that haven't started from the queue, sets an abort flag
  for running scans (the worker checks it every 2 s: Nmap is killed, ZAP stops and the daemon's scans are stopped), and
  records every unfinished scan and job as aborted. The worker never overwrites an aborted scan and rolls back results
  that arrive after it.
- **Result email.** After each job the worker checks whether every scan and AI reading of the run is done; if so it
  emails a summary once (a Redis claim stops two jobs sending it twice).
- **A worker that dies mid-job.** BullMQ fails the stalled job; the worker then marks the job and its scan FAILED with
  the reason, and at start-up it closes open jobs BullMQ already failed or lost. Every ZAP run starts by switching all
  scan rules back on, so a run that died with rules switched off can't affect later ones.

Tool jobs run once (a second scan is noise on the target). AI jobs retry once on provider errors or malformed replies.
If Redis is down the API answers `503` and marks the scan and job FAILED instead of leaving them queued forever.

## 5. Tools

| Tool | How | Results |
|---|---|---|
| HTTP check | `fetch` without following redirects, 15 s timeout: 8 security headers, disclosure headers, cookie flags (never values), CORS probe with a foreign Origin, HTTP→HTTPS redirect (only if plain HTTP is in scope) | HEADER, COOKIE, CORS, REDIRECT |
| DNS | `node:dns/promises`: A, AAAA, CNAME, MX, TXT, NS, CAA | DNS_RECORD |
| OpenAPI | Fetches the spec, lists method, path, auth requirement, admin routes | ENDPOINT |
| Nmap | `execFile` with `[-sV] -T<2-4> -Pn --max-retries 2 [allowlisted flags] -p <ports> -oX - -- <host>` (optionally inside the `tanaw-nmap` Docker image); host, ports, timing and flags validated in the API and again in the worker; max 1024 ports; `--stats-every 5s` progress read from the XML stream for the live log | PORT, SERVICE |
| ZAP | Daemon API, one run at a time: all rules on, then the excluded add-ons' rules off for this run (restored after), new session, context limited to the scan URL, spider (context + subtree only, chosen time and depth), optional active scan, wait for passive scanning, Traditional JSON report, keep only in-scope instances, redact | ALERT |
| Imports | Nmap XML or ZAP JSON upload (≤ the import limit, 5 MB by default). Every host, port and ZAP instance URI must be in scope or nothing is stored | as above |

Users choose Nmap options from a fixed allowlist only: `--script` takes categories, and external, intrusive, brute,
dos, exploit and malware scripts are always excluded; flags that write or read files or widen the ports are refused.
ZAP's active scan is refused unless `ZAP_ACTIVE_SCAN_ENABLED=true` (instructor approval only). Which add-on each ZAP
rule belongs to comes from `packages/shared/src/zapRuleAddons.ts`, generated once from zaproxy.org by
`npm run zap:rules`; scans never contact zaproxy.org.

## 6. AI pipeline

Two features, both through `askJson()` in `apps/worker/src/ai/provider.ts`:

1. **Interpreting scan results:** numbered results (`r1…rN`, max 150) → findings `{title, category, affected_asset,
   explanation, evidence_refs, suggested_severity, owasp_top10, wstg_id}`. Saved as **PENDING** findings with the cited
   results as evidence (made-up refs are dropped).
2. **Suggesting remediation:** one finding + up to 8 evidence items + trusted stack facts → a **draft**
   `{summary, steps, code_example, references, confidence}`. Nothing changes until an assessor accepts or edits it.

Every call: `redact()` → cap at `AI_MAX_INPUT_CHARS` → SHA-256 of what is sent → wrap in `<tool_output>` (with any such
tags removed from the data) → OpenRouter or OpenAI Structured Outputs (strict JSON schema), or Ollama → Zod validation →
stored in `ai_analyses`. The providers: OpenRouter, OpenAI and Cloudflare Workers AI (its OpenAI-compatible endpoint,
scoped to an account ID) through Chat Completions, or Ollama. Prompts are in `apps/worker/src/ai/prompts/` (owned by the AI integration role).

Every finding also gets automatic suggestions the assessor can accept: a CVSS v3.1 vector and score (tool rules use
fixed vectors; the AI's vector is re-scored by Bai-Tanaw and dropped if invalid), a remediation (rule text, ZAP's solution
or the AI's fix from the same call) and CVE IDs found in the tool output (never generated by the AI).

The provider, model and API key are chosen by an admin on the Settings page, not in `.env`. The key is write-only: the
API encrypts it with AES-256-GCM under a key derived by scrypt from `SETTINGS_ENCRYPTION_KEY` (fresh salt and IV per
save, authenticated data bound to the setting) and stores only the ciphertext and the last 4 characters. The worker
decrypts it per job. No endpoint returns it, and the audit log records only that it changed.

### Settings

Admins change these in **Settings** without a restart; a saved value wins over `.env`, which stays the default. Both
apps read them per request or job through `resolveRuntimeSettings` / `resolveEmailSettings` in `@tanaw/shared/node`.

| Tab | What | Stored |
|---|---|---|
| AI | Provider, model, API key (Cloudflare: account ID); daily cap, input size, Ollama URL | `app_settings` `ai` (key encrypted) and `runtime` |
| Scanning | Nmap default ports, tool time limit, ZAP spider maximum, jobs at once, import size; each with a hard range | `app_settings` `runtime` |
| Email | SMTP host, port, TLS, user, password, sender, extra recipients; replaces the `.env` ones until reset | `app_settings` `email` (password encrypted) |
| ZAP add-ons | Install (also several at once) or remove add-ons through the daemon's API | ZAP's `zaphome` volume |

Secrets, service addresses, `ASSESSMENT_ALLOWED_HOSTS` and `ZAP_ACTIVE_SCAN_ENABLED` stay in `.env` on purpose, so an
admin account alone can never widen what Bai-Tanaw may scan or attack.

| OWASP Top 10 for LLM Applications 2025 | Control in Bai-Tanaw |
|---|---|
| LLM01 Prompt injection | Untrusted data wrapped in `<tool_output>`, tags stripped from it, prompts say to ignore instructions inside; the AI has no tools and can only return JSON |
| LLM02 Sensitive information disclosure | `redact()` removes JWTs, auth/cookie headers, passwords, API keys, emails, PH phone numbers before sending; the provider key itself is stored encrypted and never returned |
| LLM05 Improper output handling | Strict JSON schema + Zod; output stored as data, rendered as text, never executed |
| LLM06 Excessive agency | The AI can't change anything: findings stay PENDING, fixes stay drafts |
| LLM09 Misinformation | Human verification is required; the report only shows confirmed findings |
| LLM10 Unbounded consumption | Per-user daily cap (`429`), input cap, 60 s timeout, one retry |

## 7. Security controls

| Area | Control |
|---|---|
| Scope | `checkScope` (allowlist → out-of-scope rules → target host → port ranges → URL prefixes) runs in the API when queueing and in the worker when running, on every report host, every extra request and every ZAP URL. Blocks are `403` + `scope_blocked` audit rows. Test windows are enforced. |
| SSRF | Only exact allowlisted hostnames can be contacted; no redirects followed; URLs with credentials refused |
| Auth | bcrypt passwords, 15-min JWT access token held in memory, httpOnly `SameSite=Strict` refresh cookie scoped to `/api/auth`, rotation with reuse detection, lockout after 5 failures (a wrong current password on password change counts too), per-IP login rate limit, users re-checked on every request; changing the password revokes every session |
| Access control | Role checks on every route; admins can't remove themselves or the last admin |
| Input | Zod on every body, query and param; uploads size-limited and typed by their bytes |
| Shell | Nmap via `execFile` with an argument array; host/port regexes; extra flags from an allowlist only, parsed in the API and again in the worker; `--` before the host; the Docker image name is validated too |
| Secrets & data | Only `.env.example` in git; secrets validated at startup (production rejects examples); logs scrub secret-looking keys; evidence and ZAP output redacted before storage |
| Headers | Helmet on the API, strict security headers on the web, evidence files served with `nosniff` and a sandbox CSP |
| Audit | Logins (success, failure, lockout), token reuse, user changes, targets, scope rules, scope blocks, scans, aborts, imports, AI requests, findings, verifications, remediation, evidence, settings changes (never secret values), report exports |
| Live log | Lines are short status text, never tool output or secrets, and are redacted again before they are stored |
| Human in the loop | Only `PATCH /findings/:id/verify` changes status; confirming needs severity, CVSS and evidence |

## 8. Decisions

See [adr/](adr/). The main one: [0001: Bai-Tanaw is a separate platform](adr/0001-separate-platform.md).
