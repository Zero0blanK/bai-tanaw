import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import { settingService } from '../services/setting.service.js';
import { auditActions, createUser, hasTestDb, login, resetDb } from '../test/helpers.js';

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef9f3a';

describe.skipIf(!hasTestDb)('AI settings', () => {
  let app = createApp();
  let admin: string;

  beforeEach(async () => {
    await resetDb();
    app = createApp();
    const user = await createUser('ADMIN');
    admin = (await login(app, user.email)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  const as = (req: request.Test, bearer = admin) => req.set('authorization', `Bearer ${bearer}`);

  it('starts on OpenRouter with no key', async () => {
    const res = await as(request(app).get('/api/settings/ai'));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ provider: 'openrouter', needs_key: true, key_stored: false, key_hint: null, configured: false });
  });

  it('stores the key encrypted, never returns it, and audits without it', async () => {
    const res = await as(request(app).put('/api/settings/ai')).send({ provider: 'openrouter', model: 'openai/gpt-4.1-mini', api_key: KEY });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ key_stored: true, key_hint: '…9f3a', configured: true });
    expect(JSON.stringify(res.body)).not.toContain(KEY);

    const row = await prisma.appSetting.findUniqueOrThrow({ where: { key: 'ai' } });
    expect(row.secret).toMatch(/^v1\./);
    expect(row.secret).not.toContain(KEY);
    expect(JSON.stringify(row)).not.toContain(KEY.slice(0, 20));

    const get = await as(request(app).get('/api/settings/ai'));
    expect(JSON.stringify(get.body)).not.toContain(KEY);
    expect((await settingService.resolveAi()).apiKey).toBe(KEY);

    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'settings_updated' } });
    expect(log.metadata).toMatchObject({ setting: 'ai', provider: 'openrouter', key: 'set' });
    expect(JSON.stringify(log)).not.toContain(KEY);
  });

  it('keeps the stored key when only the model changes, and clears it on request', async () => {
    await as(request(app).put('/api/settings/ai')).send({ provider: 'openrouter', model: 'openai/gpt-4.1-mini', api_key: KEY });
    const before = await prisma.appSetting.findUniqueOrThrow({ where: { key: 'ai' } });

    const keep = await as(request(app).put('/api/settings/ai')).send({ provider: 'openrouter', model: 'anthropic/claude-sonnet-4' });
    expect(keep.body.data).toMatchObject({ model: 'anthropic/claude-sonnet-4', key_stored: true });
    expect((await prisma.appSetting.findUniqueOrThrow({ where: { key: 'ai' } })).secret).toBe(before.secret);

    const cleared = await as(request(app).put('/api/settings/ai')).send({ provider: 'openrouter', model: 'anthropic/claude-sonnet-4', clear_key: true });
    expect(cleared.body.data).toMatchObject({ key_stored: false, configured: false });
    expect(await auditActions()).toEqual(expect.arrayContaining(['settings_updated']));
  });

  it('validates the body', async () => {
    const bad = [
      { provider: 'anthropic', model: 'x' },
      { provider: 'openrouter', model: 'has spaces' },
      { provider: 'openrouter', model: 'm', api_key: 'short' },
      { provider: 'openrouter', model: 'm', api_key: 'sk-or-v1 with spaces inside it' },
      { provider: 'openrouter', model: 'm', api_key: KEY, clear_key: true },
    ];
    for (const body of bad) expect((await as(request(app).put('/api/settings/ai')).send(body)).status).toBe(400);
  });

  it('saves Cloudflare with its account id, keeps the id on later saves, and tests the account URL', async () => {
    const account = '0123456789ABCDEF0123456789ABCDEF';
    const model = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    expect((await as(request(app).put('/api/settings/ai')).send({ provider: 'cloudflare', model, api_key: KEY })).status).toBe(400);
    expect((await as(request(app).put('/api/settings/ai')).send({ provider: 'cloudflare', model, api_key: KEY, account_id: 'not-an-id' })).status).toBe(400);

    const saved = await as(request(app).put('/api/settings/ai')).send({ provider: 'cloudflare', model, api_key: KEY, account_id: account });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ provider: 'cloudflare', account_id: account.toLowerCase(), configured: true });

    const kept = await as(request(app).put('/api/settings/ai')).send({ provider: 'cloudflare', model: '@cf/qwen/qwen3-30b-a3b-fp8' });
    expect(kept.body.data).toMatchObject({ account_id: account.toLowerCase(), key_stored: true });

    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      urls.push(String(url));
      return Response.json({ success: true, result: [] });
    });
    expect((await as(request(app).post('/api/settings/ai/test'))).body.data).toMatchObject({ ok: true, detail: 'Cloudflare accepted the key.' });
    expect(urls).toEqual([`https://api.cloudflare.com/client/v4/accounts/${account.toLowerCase()}/ai/models/search?per_page=1`]);
  });

  it('is admin-only', async () => {
    const assessor = await createUser('ASSESSOR');
    const token = (await login(app, assessor.email)).token;
    expect((await as(request(app).get('/api/settings/ai'), token)).status).toBe(403);
    expect((await as(request(app).put('/api/settings/ai'), token).send({ provider: 'ollama', model: 'llama3.1:8b' })).status).toBe(403);
    expect((await request(app).get('/api/settings/ai')).status).toBe(401);
  });

  it('tests the key against the provider without sending it anywhere else', async () => {
    expect((await as(request(app).post('/api/settings/ai/test'))).body.data).toMatchObject({ ok: false });

    await as(request(app).put('/api/settings/ai')).send({ provider: 'openrouter', model: 'openai/gpt-4.1-mini', api_key: KEY });
    const calls: Array<{ url: string; auth: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') });
      return Response.json({ data: { label: 'test' } });
    });
    const ok = await as(request(app).post('/api/settings/ai/test'));
    expect(ok.body.data).toMatchObject({ ok: true });
    expect(calls).toEqual([{ url: 'https://openrouter.ai/api/v1/key', auth: `Bearer ${KEY}` }]);
    expect(JSON.stringify(ok.body)).not.toContain(KEY);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
    expect((await as(request(app).post('/api/settings/ai/test'))).body.data).toMatchObject({ ok: false, detail: expect.stringMatching(/rejected/) });
  });
});

describe.skipIf(!hasTestDb)('ZAP add-ons', () => {
  let app = createApp();
  let admin: string;

  beforeEach(async () => {
    await resetDb();
    app = createApp();
    const user = await createUser('ADMIN');
    admin = (await login(app, user.email)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  const as = (req: request.Test, bearer = admin) => req.set('authorization', `Bearer ${bearer}`);

  /** Fakes the ZAP daemon: records every autoupdate call and answers like ZAP does. */
  function fakeZap(answer: (name: string, id: string | null) => Response) {
    const calls: Array<{ name: string; id: string | null; key: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const name = url.pathname.split('/')[4] ?? '';
      calls.push({ name, id: url.searchParams.get('id'), key: new Headers(init?.headers).get('x-zap-api-key') });
      return answer(name, url.searchParams.get('id'));
    });
    return calls;
  }

  it('merges installed and marketplace add-ons, installed first', async () => {
    fakeZap((name) =>
      name === 'installedAddons'
        ? Response.json({ installedAddons: [{ id: 'pscan', name: 'Passive scanner', mandatory: 'true', status: 'release' }] })
        : Response.json({
            marketplaceAddons: [
              { id: 'ascanrulesBeta', name: 'Active scan rules (beta)', installationStatus: 'AVAILABLE', status: 'beta', infoUrl: 'https://www.zaproxy.org/x' },
              { id: 'bad id!', name: 'Dropped' },
              { id: 'pscan', name: 'Passive scanner', installationStatus: 'INSTALLED' },
            ],
          }),
    );
    const res = await as(request(app).get('/api/settings/zap/addons'));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({ id: 'pscan', installed: true, mandatory: true }),
      expect.objectContaining({ id: 'ascanrulesBeta', installed: false, status: 'beta', info_url: 'https://www.zaproxy.org/x' }),
    ]);
  });

  it('installs and uninstalls by id and audits both', async () => {
    const calls = fakeZap(() => Response.json({ Result: 'OK' }));
    expect((await as(request(app).post('/api/settings/zap/addons/ascanrulesBeta'))).body.data).toEqual({ id: 'ascanrulesBeta', installed: true });
    expect((await as(request(app).delete('/api/settings/zap/addons/ascanrulesBeta'))).body.data).toEqual({ id: 'ascanrulesBeta', installed: false });
    expect(calls.map((c) => [c.name, c.id])).toEqual([
      ['installAddon', 'ascanrulesBeta'],
      ['uninstallAddon', 'ascanrulesBeta'],
    ]);
    const logs = await prisma.auditLog.findMany({ where: { action: 'settings_updated' }, orderBy: { created_at: 'asc' } });
    expect(logs.map((l) => l.metadata)).toEqual([
      { setting: 'zap_addons', change: 'installed', addon_id: 'ascanrulesBeta' },
      { setting: 'zap_addons', change: 'uninstalled', addon_id: 'ascanrulesBeta' },
    ]);
  });

  it('rejects bad ids before calling ZAP, and passes ZAP errors on', async () => {
    const calls = fakeZap(() => Response.json({ code: 'does_not_exist', message: 'Add-on does not exist' }, { status: 400 }));
    expect((await as(request(app).post('/api/settings/zap/addons/a.b'))).status).toBe(400);
    expect(calls).toHaveLength(0);
    const res = await as(request(app).post('/api/settings/zap/addons/nope'));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/does not exist/);
  });

  it('answers 503 when ZAP is down', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    expect((await as(request(app).get('/api/settings/zap/addons'))).status).toBe(503);
  });

  it('is admin-only', async () => {
    const assessor = await createUser('ASSESSOR');
    const token = (await login(app, assessor.email)).token;
    expect((await as(request(app).get('/api/settings/zap/addons'), token)).status).toBe(403);
    expect((await as(request(app).post('/api/settings/zap/addons/x'), token)).status).toBe(403);
  });
});

describe.skipIf(!hasTestDb)('ZAP add-ons, bulk install', () => {
  let app = createApp();
  let admin: string;

  beforeEach(async () => {
    await resetDb();
    app = createApp();
    const user = await createUser('ADMIN');
    admin = (await login(app, user.email)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  const as = (req: request.Test) => req.set('authorization', `Bearer ${admin}`);

  it('installs each id once, keeps going past a failure, and audits the installed ones', async () => {
    const ids: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const id = new URL(String(input)).searchParams.get('id') ?? '';
      ids.push(id);
      return id === 'missing' ? Response.json({ code: 'does_not_exist', message: 'Add-on does not exist' }, { status: 400 }) : Response.json({ Result: 'OK' });
    });
    const res = await as(request(app).post('/api/settings/zap/addons')).send({ ids: ['ascanrulesBeta', 'missing', 'ascanrulesBeta', 'pscanrulesBeta'] });
    expect(res.status).toBe(200);
    expect(ids).toEqual(['ascanrulesBeta', 'missing', 'pscanrulesBeta']);
    expect(res.body.data).toEqual({ installed: ['ascanrulesBeta', 'pscanrulesBeta'], failed: [{ id: 'missing', error: 'ZAP: Add-on does not exist' }] });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'settings_updated' } });
    expect(log.metadata).toEqual({ setting: 'zap_addons', change: 'installed', addon_ids: ['ascanrulesBeta', 'pscanrulesBeta'] });
  });

  it('validates the list', async () => {
    for (const body of [{ ids: [] }, { ids: ['a.b'] }, { ids: Array.from({ length: 21 }, (_, i) => `a${i}`) }, {}]) {
      expect((await as(request(app).post('/api/settings/zap/addons')).send(body)).status).toBe(400);
    }
  });
});

describe.skipIf(!hasTestDb)('ZAP add-ons for scans', () => {
  let app = createApp();

  beforeEach(async () => {
    await resetDb();
    app = createApp();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  it('lists installed add-ons that bring scan rules, for assessors too', async () => {
    const assessor = (await login(app, (await createUser('ASSESSOR')).email)).token;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ installedAddons: [{ id: 'pscanrules', name: 'Passive scan rules' }, { id: 'callhome', name: 'Call Home' }] }),
    );
    const res = await request(app).get('/api/zap/addons').set('authorization', `Bearer ${assessor}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([expect.objectContaining({ id: 'pscanrules', installed: true, rules: expect.any(Number) })]);
    expect(res.body.data[0].rules).toBeGreaterThan(10);

    const viewer = (await login(app, (await createUser('VIEWER')).email)).token;
    expect((await request(app).get('/api/zap/addons').set('authorization', `Bearer ${viewer}`)).status).toBe(403);
  });
});

describe.skipIf(!hasTestDb)('runtime and email settings', () => {
  let app = createApp();
  let admin: string;

  beforeEach(async () => {
    await resetDb();
    app = createApp();
    admin = (await login(app, (await createUser('ADMIN')).email)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  const as = (req: request.Test, bearer = admin) => req.set('authorization', `Bearer ${bearer}`);

  it('overrides .env per field, resets a field with null, and applies at once', async () => {
    const before = await as(request(app).get('/api/settings/runtime'));
    expect(before.body.data.saved).toEqual({});
    expect(before.body.data.effective).toEqual(before.body.data.defaults);

    const saved = await as(request(app).put('/api/settings/runtime')).send({ ai_daily_limit: 0, nmap_default_ports: '80,8080', tool_timeout_minutes: 30 });
    expect(saved.status).toBe(200);
    expect(saved.body.data.saved).toEqual({ ai_daily_limit: 0, nmap_default_ports: '80,8080', tool_timeout_minutes: 30 });
    expect(saved.body.data.effective.ai_daily_limit).toBe(0);
    // The AI cap reads the saved value on the next request.
    expect((await as(request(app).get('/api/ai/usage'))).body.data).toMatchObject({ limit: 0, remaining: 0 });

    const reset = await as(request(app).put('/api/settings/runtime')).send({ ai_daily_limit: null });
    expect(reset.body.data.saved).toEqual({ nmap_default_ports: '80,8080', tool_timeout_minutes: 30 });
    expect(reset.body.data.effective.ai_daily_limit).toBe(reset.body.data.defaults.ai_daily_limit);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: 'settings_updated' } })).metadata).toMatchObject({ setting: 'runtime' });
  });

  it('refuses values outside the hard limits and unknown fields', async () => {
    for (const body of [
      { tool_timeout_minutes: 61 },
      { worker_concurrency: 0 },
      { max_import_size_mb: 51 },
      { nmap_default_ports: '80; rm -rf /' },
      { ollama_url: 'file:///etc/passwd' },
      { allowed_hosts: 'evil.example' },
    ]) {
      expect((await as(request(app).put('/api/settings/runtime')).send(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('saves email settings with a write-only password, and resets to .env', async () => {
    const body = { enabled: true, host: 'smtp.example.test', port: 587, secure: false, user: 'mailer', pass: 'smtp-secret-9f3a', from: 'Bai-Tanaw <a@b.test>', notify_to: ['lead@b.test'] };
    const saved = await as(request(app).put('/api/settings/email')).send(body);
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ source: 'settings', enabled: true, host: 'smtp.example.test', pass_stored: true, pass_hint: '…9f3a', notify_to: ['lead@b.test'] });
    expect(JSON.stringify(saved.body)).not.toContain('smtp-secret');
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { key: 'email' } });
    expect(row.secret).toMatch(/^v1\./);
    expect(JSON.stringify(row.value)).not.toContain('smtp-secret');
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain('smtp-secret');

    // Saving again without a password keeps it.
    const { pass: _p, ...noPass } = body;
    expect((await as(request(app).put('/api/settings/email')).send({ ...noPass, port: 2525 })).body.data).toMatchObject({ port: 2525, pass_stored: true });

    expect((await as(request(app).put('/api/settings/email')).send({ ...noPass, host: null })).status).toBe(400);
    expect((await as(request(app).delete('/api/settings/email'))).body.data.source).toBe('env');
  });

  it('reports a test email the mail server refused, without throwing', async () => {
    await as(request(app).put('/api/settings/email')).send({ enabled: true, host: '127.0.0.1', port: 1, secure: false, user: null, from: 'Bai-Tanaw <a@b.test>', notify_to: [] });
    const res = await as(request(app).post('/api/settings/email/test')).send({ to: 'me@b.test' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ ok: false, detail: expect.stringMatching(/refused|reached/) });
  });

  it('is admin-only', async () => {
    const assessor = (await login(app, (await createUser('ASSESSOR')).email)).token;
    expect((await as(request(app).get('/api/settings/runtime'), assessor)).status).toBe(403);
    expect((await as(request(app).get('/api/settings/email'), assessor)).status).toBe(403);
  });
});
