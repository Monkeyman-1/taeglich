// Sends the practice reminders as real web push, so they reach the phone while
// the app is closed. Run by .github/workflows/reminders.yml.
//
//   PUSH_CODE   the code copied from the app's settings (a repository secret)
//   STATE_FILE  remembers what was already sent today
//   SEND_NOW=1  send one push now (the "Run workflow" button), after SEND_WAIT minutes
//
// Pushes carry no payload: sw.js picks the wording from what it knows on the
// phone (practised today? streak length?), and nothing personal leaves it.
import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const STREAK_AT = 20 * 60 + 30;
// GitHub really starts this "hourly" job every 4 to 8 hours, so a run waits for any
// reminder it can still reach. Jobs are killed at 6 hours, hence the total limit.
const WAIT_AHEAD = 330;
const MAX_RUN = 335;
const MAX_LATE = 240;   // after this a missed reminder is dropped, not sent at midnight

const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const b64 = (v) => Buffer.from(v).toString('base64url');

export function parseCode(raw) {
  let cfg;
  try { cfg = JSON.parse(Buffer.from(raw.trim(), 'base64url').toString('utf8')); } catch { cfg = null; }
  if (!cfg || cfg.v !== 1 || !/^https:\/\//.test(cfg.endpoint || '') || !cfg.key || !cfg.key.d) {
    throw new Error('PUSH_CODE is not a valid code. Copy it again from the app: Einstellungen > Erinnerungen.');
  }
  return cfg;
}

export function localClock(tz, date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

// What to do at this minute: which reminders are due, and how long until the next.
export function plan(cfg, clock, sent, ahead = WAIT_AHEAD) {
  const slots = [];
  if (cfg.daily) slots.push(['daily', minutes(cfg.daily)]);
  // a late daily reminder already shows the streak warning
  if (cfg.streak && !(cfg.daily && minutes(cfg.daily) >= 20 * 60)) slots.push(['streak', STREAK_AT]);
  const open = slots.filter(([k]) => !sent.includes(k));
  const due = open.filter(([, t]) => clock.min >= t && clock.min - t <= MAX_LATE).map(([k]) => k);
  const waits = open.map(([, t]) => t - clock.min).filter((w) => w > 0 && w <= ahead);
  return { due, wait: waits.length ? Math.min(...waits) : null };
}

export function vapidHeader(cfg, now = Date.now()) {
  const { kty, crv, x, y, d } = cfg.key;
  const key = crypto.createPrivateKey({ key: { kty, crv, x, y, d }, format: 'jwk' });
  const body = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + b64(JSON.stringify({
    aud: new URL(cfg.endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: 'https://github.com/Monkeyman-1/taeglich',
  }));
  const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
  return `vapid t=${body}.${b64(sig)}, k=${b64(pub)}`;
}

async function push(cfg) {
  for (let attempt = 1; ; attempt++) {
    let status = 0;
    try {
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { TTL: String(3 * 3600), Urgency: 'high', Topic: 'reminder', Authorization: vapidHeader(cfg) },
      });
      status = res.status;
    } catch { /* network trouble: retry below. Never log the endpoint. */ }
    if (status >= 200 && status < 300) return;
    if (status === 404 || status === 410) {
      throw new Error('The phone is no longer subscribed. In the app, open Einstellungen > Erinnerungen, reconnect, and update the PUSH_CODE secret.');
    }
    if (attempt === 3 || (status >= 400 && status < 500 && status !== 429)) throw new Error(`Push service answered ${status || 'nothing'}.`);
    await new Promise((r) => setTimeout(r, attempt * 5000));
  }
}

async function main() {
  if (!process.env.PUSH_CODE) {
    console.log('No PUSH_CODE secret yet, so there is nobody to remind.');
    if (process.env.SEND_NOW) process.exitCode = 1;
    return;
  }
  const cfg = parseCode(process.env.PUSH_CODE);
  if (process.env.SEND_NOW) {
    const wait = Math.min(30, Number(process.env.SEND_WAIT) || 0);
    if (wait) console.log(`Sending in ${wait} min.`);
    await new Promise((r) => setTimeout(r, wait * 60000));
    await push(cfg);
    console.log('Test push sent.');
    return;
  }
  const file = process.env.STATE_FILE || '.push-state.json';
  const started = Date.now();
  for (;;) {
    const clock = localClock(cfg.tz);
    let state = {};
    try { if (existsSync(file)) state = JSON.parse(readFileSync(file, 'utf8')); } catch { /* start fresh */ }
    const sent = state.day === clock.day ? state.sent : [];
    const { due, wait } = plan(cfg, clock, sent, Math.min(WAIT_AHEAD, MAX_RUN - (Date.now() - started) / 60000));
    if (due.length) {
      // recorded first: a dead subscription should fail once per reminder, not every hour
      writeFileSync(file, JSON.stringify({ day: clock.day, sent: [...sent, ...due] }));
      await push(cfg);
      console.log('Sent: ' + due.join(' + '));
    } else if (wait !== null) {
      console.log(`Next reminder in ${wait} min, waiting.`);
      await new Promise((r) => setTimeout(r, wait * 60000));
    } else {
      console.log('Nothing due.');
      return;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
