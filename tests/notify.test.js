// Run with: node --test tests/
// The Cloud Function that notifies a partner of a new entry (functions/notify.js), with Firestore and FCM faked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { documentPath, fromFields, notifyPartner, pushFor } from '../functions/notify.js';

const household = { members: ['alex', 'sam'], names: { alex: 'Alex', sam: 'Sam' } };
const expense = (over = {}) => ({ kind: 'expense', description: 'Weekly shop', amount: 8640, createdBy: 'alex', ...over });

test('an expense notifies the other person, saying who added what', () => {
  assert.deepEqual(pushFor(expense(), household), { uid: 'sam', title: 'Halves', body: 'Alex added Weekly shop: £86.40' });
  assert.equal(pushFor(expense({ createdBy: 'sam' }), household).uid, 'alex');
});

test('an expense of any amount notifies', () => {
  assert.equal(pushFor(expense({ amount: 1 }), household).body, 'Alex added Weekly shop: £0.01');
  assert.ok(pushFor(expense({ amount: 2000 }), household));
});

const payment = (over = {}) => ({ kind: 'settlement', description: 'Payment', amount: 4000, paidBy: 'alex', shares: { sam: 4000 }, createdBy: 'alex', ...over });

test('a payment notifies the other person', () => {
  assert.deepEqual(pushFor(payment(), household), { uid: 'sam', title: 'Halves', body: 'Alex paid you £40.00' });
});

test('a payment recorded by the person paid says so', () => {
  assert.deepEqual(pushFor(payment({ paidBy: 'sam', shares: { alex: 4000 } }), household),
    { uid: 'sam', title: 'Halves', body: 'Alex recorded that you paid them £40.00' });
});

test('nobody to notify in a Tab of one', () => {
  assert.equal(pushFor(expense(), { members: ['alex'], names: { alex: 'Alex' } }), null);
});

test('a missing name falls back to "Your partner"', () => {
  assert.match(pushFor(expense(), { members: ['alex', 'sam'], names: {} }).body, /^Your partner added/);
});

test('fromFields reads Firestore REST values', () => {
  const fields = {
    s: { stringValue: 'x' }, i: { integerValue: '8640' }, b: { booleanValue: true }, n: { nullValue: null },
    a: { arrayValue: { values: [{ stringValue: 'alex' }, { stringValue: 'sam' }] } },
    m: { mapValue: { fields: { alex: { integerValue: '1' } } } }, e: { arrayValue: {} },
  };
  assert.deepEqual(fromFields(fields), { s: 'x', i: 8640, b: true, n: null, a: ['alex', 'sam'], m: { alex: 1 }, e: [] });
});

test('documentPath accepts only new entries in a Tab', () => {
  assert.equal(documentPath({ document: 'households/h1/entries/e1' }), 'households/h1/entries/e1');
  assert.equal(documentPath({ subject: 'documents/households/h1/entries/e1' }), 'households/h1/entries/e1');
  assert.equal(documentPath({ document: 'households/h1/pushTokens/t' }), null);
});

// ---------- notifyPartner, end to end ----------

const toValue = (v) => {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  return { mapValue: { fields: toFields(v) } };
};
const toFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)]));
const DOCS = 'https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents';

/** A fake fetch over some Firestore documents and an FCM that answers each token as told. */
function fakeGoogle({ entry = expense(), tokens = [], fcm = {} } = {}) {
  const calls = [];
  const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body), auth: init.headers?.Authorization });
    if (url === `${DOCS}/households/h1/entries/e1`) return entry ? json({ fields: toFields(entry) }) : json({}, 404);
    if (url === `${DOCS}/households/h1`) return json({ fields: toFields(household) });
    if (url.startsWith(`${DOCS}/households/h1/pushTokens?`)) {
      return json({ documents: tokens.map((t) => ({ name: `projects/p/databases/(default)/documents/households/h1/pushTokens/${t.token}`, fields: toFields(t) })) });
    }
    if (url.endsWith('/messages:send')) {
      const status = fcm[JSON.parse(init.body).message.token] ?? 200;
      return status === 200 ? json({ name: 'm1' }) : json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, status);
    }
    if (init.method === 'DELETE') return json({});
    throw new Error(`unexpected ${url}`);
  };
  return { calls, deps: { project: 'p', fetch, token: async () => 'tok' } };
}
const event = { document: 'households/h1/entries/e1' };

test('sends to each of the partner’s devices, and not to the person who added it', async () => {
  const { calls, deps } = fakeGoogle({ tokens: [{ uid: 'sam', token: 's1' }, { uid: 'sam', token: 's2' }, { uid: 'alex', token: 'a1' }] });
  assert.deepEqual(await notifyPartner(event, deps), { sent: 2, removed: 0 });
  const sends = calls.filter((c) => c.url.endsWith('/messages:send'));
  assert.deepEqual(sends.map((c) => c.body.message.token).sort(), ['s1', 's2']);
  assert.deepEqual(sends[0].body.message.webpush.data, { title: 'Halves', body: 'Alex added Weekly shop: £86.40', tag: 'households/h1/entries/e1' });
  assert.ok(calls.every((c) => c.auth === 'Bearer tok'));
});

test('forgets a device FCM no longer knows', async () => {
  const { calls, deps } = fakeGoogle({ tokens: [{ uid: 'sam', token: 'gone' }, { uid: 'sam', token: 's2' }], fcm: { gone: 404 } });
  assert.deepEqual(await notifyPartner(event, deps), { sent: 1, removed: 1 });
  const deleted = calls.filter((c) => c.method === 'DELETE').map((c) => c.url);
  assert.deepEqual(deleted, ['https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents/households/h1/pushTokens/gone']);
});

test('does nothing for an entry already deleted', async () => {
  const { calls, deps } = fakeGoogle({ entry: null, tokens: [{ uid: 'sam', token: 's1' }] });
  assert.equal(await notifyPartner(event, deps), null);
  assert.ok(!calls.some((c) => c.url.endsWith('/messages:send')));
});
