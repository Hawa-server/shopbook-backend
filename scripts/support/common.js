// What every support script shares (BE17, Decision F-25, ADR-13). Support
// tools are command-line scripts run from the developer's laptop, never
// routes; each one:
// - refuses to run without --reason "<why>" (3–200 characters);
// - records every change it makes in SupportAction, in the SAME transaction
//   as the change, with who ran it (this laptop's user name) and the reason;
// - prints no customer data (no customer names, phone numbers or amounts
//   of a customer, only people, roles and counts).
//
// Each script exports a function taking its dependencies (so tests can run it
// against the test database) and runs it from `runScript` on the command line.

const os = require('node:os');
const db = require('../../src/db');
const { getConfigOrExit, getToolConfigOrExit } = require('../../src/config/env');

// Reads --name value pairs from the command line. A flag with no value
// (followed by another flag, or last) is `true`.
function options(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) out[argv[i].slice(2)] = true;
    else { out[argv[i].slice(2)] = value; i += 1; }
  }
  return out;
}

// The --reason, trimmed, or null when it's missing or not 3–200 characters.
function reasonOf(opts) {
  const reason = typeof opts.reason === 'string' ? opts.reason.trim().replace(/\s+/g, ' ') : '';
  return reason.length >= 3 && reason.length <= 200 ? reason : null;
}

// The line printed when --reason is missing (the script then stops, exit 1).
const REASON_REQUIRED = 'Refused: --reason "<why you are doing this>" is required (3 to 200 characters). Nothing was done.';

// Today's date on this laptop's own calendar (YYYY-MM-DD), for --backup-taken.
function localToday(now) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Compares two names ignoring capitals and extra spaces.
const sameName = (a, b) => (a ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
  === (b ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// Who is running the script: this laptop's user name (SupportAction.performedBy).
const whoRuns = () => os.userInfo().username;

// Runs a script from the command line: `run(deps)` gets the database models,
// sequelize, runTransaction, a `print` writing one line, and the arguments;
// it returns the exit code. The database is always closed afterwards.
// The settings are checked first: only the database ones (the relaxed tool
// check, so .env.production needs no photo-storage secrets), unless
// `fullConfig` (the purge script, which deletes photo files); `extraDeps`
// receives that config.
function runScript(run, { fullConfig = false, extraDeps = () => ({}) } = {}) {
  Promise.resolve()
    .then(async () => {
      const config = fullConfig ? getConfigOrExit() : getToolConfigOrExit();
      const deps = {
        argv: process.argv.slice(2), models: db.getModels(), sequelize: db.getSequelize(), runTransaction: db.runTransaction,
        print: (line) => process.stdout.write(`${line}\n`), ...(await extraDeps(config)),
      };
      process.exitCode = await run(deps);
    })
    .catch((err) => { process.stderr.write(`${err.message}\n`); process.exitCode = 1; })
    .finally(() => db.closeDatabase());
}

module.exports = { options, reasonOf, REASON_REQUIRED, localToday, sameName, whoRuns, runScript };
