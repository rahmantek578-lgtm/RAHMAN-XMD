'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chooseWorker, DEFAULT_LEASE_MS } = require('./worker-registry');

const now = 1_800_000_000_000;
const worker = (id, activeSessions, capacity = 10, heartbeatAt = now) =>
  ({ id, activeSessions, capacity, heartbeatAt });

test('chooses the least-loaded eligible worker by utilization', () => {
  assert.equal(chooseWorker([
    worker('busy', 8, 10),
    worker('light', 2, 10),
    worker('medium', 5, 10)
  ], { now }), 'light');
});

test('accounts for different worker capacities', () => {
  assert.equal(chooseWorker([
    worker('small', 4, 5),
    worker('large', 5, 20)
  ], { now }), 'large');
});

test('ignores workers with expired or future heartbeats', () => {
  assert.equal(chooseWorker([
    worker('expired', 0, 10, now - DEFAULT_LEASE_MS - 1),
    worker('future', 0, 10, now + 1),
    worker('healthy', 3, 10, now - DEFAULT_LEASE_MS)
  ], { now }), 'healthy');
});

test('ignores full and malformed workers', () => {
  assert.equal(chooseWorker([
    worker('full', 10, 10),
    worker('bad-capacity', 0, 0),
    { id: 'bad-count', activeSessions: -1, capacity: 10, heartbeatAt: now }
  ], { now }), null);
});

test('returns null when no workers are eligible', () => {
  assert.equal(chooseWorker([], { now }), null);
});

test('uses worker ID as a stable tie-breaker', () => {
  assert.equal(chooseWorker([
    worker('worker-z', 1, 10),
    worker('worker-a', 1, 10)
  ], { now }), 'worker-a');
});

test('rejects invalid options and input shape', () => {
  assert.throws(() => chooseWorker({}, { now }), /workers must be an array/);
  assert.throws(() => chooseWorker([], { now, leaseMs: 0 }), /valid positive/);
});
