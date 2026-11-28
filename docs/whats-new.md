# What's new

Everything added to Bai-Tanaw in the November 2026 update, grouped by area. Each item says what it does and where to
find it. For how to use it, see [setup.md](setup.md); for how it works, see [architecture.md](architecture.md).

**On this page**

1. [Running assessments](#1-running-assessments)
2. [Scan options](#2-scan-options)
3. [ZAP add-ons](#3-zap-add-ons)
4. [Findings and targets](#4-findings-and-targets)
5. [Notifications](#5-notifications)
6. [Settings](#6-settings)
7. [AI](#7-ai)
8. [Reliability](#8-reliability)
9. [Development and Docker](#9-development-and-docker)
10. [Tests and docs](#10-tests-and-docs)
11. [New API endpoints](#11-new-api-endpoints)
12. [New settings in .env](#12-new-settings-in-env)

## 1. Running assessments

| Added | What it does | Where |
|---|---|---|
| Background runs | An assessment runs in the worker, not the browser. Close the page or the browser and it keeps going. | Target → **Run full assessment** |
| Live log | Every step appears about a second after it happens: each HTTP request with status and time, DNS records, each OpenAPI URL tried, Nmap's progress and open ports, URLs the ZAP spider finds, the alert count, active scan rules, every result, every new finding, and the AI's provider, model and outcome. Lines are redacted before they are stored. | Target → **Assessment** tab → **Live log** |
| Abort | Stops a run. Running scans stop (Nmap is killed, ZAP stops its scans), queued ones are cancelled, finished ones keep their results. Recorded in the live log and the audit log. | **Abort**, next to "Assessment running" |
| Scanning indicator | A **Scanning** badge on targets with a queued or running scan, and a spinner with a count on the sidebar's **Targets** link. | **Targets** page, sidebar |
| Clear skip reasons | When a tool is skipped at the start of a run, the notice says why (scope, or an option the server refuses), instead of always saying "outside the scope rules". | Assessment panel |

## 2. Scan options

| Added | What it does | Where |
|---|---|---|
| Nmap options | Timing (polite, normal, aggressive) and service version detection on or off. | Target → **Scan options (Nmap and ZAP)** |
| Allowlisted Nmap flags | Extra flags from a fixed list only: `-sT`, `-n`, `--open`, `--reason`, `--version-light`, `--version-all`, `--version-intensity`, `--max-rate`, `--scan-delay`, `--script`. `--script` takes categories (default, safe, discovery, version, vuln), and external, intrusive, brute, dos, exploit and malware scripts are always left out. Flags that read or write files or widen the ports are refused, in the API and again in the worker. | **Extra Nmap flags** field |
| ZAP options | Spider time (up to the server limit), crawl depth, and active scan (refused unless `ZAP_ACTIVE_SCAN_ENABLED=true`). | **Scan options** |
| Saved per target | Options are saved for the target, and every full assessment uses them. Unsaved changes must be saved or discarded before running. | **Save options** / **Discard changes** |
| Locked while scanning | The options can't change while the target is being scanned, in the page and in the API. | **Scan options** |
| Same options for one tool | **Run one tool** has the Nmap or ZAP options for that single run. | Target → **Run one tool & import** tab |

## 3. ZAP add-ons

| Added | What it does | Where |
|---|---|---|
| Marketplace in the app | Search the ZAP marketplace and install or remove add-ons. Built-in add-ons can't be removed. | **Settings → ZAP add-ons** (admins) |
| Bulk install | Tick several add-ons and install them in one go (up to 20); failures are listed. | **Install selected** |
| Kept across restarts | Installed add-ons live in the `zaphome` Docker volume. | Docker |
| Include or exclude per target | Untick an installed add-on and its scan rules are switched off for that target's runs only, then switched back on. A warning shows when every add-on is unticked. | **Scan options → ZAP add-ons in this scan** |
| Rule-to-add-on map | ZAP doesn't say which add-on a rule belongs to, so `npm run zap:rules` builds the map once from zaproxy.org into `packages/shared/src/zapRuleAddons.ts`. Scans never contact zaproxy.org; unmapped rules always stay on. | `npm run zap:rules` |

## 4. Findings and targets

| Added | What it does | Where |
|---|---|---|
| Sorting | Sort findings by severity or CVSS (highest or lowest first), title, newest or oldest. Severity and CVSS use the confirmed value, else the suggested one; unrated findings go last. | **Findings → Sort** |
| Target page tabs | **Assessment**, **Scope & authorization**, **Scan history** and **Run one tool & import** (assessors) instead of one long page. The tab is kept in the URL. | Target page |
| Collapsed sidebar fix | The active bar, the "to verify" dot and the scanning spinner no longer cover the icons when the sidebar is collapsed. | Sidebar |

## 5. Notifications

| Added | What it does | Where |
|---|---|---|
| Result email | When every scan and AI reading of a run has finished, the person who started it (and any extra recipients) gets a summary: each tool's status and the new findings by severity, with a link to the target. Sent once per run. | Email |
| Mailpit | Catches every email in development, so nothing is delivered to a real mailbox. | <http://localhost:8025> |

## 6. Settings

Settings is now split into tabs. A value saved there overrides `.env` and applies without a restart; `.env` stays the
default. Security settings stay in `.env` on purpose (see [setup.md](setup.md#8-reference-every-setting-in-env)).

| Tab | What admins can change |
|---|---|
| **AI** | Provider, model and key (as before); new **AI limits**: AI calls per user per day, AI input size, Ollama URL |
| **Scanning** | Nmap default ports, tool time limit, ZAP spider maximum, jobs at once (applies within 30 s), report import limit |
| **Email** | SMTP host, port, TLS, user, password (encrypted, write-only), sender, extra recipients; **Reset to .env** and **Send test** |
| **ZAP add-ons** | See [ZAP add-ons](#3-zap-add-ons) |

## 7. AI

| Added | What it does |
|---|---|
| Cloudflare Workers AI | A new provider, through Cloudflare's OpenAI-compatible endpoint, with an account ID and an API token (encrypted). **Test connection** checks both. |

## 8. Reliability

| Added | What it does |
|---|---|
| Recovery of interrupted scans | When the worker is restarted or crashes during a scan, the scan and its job are marked FAILED with "The worker stopped during this job" instead of staying RUNNING forever. At start-up the worker also closes jobs that failed while no worker was running, and stops an abandoned ZAP scan. |
| ZAP rule reset | Every ZAP run starts by switching all scan rules back on, so a run that died with rules switched off can't weaken later scans. |
| Abort-safe writes | An aborted scan or job is never overwritten, and results that arrive after an abort are rolled back. |

## 9. Development and Docker

| Added | What it does |
|---|---|
| `npm run dev` | Starts the API, worker and website in one terminal with labelled output; if one stops, all stop. |
| `npm run infra:up` | Starts Postgres, Redis, ZAP and Mailpit and builds the Nmap image. |
| Nmap in Docker | No Nmap on your computer? `NMAP_DOCKER_IMAGE=tanaw-nmap:local` runs it in a small Alpine image (`npm run nmap:build`). Fixes `spawn nmap ENOENT`. |
| `npm run demo:build` | Builds the Docker app images without starting them. |
| `npm run demo:update` | Pulls newer base images, rebuilds and restarts the Docker stack. |
| Mailpit container | Pinned to v1.34.0; both the API and the worker send to it inside Docker unless `SMTP_DOCKER_HOST` is set. |

## 10. Tests and docs

| Added | What it does |
|---|---|
| Playwright browser tests | Sign-in, registering a target and the allowlist check, against [VulnBank](http://vulnbank.org); a real full assessment test runs only with `E2E_RUN_SCAN=1`. `npm run e2e` |
| More unit and API tests | Nmap flags, ZAP exclusions and rule reset, the live log stream, abort, saved options, settings, email, recovery, sorting. |
| Docs | README, setup guide, architecture, demo guide and app READMEs describe all of the above. `docs/schema.md` was regenerated, so its check passes again. |

## 11. New API endpoints

| Method and path | Who | What |
|---|---|---|
| `GET /api/zap/addons` | Assessors | Installed add-ons that bring scan rules |
| `GET /api/settings/zap/addons` | Admins | Installed and marketplace add-ons |
| `POST /api/settings/zap/addons` | Admins | Install several add-ons |
| `POST /api/settings/zap/addons/:addonId` | Admins | Install one add-on |
| `DELETE /api/settings/zap/addons/:addonId` | Admins | Remove one add-on |
| `GET / PUT /api/settings/runtime` | Admins | Scan and AI limits |
| `GET / PUT / DELETE /api/settings/email` | Admins | Email settings (DELETE resets to `.env`) |
| `POST /api/settings/email/test` | Admins | Send a test email |
| `GET / PUT /api/targets/:id/scan-options` | Anyone / assessors | A target's saved scan options |
| `POST /api/targets/:id/assessment/abort` | Assessors | Abort the latest run |
| `GET /api/targets/:id/assessment/logs` | Anyone | The latest run's log |
| `GET /api/targets/:id/assessment/logs/stream` | Anyone | The same log, live (server-sent events) |

Existing endpoints also gained fields: `GET /api/findings` takes `sort`, scan requests take `nmap` and `zap`
options, `GET /api/targets` returns `active_scans`, and the dashboard totals include `scanning_targets`.

## 12. New settings in .env

| Setting | What it is |
|---|---|
| `NMAP_DOCKER_IMAGE` | Run Nmap in this Docker image instead of a local install (development) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Mail server for result emails (also in **Settings → Email**) |
| `NOTIFY_EMAIL_TO` | Extra recipients for every result email |
| `SMTP_DOCKER_HOST` | Real mail server for the Docker containers (defaults to the `mailpit` container) |

The API now also reads `ZAP_API_URL`, `ZAP_API_KEY`, `ZAP_ACTIVE_SCAN_ENABLED`, `ZAP_SPIDER_MAX_MINUTES`,
`TOOL_TIMEOUT_MS`, `WORKER_CONCURRENCY`, `AI_MAX_INPUT_CHARS`, `OLLAMA_URL` and the `SMTP_*` values, for add-ons,
option checks, the Settings defaults and the test email.
