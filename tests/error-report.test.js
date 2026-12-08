// Run with: node --test tests/
// What the app puts in an error report, and how often it sends one (public/js/error-report.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_REPORTS, buildReport, isExpected, reporter } from '../public/js/error-report.js';

test('a report has the error, where it was caught, the version and the page', () => {
  const err = new TypeError('x is undefined');
  const report = buildReport(err, { where: 'window.error', version: 'halves-abc', path: '/' });
  assert.equal(report.message, 'TypeError: x is undefined');
  assert.equal(report.stack, err.stack);
  assert.deepEqual({ ...report, stack: undefined }, { message: 'TypeError: x is undefined', stack: undefined, where: 'window.error', version: 'halves-abc', page: '/' });
});

test('the page is its path only, never the invite code in its query', () => {
  assert.equal(buildReport(new Error('x'), { where: 'boot', path: '/?join=SECRET' }).page, '/');
  assert.equal(buildReport(new Error('x'), { where: 'boot', path: '/app#join=SECRET' }).page, '/app');
});

test('anything thrown can be reported, not only Errors', () => {
  assert.equal(buildReport('just a string', { where: 'unhandledrejection' }).message, 'just a string');
  assert.equal(buildReport({ message: 'an object' }, { where: 'unhandledrejection' }).message, 'an object');
  assert.equal(buildReport(undefined, { where: 'unhandledrejection' }).message, 'undefined');
  assert.equal(buildReport('x', { where: 'boot' }).stack, undefined);
});

test('long messages and stacks are cut short', () => {
  const err = new Error('m'.repeat(1000));
  err.stack = 's'.repeat(10000);
  const report = buildReport(err, { where: 'boot' });
  assert.equal(report.message.length, 500);
  assert.equal(report.stack.length, 4000);
});

test('errors the app expects and explains aren’t reported', () => {
  for (const code of ['unavailable', 'permission-denied', 'auth/invalid-credential', 'auth/network-request-failed', 'storage/retry-limit-exceeded', 'messaging/permission-blocked']) {
    assert.equal(isExpected({ code }), true, code);
  }
  for (const err of [new Error('bug'), { code: 'internal' }, { code: 'storage/unknown' }, undefined, 'text']) assert.equal(isExpected(err), false);
});

test('each message is sent once, and at most a handful a page load', () => {
  const sent = [];
  const report = reporter((r) => sent.push(r));
  assert.equal(report(new Error('same'), { where: 'a' }), true);
  assert.equal(report(new Error('same'), { where: 'b' }), false);
  assert.equal(report({ code: 'unavailable', message: 'offline' }, { where: 'save' }), false);
  for (let i = 0; i < 10; i += 1) report(new Error(`different ${i}`), { where: 'a' });
  assert.equal(sent.length, MAX_REPORTS);
});
