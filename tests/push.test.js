// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { pushAvailability } from '../public/js/push.js';

test('a browser with push can turn notifications on', () => {
  assert.equal(pushAvailability({ push: true, ios: false, installed: false, permission: 'default' }), 'available');
  assert.equal(pushAvailability({ push: true, ios: true, installed: true, permission: 'granted' }), 'available');
});

test('an iPhone needs Halves on the Home Screen first', () => {
  assert.equal(pushAvailability({ push: false, ios: true, installed: false }), 'install-first');
});

test('without push, and not an iPhone, it can’t', () => {
  assert.equal(pushAvailability({ push: false, ios: false, installed: false }), 'unsupported');
  assert.equal(pushAvailability({ push: false, ios: true, installed: true }), 'unsupported');
});

test('once the person has blocked notifications, only the browser’s settings can undo it', () => {
  assert.equal(pushAvailability({ push: true, ios: false, installed: true, permission: 'denied' }), 'blocked');
});
