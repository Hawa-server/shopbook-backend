// Error monitoring (BE17): what would really leave the server for Sentry.
// The real Sentry client runs with a fake transport that keeps the exact
// bytes it would send, so these tests check the envelope itself, after
// Sentry and our allow-list (src/lib/monitoring.js) have both run. A fake
// error carrying a phone number, an email, a token and a cookie must arrive
// with none of them; nothing is sent at all when SENTRY_DSN isn't set.

const request = require('supertest');
const Sentry = require('@sentry/node');
const { routes } = require('../src/routes');
const { createMonitor, safeEvent, redactText, NO_MONITOR } = require('../src/lib/monitoring');
const { createEmailSender } = require('../src/lib/email');
const { createLogger } = require('../src/lib/logger');
const { testApp, testConfig } = require('./helpers/testApp');

const DSN = 'https://publickey@o1.ingest.sentry.io/1';
const PHONE = '+233241234567';
const LOCAL_PHONE = '024 123 4567';
const EMAIL = 'ama.mensah@example.com';
const TOKEN = 'kM3xQ9vT2bY7mL0pQ4sTvW1zR3AaBcDeFgH';
const COOKIE = 'sb_session=eyJhbGciOiJIUzI1NiJ9.c2VjcmV0LXNlc3Npb24.QWxsIHRoZXNlIGFyZSBmYWtl';
const SECRETS = [PHONE, '233241234567', '0241234567', LOCAL_PHONE, EMAIL, TOKEN, 'eyJhbGciOiJIUzI1NiJ9', 'c2VjcmV0LXNlc3Npb24', 'sb_session'];

// A monitor whose transport keeps every envelope it would send (as text).
function capturingMonitor() {
  const sent = [];
  const transport = (options) => Sentry.createTransport(options, async (req) => {
    sent.push(typeof req.body === 'string' ? req.body : Buffer.from(req.body).toString('utf8'));
    return { statusCode: 200 };
  });
  const monitor = createMonitor({ dsn: DSN, release: '0.2.0', environment: 'test', transport });
  // The events inside the envelopes (an envelope is lines of JSON).
  const events = () => sent.flatMap((text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line)))
    .filter((item) => item.event_id && (item.exception || item.message));
  return { monitor, sent, events };
}

const expectNoSecrets = (text) => { for (const secret of SECRETS) expect(text).not.toContain(secret); };

describe('error monitoring (Sentry)', () => {
  test('a forced error through the app arrives without bodies, cookies, query strings, emails, phone numbers or tokens', async () => {
    const { monitor, sent, events } = capturingMonitor();
    const boom = {
      method: 'POST',
      path: '/api/test-boom/:customerId',
      build: () => [(req) => {
        const err = new Error(`Could not save customer ${PHONE} (${LOCAL_PHONE}) ${EMAIL} token=${TOKEN}`);
        err.phone = PHONE; // extra properties are never sent either
        err.email = EMAIL;
        throw err;
      }],
    };
    const { app } = testApp({ routes: [...routes, boom], monitor });
    const res = await request(app)
      .post(`/api/test-boom/7c1d0000-0000-4000-8000-000000000001?email=${encodeURIComponent(EMAIL)}&token=${TOKEN}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', COOKIE)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ phone: PHONE, email: EMAIL, password: 'kente-cloth-2026' }));
    expect(res.status).toBe(500);
    await monitor.flush();

    expect(sent).toHaveLength(1);
    expectNoSecrets(sent[0]);
    expect(sent[0]).not.toContain('kente-cloth-2026');
    expect(sent[0]).not.toContain('7c1d0000-0000-4000-8000-000000000001'); // the real path: only its pattern is sent

    const [event] = events();
    expect(event.exception.values[0].type).toBe('Error');
    expect(event.exception.values[0].value).toBe('Could not save customer [number] ([number]) [email] token=[removed]');
    expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
    expect(event.tags).toEqual({
      kind: 'unexpected_error', requestId: res.headers['x-request-id'], route: '/api/test-boom/:customerId', method: 'POST', status: '500',
    });
    expect(event.release).toBe('0.2.0');
    // Only allow-listed fields: no request, user, extra, contexts, breadcrumbs or host name.
    for (const field of ['request', 'user', 'extra', 'contexts', 'breadcrumbs', 'server_name', 'modules', 'sdkProcessingMetadata']) {
      expect(event).not.toHaveProperty(field);
    }
    expect(sent[0]).not.toContain(require('node:path').resolve(__dirname, '..')); // file names relative to the project
    for (const frame of event.exception.values[0].stacktrace.frames) {
      expect(Object.keys(frame).every((key) => ['filename', 'function', 'module', 'lineno', 'colno', 'in_app'].includes(key))).toBe(true);
    }
  });

  test('a database error is sent without its message (it can hold the values being saved)', async () => {
    const { monitor, sent, events } = capturingMonitor();
    const dbError = Object.assign(new Error(`Duplicate entry '${PHONE}' for key 'phone'`), {
      name: 'SequelizeUniqueConstraintError', sql: `INSERT INTO Customer (phone) VALUES ('${PHONE}')`,
    });
    monitor.captureError(dbError, { kind: 'unexpected_error' });
    await monitor.flush();
    expectNoSecrets(sent[0]);
    expect(sent[0]).not.toContain('INSERT');
    const [event] = events();
    expect(event.exception.values[0].type).toBe('SequelizeUniqueConstraintError');
    expect(event.exception.values[0]).not.toHaveProperty('value');
  });

  test('tags not on the allow-list, or not in their format, are dropped', async () => {
    const { monitor, sent, events } = capturingMonitor();
    monitor.captureError(new Error('boom'), {
      kind: 'unexpected_error', userId: PHONE, businessId: '8a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d', email: EMAIL, route: `/api/x?email=${EMAIL}`,
    });
    await monitor.flush();
    expectNoSecrets(sent[0]);
    expect(events()[0].tags).toEqual({ kind: 'unexpected_error', businessId: '8a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' });
  });

  test('a failed email is reported with its template and user ID only', async () => {
    const { monitor, sent, events } = capturingMonitor();
    const config = testConfig({ NODE_ENV: 'production', APP_URL: 'https://app.shopbook.test', EMAIL_API_KEY: 'k', EMAIL_FROM_ADDRESS: 'no-reply@shopbook.test', EMAIL_FROM_NAME: 'Tabova', DB_SSL_CA: '-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----', TRUST_PROXY: '1', JWT_SECRET: 'x'.repeat(40), R2_ACCOUNT_ID: 'a'.repeat(32), R2_ACCESS_KEY_ID: 'a', R2_SECRET_ACCESS_KEY: 'b', R2_BUCKET: 'photos' });
    const email = createEmailSender({
      config, logger: createLogger({ level: 'silent' }), monitor,
      fetchImpl: async () => new Response(JSON.stringify({ code: 'unauthorized', message: `bad ${EMAIL}` }), { status: 401 }),
    });
    const userId = '3f1c2a9e-6b7d-4c1e-9a2b-0d4e5f6a7b8c';
    expect(await email.sendEmail({ to: EMAIL, template: 'reset_password', data: { name: 'Ama', link: `https://app.shopbook.test/reset-password?token=${TOKEN}` }, userId })).toBe(false);
    await monitor.flush();
    expectNoSecrets(sent[0]);
    const [event] = events();
    expect(event.message).toBe('email_failed');
    expect(event.tags).toEqual({ kind: 'email_failed', template: 'reset_password', userId, status: '401' });
  });

  test('a free-text message is never sent (only fixed names)', async () => {
    const { monitor, sent, events } = capturingMonitor();
    monitor.captureMessage(`could not reach ${EMAIL}`, { kind: 'email_failed' });
    await monitor.flush();
    expectNoSecrets(sent.join(''));
    expect(events().every((event) => !('message' in event))).toBe(true);
  });

  test('without SENTRY_DSN, monitoring is off and does nothing', async () => {
    expect(createMonitor({ dsn: undefined })).toBe(NO_MONITOR);
    expect(createMonitor({ dsn: '' }).enabled).toBe(false);
    expect(() => NO_MONITOR.captureError(new Error('x'))).not.toThrow();
    await expect(NO_MONITOR.flush()).resolves.toBe(true);
  });

  test('the text redaction keeps record IDs and plain words, removes the rest', () => {
    expect(redactText(`call ${LOCAL_PHONE} or ${PHONE}, mail ${EMAIL}`)).toBe('call [number] or [number], mail [email]');
    expect(redactText('sale 2f6a0000-0000-4000-8000-000000000001 failed at step 3 of 12')).toBe('sale 2f6a0000-0000-4000-8000-000000000001 failed at step 3 of 12');
    expect(redactText(`Bearer ${TOKEN}`)).toBe('Bearer [removed]');
    expect(redactText('token FAKEtoken1234567890abcdefXYZ')).toBe('token [removed]'); // digits inside a token don't split it
    expect(redactText('word '.repeat(200))).toHaveLength(300); // long messages are cut
  });

  test('safeEvent copies only the allow-list, whatever Sentry puts in', () => {
    const event = safeEvent({
      event_id: 'abc', timestamp: 1, level: 'error', release: '0.2.0', environment: 'production',
      request: { headers: { cookie: COOKIE }, data: { phone: PHONE } }, user: { email: EMAIL }, extra: { body: PHONE },
      breadcrumbs: [{ message: EMAIL }], contexts: { os: {} }, server_name: 'render-host',
      exception: { values: [{ type: 'Error', value: 'x', stacktrace: { frames: [{ filename: 'a.js', lineno: 1, vars: { phone: PHONE }, context_line: `const phone = '${PHONE}'`, pre_context: [EMAIL] }] } }] },
    });
    expect(JSON.stringify(event)).not.toMatch(/233|example\.com|sb_session|render-host/);
    expect(Object.keys(event).sort()).toEqual(['environment', 'event_id', 'exception', 'level', 'platform', 'release', 'timestamp']);
  });
});

describe('APP_VERSION', () => {
  test('GET /api/health shows APP_VERSION when it is set', async () => {
    const { app } = testApp({ config: testConfig({ APP_VERSION: '0.2.0' }) });
    const res = await request(app).get('/api/health');
    expect(res.body).toEqual({ status: 'ok', database: 'ok', version: '0.2.0' });
  });

  test('a malformed APP_VERSION or SENTRY_DSN stops the server at start-up', () => {
    expect(() => testConfig({ APP_VERSION: 'v 1 <script>' })).toThrow(/APP_VERSION/);
    expect(() => testConfig({ SENTRY_DSN: 'not a url' })).toThrow(/SENTRY_DSN/);
  });
});

describe('support:sentry-check', () => {
  const { sentryCheck, FAKE } = require('../scripts/support/sentry-check');
  const runCheck = async (argv, config, transport) => {
    const lines = [];
    const code = await sentryCheck({ argv, config, transport, print: (l) => lines.push(l) });
    return { code, text: lines.join('\n') };
  };
  const config = { NODE_ENV: 'production', APP_VERSION: '0.2.0' };

  test('refuses without --reason, and without SENTRY_DSN unless it is a dry run', async () => {
    expect((await runCheck(['--dry-run'], config)).code).toBe(1);
    expect(await runCheck(['--reason', 'Check'], config)).toEqual({ code: 1, text: expect.stringMatching(/SENTRY_DSN is not set/) });
  });

  test('--dry-run prints the event that would be sent, without the fake personal data', async () => {
    const { code, text } = await runCheck(['--dry-run', '--reason', 'Before the account exists'], config);
    expect(code).toBe(0);
    expect(text).toMatch(/OK: none of the fake/);
    expect(text).toContain('SentryCheckError');
    expect(text).toContain('[number]');
    for (const value of Object.values(FAKE)) expect(text).not.toContain(value);
  });

  test('with SENTRY_DSN, it sends one clean event', async () => {
    const sent = [];
    const transport = (options) => Sentry.createTransport(options, async (req) => { sent.push(String(req.body)); return { statusCode: 200 }; });
    const { code } = await runCheck(['--reason', 'Checking the new key'], { ...config, SENTRY_DSN: DSN }, transport);
    expect(code).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('sentry_check');
    for (const value of Object.values(FAKE)) expect(sent[0]).not.toContain(value);
  });
});
