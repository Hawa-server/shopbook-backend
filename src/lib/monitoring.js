// Error monitoring with Sentry (BE17, Decision F-25): unexpected server
// errors, email send failures and failed background work are reported to
// Sentry, WITHOUT personal data. Off when SENTRY_DSN isn't set (locally, in
// tests, or before the Sentry account exists): then every call does nothing
// and errors are only in the server's own logs, as before.
//
// Privacy by ALLOW-LIST, not block-list: Sentry's own event is thrown away and
// `safeEvent` builds a NEW one holding only what's listed below. Whatever a
// future Sentry version or a careless caller adds never leaves the server.
// What is sent:
//   - the error's type, and its message with emails, phone numbers and
//     token-like strings replaced (database errors: no message at all, their
//     text can hold the values being saved);
//   - the stack: file names, function names, lines and columns (no source
//     lines, no local variables);
//   - the tags in SAFE_TAGS (route pattern, method, status, request ID, user,
//     business and device IDs), each checked against its own format;
//   - the app version (release) and environment.
// Never sent: bodies, headers, cookies, query strings, breadcrumbs, local
// variables, the server's host name, or any other field.
//
// We use our own Sentry client with NO automatic integrations (no HTTP
// tracing, no console capture, no request data): only what we capture by
// hand is reported.

const path = require('node:path');
const Sentry = require('@sentry/node');

// The project's folder: stack file names are sent relative to it, so the
// laptop's or server's own folder names never leave.
const PROJECT_ROOT = path.resolve(__dirname, '..', '..') + path.sep;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The only tags that may be sent, each with the format its value must have
// (anything else is dropped, so a phone number can't hide in a tag).
const SAFE_TAGS = {
  requestId: UUID,
  userId: UUID,
  businessId: UUID,
  deviceId: UUID,
  route: /^\/[A-Za-z0-9/:._-]{0,100}$|^\(none\)$/, // the route PATTERN (/api/team/:membershipId), never the real path
  method: /^[A-Z]{3,7}$/,
  status: /^\d{3}$/,
  kind: /^[a-z_]{1,40}$/, // what failed: unexpected_error, email_failed, background_task_failed…
  template: /^[a-z_]{1,40}$/, // an email's template name
  task: /^[a-z_]{1,40}$/, // a background task's name
};

// The only messages captureMessage may send (fixed names, never free text).
const SAFE_MESSAGES = new Set(['email_failed', 'sentry_check']);

const MAX_MESSAGE = 300;
const MAX_FRAMES = 40;

// Replaces anything in a text that could be personal data or a secret:
// email addresses, token-like strings of 20+ letters/digits (reset tokens,
// cookies, JWT parts), and runs of 7+ digits (phone numbers, with spaces,
// dashes or a +), in that order. UUIDs (record IDs) are kept: they're how a problem is found.
function redactText(text) {
  // UUIDs are set aside first (odd pieces of the split), so their digits
  // aren't mistaken for a phone number.
  return String(text).split(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
    .map((piece, i) => (i % 2 === 1 ? piece : piece
      .replace(/[^\s@<>()"',;]+@[^\s@<>()"',;]+/g, '[email]')
      .replace(/[A-Za-z0-9_-]{20,}/g, '[removed]') // tokens before numbers, so a token's digits can't split it
      .replace(/\+?\d[\d\s.-]{5,}\d/g, (match) => ((match.match(/\d/g) ?? []).length >= 7 ? '[number]' : match))))
    .join('')
    .slice(0, MAX_MESSAGE);
}

// True for errors from the database driver or Sequelize, whose messages and
// SQL can contain the values being saved (as in the logger, describeError).
function isDatabaseError(type, value) {
  return /^Sequelize/.test(type ?? '') || /\b(sql|ER_[A-Z_]+)\b/i.test(value ?? '');
}

// One stack frame, with only where it is (no source lines or variables).
function safeFrame(frame) {
  const out = {};
  for (const key of ['filename', 'function', 'module']) if (typeof frame[key] === 'string') out[key] = frame[key].split(PROJECT_ROOT).join('').slice(0, 200);
  for (const key of ['lineno', 'colno']) if (Number.isInteger(frame[key])) out[key] = frame[key];
  if (typeof frame.in_app === 'boolean') out.in_app = frame.in_app;
  return out;
}

// One exception (type, redacted message, stack).
function safeException(value) {
  const type = typeof value.type === 'string' ? value.type.slice(0, 100) : 'Error';
  const out = { type };
  if (typeof value.value === 'string' && !isDatabaseError(type, value.value)) out.value = redactText(value.value);
  const frames = value.stacktrace?.frames;
  if (Array.isArray(frames)) out.stacktrace = { frames: frames.slice(-MAX_FRAMES).map(safeFrame) };
  if (value.mechanism && typeof value.mechanism.type === 'string') out.mechanism = { type: value.mechanism.type, handled: value.mechanism.handled !== false };
  return out;
}

// Sentry's beforeSend: builds a NEW event from the allow-list (see the top
// of this file). Everything not copied here is dropped.
function safeEvent(event) {
  const safe = {
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: 'node',
    level: ['fatal', 'error', 'warning', 'info'].includes(event.level) ? event.level : 'error',
  };
  if (typeof event.release === 'string') safe.release = event.release;
  if (typeof event.environment === 'string') safe.environment = event.environment;
  if (Array.isArray(event.exception?.values)) safe.exception = { values: event.exception.values.map(safeException) };
  const message = typeof event.message === 'string' ? event.message : event.message?.formatted;
  if (SAFE_MESSAGES.has(message)) safe.message = message;
  const tags = {};
  for (const [name, format] of Object.entries(SAFE_TAGS)) {
    const value = event.tags?.[name];
    if (value !== undefined && value !== null && format.test(String(value))) tags[name] = String(value);
  }
  if (Object.keys(tags).length > 0) safe.tags = tags;
  return safe;
}

// The monitor used when Sentry is off: every call does nothing.
const NO_MONITOR = Object.freeze({
  enabled: false,
  captureError() {},
  captureMessage() {},
  flush: async () => true,
});

// Makes the monitor. `dsn` empty → NO_MONITOR. `release` is the app version
// (APP_VERSION), `environment` NODE_ENV; `transport` replaces Sentry's
// network sending (tests and the check script's dry run).
function createMonitor({ dsn, release, environment, transport } = {}) {
  if (!dsn) return NO_MONITOR;
  const client = new Sentry.NodeClient({
    dsn,
    release,
    environment,
    integrations: [], // nothing automatic: no HTTP tracing, console, request data or local variables
    enableRuntimeChannelInjection: false, // no hooks into Node's module loader (they're for automatic tracing)
    transport: transport ?? Sentry.makeNodeTransport,
    stackParser: Sentry.defaultStackParser,
    sendDefaultPii: false,
    includeLocalVariables: false,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: safeEvent,
  });
  const scope = new Sentry.Scope();
  scope.setClient(client);
  client.init();

  // Sends the event with its tags, never letting monitoring break a request.
  function send(capture, tags) {
    try {
      const own = scope.clone();
      own.setTags(Object.fromEntries(Object.entries(tags ?? {}).filter(([, v]) => v !== undefined && v !== null)));
      capture(own);
    } catch {
      // Monitoring must never be the reason a request fails.
    }
  }

  return {
    enabled: true,
    // An unexpected error (a bug or an outage), with safe tags (SAFE_TAGS).
    captureError(err, tags) { send((s) => s.captureException(err), tags); },
    // A named failure that isn't an exception (SAFE_MESSAGES), e.g. email_failed.
    captureMessage(name, tags) { send((s) => s.captureMessage(name, 'error'), tags); },
    // Waits until queued events are sent (before the process exits).
    flush: (timeoutMs = 2000) => client.flush(timeoutMs),
  };
}

module.exports = { createMonitor, safeEvent, redactText, NO_MONITOR, SAFE_TAGS };
