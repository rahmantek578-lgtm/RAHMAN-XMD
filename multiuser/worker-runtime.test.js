'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkerRuntime } = require('./worker-runtime');

function fakeRegistry() {
  const calls = [];
  let token = 0;
  return {
    calls,
    async registerWorker(id, capacity, url) { calls.push(['register', id, capacity, url]); },
    async heartbeatWorker(id) { calls.push(['heartbeat', id]); return true; },
    async listWorkerAssignments(id) { calls.push(['list', id]); return []; },
    async validateAssignment(userId, id, token) { calls.push(['validate', userId, id, token]); return true; },
    async claimAssignment(userId) {
      calls.push(['claim', userId]);
      return { userId, workerId: 'worker-a', internalUrl: 'http://worker-a:10000', fencingToken: String(++token), leaseExpiresAt: new Date(Date.now() + 30000).toISOString() };
    },
    async renewAssignment(userId, workerId, fencingToken) {
      calls.push(['renew', userId, workerId, fencingToken]);
      return { userId, workerId, fencingToken, leaseExpiresAt: new Date(Date.now() + 30000).toISOString() };
    },
    async releaseAssignment(userId, workerId, fencingToken) {
      calls.push(['release', userId, workerId, fencingToken]);
      return true;
    },
    async drainWorker(id) { calls.push(['drain', id]); return true; },
    async disableWorker(id) { calls.push(['disable', id]); return true; }
  };
}

test('starts, claims, renews, releases, and stops a worker safely', async () => {
  const registry = fakeRegistry();
  const runtime = createWorkerRuntime({ registry, workerId: 'worker-a', capacity: 50, internalUrl: 'http://worker-a:10000' });
  await runtime.start();
  assert.equal(runtime.started, true);
  const assignment = await runtime.claim('account-1');
  assert.equal(assignment.workerId, 'worker-a');
  assert.equal(runtime.assignments.length, 1);
  await runtime.renewAll();
  assert.ok(registry.calls.some(call => call[0] === 'renew' && call[1] === 'account-1'));
  assert.equal(await runtime.release('account-1'), true);
  assert.equal(runtime.assignments.length, 0);
  await runtime.stop();
  assert.equal(runtime.started, false);
});

test('draining blocks new claims but preserves current leases for graceful handoff', async () => {
  const registry = fakeRegistry();
  const runtime = createWorkerRuntime({ registry, workerId: 'worker-a', capacity: 10, internalUrl: 'http://worker-a:10000' });
  await runtime.start();
  await runtime.claim('account-2');
  const active = await runtime.drain();
  assert.equal(active.length, 1);
  assert.equal(runtime.draining, true);
  assert.ok(registry.calls.some(call => call[0] === 'drain'));
  await assert.rejects(runtime.claim('account-3'), /draining/);
  assert.equal(runtime.assignments.length, 1);
  await runtime.renewAll();
  assert.ok(registry.calls.some(call => call[0] === 'renew' && call[1] === 'account-2'));
  await runtime.stop();
});

test('drops a lease and notifies the socket owner when renewal is rejected', async () => {
  const registry = fakeRegistry();
  registry.renewAssignment = async () => null;
  let lost = null;
  const runtime = createWorkerRuntime({
    registry, workerId: 'worker-a', capacity: 10, internalUrl: 'http://worker-a:10000',
    onLeaseLost: async assignment => { lost = assignment; }
  });
  await runtime.start();
  await runtime.claim('account-4');
  await runtime.renewAll();
  assert.equal(runtime.assignments.length, 0);
  assert.equal(lost.userId, 'account-4');
});


test('restores and adopts only assignments owned by this worker', async () => {
  const registry = fakeRegistry();
  registry.listWorkerAssignments = async () => [
    { userId: 'account-restore', workerId: 'worker-a', fencingToken: '21', leaseExpiresAt: new Date(Date.now() + 30000).toISOString() }
  ];
  const runtime = createWorkerRuntime({ registry, workerId: 'worker-a', capacity: 10, internalUrl: 'http://worker-a:10000' });
  await runtime.start();
  const restored = await runtime.restore();
  assert.equal(restored.length, 1);
  assert.equal(restored[0].userId, 'account-restore');
  await assert.rejects(runtime.adopt({ userId: 'account-x', workerId: 'worker-b', fencingToken: '1' }), /Invalid worker assignment/);
  await runtime.adopt({ userId: 'account-y', workerId: 'worker-a', fencingToken: '22' });
  assert.equal(runtime.assignments.length, 2);
  await runtime.stop();
});

test('validates worker configuration and requires start before claims', async () => {
  const registry = fakeRegistry();
  assert.throws(() => createWorkerRuntime({ registry, workerId: '../bad', capacity: 10, internalUrl: 'http://worker-a:10000' }), /worker ID/);
  assert.throws(() => createWorkerRuntime({ registry, workerId: 'worker-a', capacity: 0, internalUrl: 'http://worker-a:10000' }), /capacity/);
  const runtime = createWorkerRuntime({ registry, workerId: 'worker-a', capacity: 10, internalUrl: 'http://worker-a:10000' });
  await assert.rejects(runtime.claim('account-5'), /has not started/);
});
