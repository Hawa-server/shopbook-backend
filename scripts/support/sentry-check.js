// Support script (BE17): checks error monitoring without any route on the
// server. It sends ONE test error through the server's own Sentry setup
// (src/lib/monitoring.js, the same allow-list the server uses), so you can
// see in Sentry that events arrive, and that they arrive clean: the test
// error carries a made-up phone number, email and token, which must show as
// [number], [email] and [removed].
//
//   npm run support:sentry-check -- --dry-run --reason "<why>"
//       Sends nothing: prints exactly what WOULD be sent (works without a
//       Sentry account or SENTRY_DSN).
//   npm run support:sentry-check -- --reason "<why>"
//       Sends it to the Sentry project in SENTRY_DSN, tagged kind=sentry_check
//       and with APP_VERSION as its release. Look for it in Sentry's Issues.
//
// It changes no data (so nothing is written to SupportAction).

const Sentry = require('@sentry/node');
const { createMonitor } = require('../../src/lib/monitoring');
const { options, reasonOf, REASON_REQUIRED, runScript } = require('./common');

// The made-up personal data the test error carries (none of it is real).
const FAKE = { phone: '+233200000001', email: 'sentry-check@example.invalid', token: 'FAKEtoken1234567890abcdefXYZ' };

// The script itself. `config` holds SENTRY_DSN, APP_VERSION and NODE_ENV.
// Returns the exit code.
async function sentryCheck({ argv, config, print, transport }) {
  const opts = options(argv);
  if (!reasonOf(opts)) { print(REASON_REQUIRED); return 1; }
  const dryRun = opts['dry-run'] === true;
  if (!dryRun && !config.SENTRY_DSN) { print('Refused: SENTRY_DSN is not set, so Sentry is off. Use --dry-run to see what would be sent.'); return 1; }

  const sent = [];
  const keep = (transportOptions) => Sentry.createTransport(transportOptions, async (req) => {
    sent.push(typeof req.body === 'string' ? req.body : Buffer.from(req.body).toString('utf8'));
    return { statusCode: 200 };
  });
  const monitor = createMonitor({
    // A dry run needs a well-formed address, but its transport never sends anything.
    dsn: dryRun ? 'https://dryrun@o0.ingest.sentry.io/1' : config.SENTRY_DSN,
    release: config.APP_VERSION, environment: config.NODE_ENV, transport: dryRun ? keep : transport,
  });
  const err = new Error(`Sentry check: a test error with ${FAKE.phone}, ${FAKE.email} and token ${FAKE.token}`);
  err.name = 'SentryCheckError';
  monitor.captureError(err, { kind: 'sentry_check' });
  const flushed = await monitor.flush(10000);

  if (dryRun) {
    const events = sent.flatMap((text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line))).filter((item) => item.event_id && item.exception);
    if (events.length !== 1) { print('PROBLEM: the test error was not captured, so nothing could be checked.'); return 1; }
    print('Dry run: nothing was sent. This is exactly the event that would be sent:');
    print(JSON.stringify(events[0], null, 2));
    const leaked = Object.values(FAKE).filter((value) => sent.join('').includes(value));
    print(leaked.length === 0 ? 'OK: none of the fake phone number, email or token is in it.' : `PROBLEM: ${leaked.length} fake value(s) would leave the server.`);
    return leaked.length === 0 ? 0 : 1;
  }
  if (!flushed) { print('Could not reach Sentry within 10 seconds (check SENTRY_DSN and the network).'); return 1; }
  print(`Sent a test error ("SentryCheckError", tag kind=sentry_check, release ${config.APP_VERSION}). Look for it in Sentry's Issues;`);
  print('its message must show [number], [email] and [removed] instead of the fake phone number, email and token.');
  return 0;
}

if (require.main === module) runScript(sentryCheck, { extraDeps: (config) => ({ config }) });

module.exports = { sentryCheck, FAKE };
