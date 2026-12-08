// Run with: node --test tests/
// The Cloud Function that logs the app's errors (functions/report.js), with App Check's keys made up here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  MAX_BODY_BYTES, cleanReport, corsHeaders, errorEvent, handleReport, rateLimit, validAppCheckToken,
} from '../functions/report.js';

const PROJECT_NUMBER = '110183822196';
const APP_ID = '1:110183822196:web:2ae12934cce8bebd03f221';
const NOW = 1_800_000_000;

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const firebaseKey = pair();
const otherKey = pair();
const keys = async () => [{ ...firebaseKey.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }];

const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims = {}, { key = firebaseKey.privateKey, header = {} } = {}) {
  const head = enc({ alg: 'RS256', typ: 'JWT', kid: 'k1', ...header });
  const body = enc({
    iss: `https://firebaseappcheck.googleapis.com/${PROJECT_NUMBER}`,
    aud: [`projects/${PROJECT_NUMBER}`, 'projects/halves-27d51'],
    sub: APP_ID,
    exp: NOW + 3600,
    iat: NOW - 60,
    ...claims,
  });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}
const valid = (t) => validAppCheckToken(t, { projectNumber: PROJECT_NUMBER, appId: APP_ID, now: NOW, keys });

test('a token Firebase signed for this project and web app is valid', async () => {
  assert.equal(await valid(token()), true);
});

test('missing, malformed, expired or wrongly signed tokens are not', async () => {
  assert.equal(await valid(undefined), false);
  assert.equal(await valid('not-a-token'), false);
  assert.equal(await valid('a.b.c'), false);
  assert.equal(await valid(token({ exp: NOW - 1 })), false);
  assert.equal(await valid(token({}, { key: otherKey.privateKey })), false);
  assert.equal(await valid(token({}, { header: { kid: 'unknown' } })), false);
  assert.equal(await valid(token({}, { header: { alg: 'none' } })), false);
});

test('nor are tokens for another project or app', async () => {
  assert.equal(await valid(token({ iss: 'https://firebaseappcheck.googleapis.com/999' })), false);
  assert.equal(await valid(token({ aud: ['projects/999'] })), false);
  assert.equal(await valid(token({ sub: '1:999:web:other' })), false);
});

test('only the live site and its previews get CORS headers', () => {
  for (const origin of ['https://halves-27d51.web.app', 'https://halves-27d51.firebaseapp.com', 'https://halves-27d51--pr147-abc123.web.app']) {
    assert.equal(corsHeaders(origin)['Access-Control-Allow-Origin'], origin);
  }
  for (const origin of ['https://evil.example', 'https://halves-27d51.web.app.evil.example', 'http://halves-27d51.web.app', undefined]) {
    assert.deepEqual(corsHeaders(origin), {}, origin);
  }
  assert.match(corsHeaders('https://halves-27d51.web.app')['Access-Control-Allow-Headers'], /X-Firebase-AppCheck/);
});

test('a report keeps only known fields, as text, cut to length', () => {
  const report = cleanReport({
    message: 'x'.repeat(600), stack: 's'.repeat(5000), version: 'halves-abc', where: 'boot', page: '/', amount: 4250, uid: 'alex', extra: 'no',
  });
  assert.deepEqual(Object.keys(report).sort(), ['message', 'page', 'stack', 'version', 'where']);
  assert.equal(report.message.length, 500);
  assert.equal(report.stack.length, 4000);
  assert.equal(cleanReport({ message: 'ok', where: 42 }).where, undefined);
});

test('a report needs a message', () => {
  for (const body of [null, 'text', {}, { message: '' }, { message: '  ' }, { message: 42 }]) assert.equal(cleanReport(body), null);
});

test('a report is logged as an Error Reporting event', () => {
  const stack = 'TypeError: x is undefined\n    at render (https://halves-27d51.web.app/js/app.js:10:5)';
  const entry = errorEvent({ message: 'TypeError: x is undefined', stack, version: 'halves-abc', where: 'window.error', page: '/' }, 'Mozilla/5.0');
  assert.equal(entry.severity, 'ERROR');
  assert.equal(entry['@type'], 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent');
  assert.equal(entry.message, stack);
  assert.deepEqual(entry.serviceContext, { service: 'halves-web', version: 'halves-abc' });
  assert.deepEqual(entry.context, { httpRequest: { url: '/', userAgent: 'Mozilla/5.0' } });
  assert.equal(entry.where, 'window.error');
});

test('Safari’s stacks, which leave out the message, get it added', () => {
  const entry = errorEvent({ message: 'boom', stack: 'render@https://halves-27d51.web.app/js/app.js:10:5' });
  assert.equal(entry.message, 'boom\nrender@https://halves-27d51.web.app/js/app.js:10:5');
  assert.deepEqual(entry.serviceContext, { service: 'halves-web' });
});

test('the rate limit allows so many a minute, then starts again', () => {
  let now = 0;
  const limit = rateLimit(3, () => now);
  assert.deepEqual([1, 2, 3, 4].map(() => limit.allow()), [true, true, true, false]);
  now = 60_000;
  assert.equal(limit.allow(), true);
});

/** Runs handleReport with a valid report and token unless told otherwise, and records what it logged. */
async function handle(over = {}, { allow = true, ok = true } = {}) {
  const logged = [];
  const result = await handleReport({
    method: 'POST', origin: 'https://halves-27d51.web.app', appCheckToken: 't', userAgent: 'UA', bodyBytes: 100,
    body: { message: 'boom', stack: 'Error: boom\n    at x', where: 'boot' }, ...over,
  }, { check: async (t) => ok && t === 't', limiter: { allow: () => allow }, log: (e) => logged.push(e) });
  return { ...result, logged };
}

test('a valid report is logged at ERROR and answered with 204', async () => {
  const { status, headers, logged } = await handle();
  assert.equal(status, 204);
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://halves-27d51.web.app');
  assert.equal(logged.length, 1);
  assert.equal(logged[0].severity, 'ERROR');
});

test('the browser’s preflight is answered without logging', async () => {
  const { status, headers, logged } = await handle({ method: 'OPTIONS' });
  assert.equal(status, 204);
  assert.ok(headers['Access-Control-Allow-Methods']);
  assert.deepEqual(logged, []);
});

test('refusals are logged at WARNING, so they don’t alert', async () => {
  const cases = [
    [{ method: 'GET' }, {}, 405],
    [{ bodyBytes: MAX_BODY_BYTES + 1 }, {}, 413],
    [{}, { ok: false }, 401],
    [{ body: { stack: 'no message' } }, {}, 400],
  ];
  for (const [over, opts, want] of cases) {
    const { status, logged } = await handle(over, opts);
    assert.equal(status, want);
    assert.deepEqual(logged.map((e) => e.severity), ['WARNING'], `HTTP ${want}`);
  }
});

test('past the rate limit, requests are refused and not logged at all', async () => {
  const { status, logged } = await handle({}, { allow: false });
  assert.equal(status, 429);
  assert.deepEqual(logged, []);
});
