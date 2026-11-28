# @tanaw/worker

BullMQ consumer. Runs the jobs the API queues:

- `tools/`: Nmap (`execFile` with argument arrays only, optionally in Docker), ZAP (daemon API, per-run add-on
  exclusions), HTTP header/cookie/CORS/redirect checks, DNS, OpenAPI import; each reports progress for the live log
- `jobs/`: runs a scan or an AI job, never overwriting an aborted one
- `lib/`: live log, abort watcher, result email, recovery of jobs whose worker died, automatic AI interpretation
- `ai/`: the providers (OpenRouter, OpenAI, Cloudflare Workers AI, Ollama), redaction, the two AI features;
  `ai/prompts/` holds the prompts (owned by the AI integration role)

Every job re-checks scope before touching a host. See [docs/architecture.md](../../docs/architecture.md).
