'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkerRegistry, DEFAULT_LEASE_MS } = require('./worker-registry-db');

function fakePool() {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT a.worker_id')) return { rowCount: 0, rows: [] };
      if (sql.startsWith('SELECT w.worker_id')) return { rowCount: 1, rows: [{ worker_id: 'worker-a', capacity: 10, active_count: 0 }] };
      if (sql.startsWith('INSERT INTO rahman_session_assignments')) return { rowCount: 1, rows: [{ worker_id: 'worker-a', fencing_token: '1', lease_expires_at: new Date(Date.now() + DEFAULT_LEASE_MS).toISOString() }] };
      if (sql.startsWith('UPDATE rahman_session_workers')) return { rowCount: 1, rows: [{ worker_id: 'worker-a' }] };
      return { rowCount: 0, rows: [] };
    },
    release() { calls.push({ sql: 'RELEASE' }); }
  };
  return { calls, async connect() { return client; }, async query(sql, values) { calls.push({ sql, values }); return { rowCount: 1, rows: [] }; } };
}

test('registers workers and validates their identifiers and capacity', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  await registry.registerWorker('worker-a', 25);
  assert.match(pool.calls[0].sql, /INSERT INTO rahman_session_workers/);
  await assert.rejects(registry.registerWorker('../bad', 5), /Invalid worker ID/);
  await assert.rejects(registry.registerWorker('worker-b', 0), /capacity/);
});

test('renews heartbeat only for an enabled registered worker', async () => {
  const registry = createWorkerRegistry(fakePool());
  assert.equal(await registry.heartbeatWorker('worker-a'), true);
});

test('claims an account with a fencing token and releases the DB client', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  const result = await registry.claimAssignment('123e4567-e89b-42d3-a456-426614174000');
  assert.equal(result.workerId, 'worker-a');
  assert.equal(result.fencingToken, '1');
  assert.ok(result.leaseExpiresAt);
  assert.ok(pool.calls.some(call => call.sql === 'RELEASE'));
});

test('rejects malformed account IDs and invalid lease configuration', async () => {
  assert.throws(() => createWorkerRegistry(fakePool(), { leaseMs: 1 }), /leaseMs/);
  const registry = createWorkerRegistry(fakePool());
  await assert.rejects(registry.claimAssignment('not-a-uuid'), /UUID/);
});
