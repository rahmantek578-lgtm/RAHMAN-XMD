'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkerControl } = require('./worker-control');

const SECRET = 'test-secret-that-is-long-enough-for-hmac-32-bytes';

test('authenticates an unchanged internal worker request', () => {
  let now = 1800000000000;
  const sender = createWorkerControl(SECRET, { now: () => now });
  const receiver = createWorkerControl(SECRET, { now: () => now });
  const body = { userId: 'account-1', fencingToken: '4', phone: '937000000' };
  const headers = sender.createHeaders('POST', '/internal/session/pair', body);
  assert.equal(receiver.verify('POST', '/internal/session/pair', body, headers), true);
});

test('rejects changed payloads, paths, and methods', () => {
  let now = 1800000000000;
  const sender = createWorkerControl(SECRET, { now: () => now });
  const receiver = createWorkerControl(SECRET, { now: () => now });
  const body = { userId: 'account-1' };
  const headers = sender.createHeaders('POST', '/internal/session/pair', body);
  assert.equal(receiver.verify('POST', '/internal/session/pair', { userId: 'account-2' }, headers), false);
  assert.equal(receiver.verify('POST', '/internal/session/disconnect', body, headers), false);
  assert.equal(receiver.verify('GET', '/internal/session/pair', body, headers), false);
});

test('rejects replayed and expired requests', () => {
  let now = 1800000000000;
  const sender = createWorkerControl(SECRET, { now: () => now });
  const receiver = createWorkerControl(SECRET, { now: () => now });
  const body = { userId: 'account-1' };
  const headers = sender.createHeaders('POST', '/internal/session/pair', body);
  assert.equal(receiver.verify('POST', '/internal/session/pair', body, headers), true);
  assert.equal(receiver.verify('POST', '/internal/session/pair', body, headers), false);
  const fresh = sender.createHeaders('POST', '/internal/session/pair', body);
  now += 31000;
  assert.equal(receiver.verify('POST', '/internal/session/pair', body, fresh), false);
});

test('requires a strong shared secret and valid configuration', () => {
  assert.throws(() => createWorkerControl('short'), /32 bytes/);
  assert.throws(() => createWorkerControl(SECRET, { windowMs: 1 }), /window/);
});
