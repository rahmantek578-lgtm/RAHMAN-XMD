'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkerRouter } = require('./worker-router');

test('routes a user request to the assigned worker with signed fencing identity', async () => {
  const calls = [];
  const registry = {
    async claimAssignment(userId) {
      return { userId, workerId: 'worker-a', internalUrl: 'http://worker-a:10000', fencingToken: '12' };
    },
    async releaseAssignment() { return true; }
  };
  const control = { createHeaders(method, path, body) {
    calls.push({ method, path, body });
    return { 'x-rahman-worker-signature': 'signed' };
  } };
  const router = createWorkerRouter({
    registry, control,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, async json() { return { pairingCode: 'AB12CD34' }; } };
    }
  });
  const result = await router.dispatch('account-1', 'pair', { phone: '937000000', userId: 'attacker', workerId: 'worker-b', fencingToken: '999' });
  assert.equal(result.assignment.workerId, 'worker-a');
  assert.equal(result.result.pairingCode, 'AB12CD34');
  assert.equal(calls[1].url, 'http://worker-a:10000/internal/session/pair');
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.userId, 'account-1');
  assert.equal(body.fencingToken, '12');
  assert.equal(body.phone, '937000000');
});

test('rejects unsupported actions and reports no available worker', async () => {
  const control = { createHeaders() { return {}; } };
  const router = createWorkerRouter({
    registry: { async claimAssignment() { return null; }, async releaseAssignment() {} },
    control,
    fetch: async () => { throw new Error('must not call fetch'); }
  });
  await assert.rejects(router.dispatch('account-1', 'wipe'), /Unsupported/);
  await assert.rejects(router.dispatch('account-1', 'pair'), /No available/);
});

test('surfaces remote worker errors without pretending the request succeeded', async () => {
  const router = createWorkerRouter({
    registry: { async claimAssignment(userId) { return { userId, workerId: 'worker-a', internalUrl: 'http://worker-a', fencingToken: '1' }; }, async releaseAssignment() {} },
    control: { createHeaders() { return {}; } },
    fetch: async () => ({ ok: false, status: 409, async json() { return { message: 'Account is already connected.' }; } })
  });
  await assert.rejects(router.dispatch('account-2', 'pair'), error => error.status === 409 && /already connected/.test(error.message));
});
