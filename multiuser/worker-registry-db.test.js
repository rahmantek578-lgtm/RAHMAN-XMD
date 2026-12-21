'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkerRegistry, DEFAULT_LEASE_MS } = require('./worker-registry-db');

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';

function fakePool() {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT a.worker_id')) return { rowCount: 0, rows: [] };
      if (sql.startsWith('SELECT w.worker_id')) return { rowCount: 1, rows: [{ worker_id: 'worker-a', capacity: 10, internal_url: 'http://worker-a:10000', active_count: 0 }] };
      if (sql.startsWith('INSERT INTO rahman_session_assignments')) return { rowCount: 1, rows: [{ worker_id: 'worker-a', fencing_token: '1', lease_expires_at: new Date(Date.now() + DEFAULT_LEASE_MS).toISOString() }] };
      return { rowCount: 0, rows: [] };
    },
    release() { calls.push({ sql: 'RELEASE' }); }
  };
  return {
    calls,
    async connect() { return client; },
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT 1 FROM rahman_session_assignments')) return { rowCount: 1, rows: [{ '?column?': 1 }] };
      if (sql.startsWith('SELECT a.user_id, a.worker_id')) return { rowCount: 1, rows: [{ user_id: USER_ID, worker_id: 'worker-a', internal_url: 'http://worker-a:10000', fencing_token: '3', lease_expires_at: new Date(Date.now() + DEFAULT_LEASE_MS).toISOString() }] };
      if (sql.startsWith('UPDATE rahman_session_workers SET heartbeat_at')) return { rowCount: 1, rows: [{ worker_id: 'worker-a' }] };
      if (sql.startsWith('UPDATE rahman_session_workers SET draining')) return { rowCount: 1, rows: [{ worker_id: 'worker-a' }] };
      if (sql.startsWith('UPDATE rahman_session_workers SET enabled')) return { rowCount: 1, rows: [{ worker_id: 'worker-a' }] };
      if (sql.startsWith('UPDATE rahman_session_assignments')) return { rowCount: 1, rows: [{ lease_expires_at: new Date(Date.now() + DEFAULT_LEASE_MS).toISOString() }] };
      if (sql.startsWith('DELETE FROM rahman_session_assignments')) return { rowCount: 1, rows: [{ user_id: USER_ID }] };
      return { rowCount: 1, rows: [] };
    }
  };
}

test('registers workers and validates their identifiers and capacity', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  await registry.registerWorker('worker-a', 25, 'http://worker-a:10000');
  assert.match(pool.calls[0].sql, /INSERT INTO rahman_session_workers/);
  await assert.rejects(registry.registerWorker('../bad', 5, 'http://worker-a:10000'), /Invalid worker ID/);
  await assert.rejects(registry.registerWorker('worker-b', 0, 'http://worker-a:10000'), /capacity/);
  await assert.rejects(registry.registerWorker('worker-b', 5, 'file:///etc/passwd'), /URL/);
});

test('renews heartbeat only for an enabled registered worker', async () => {
  const registry = createWorkerRegistry(fakePool());
  assert.equal(await registry.heartbeatWorker('worker-a'), true);
});

test('claims an account with a fencing token and releases the DB client', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  const result = await registry.claimAssignment(USER_ID);
  assert.equal(result.workerId, 'worker-a');
  assert.equal(result.internalUrl, 'http://worker-a:10000');
  assert.equal(result.fencingToken, '1');
  assert.ok(result.leaseExpiresAt);
  assert.ok(pool.calls.some(call => call.sql === 'RELEASE'));
});


test('validates and lists only current worker assignments', async () => {
  const registry = createWorkerRegistry(fakePool());
  assert.equal(await registry.validateAssignment(USER_ID, 'worker-a', '3'), true);
  const assignments = await registry.listWorkerAssignments('worker-a');
  assert.equal(assignments.length, 1);
  assert.equal(assignments[0].userId, USER_ID);
  assert.equal(assignments[0].internalUrl, 'http://worker-a:10000');
  await assert.rejects(registry.listWorkerAssignments('../bad'), /Invalid worker ID/);
});

test('renews only the matching live assignment and fencing token', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  const result = await registry.renewAssignment(USER_ID, 'worker-a', '7');
  assert.equal(result.workerId, 'worker-a');
  assert.equal(result.fencingToken, '7');
  const call = pool.calls.find(item => item.sql.startsWith('UPDATE rahman_session_assignments'));
  assert.match(call.sql, /a\.fencing_token = \$3::bigint/);
  assert.match(call.sql, /a\.lease_expires_at > NOW\(\)/);
  assert.match(call.sql, /w\.enabled = TRUE/);
});

test('releases only an assignment owned by the matching worker and token', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  assert.equal(await registry.releaseAssignment(USER_ID, 'worker-a', '9'), true);
  const call = pool.calls.find(item => item.sql.startsWith('DELETE FROM rahman_session_assignments'));
  assert.match(call.sql, /worker_id = \$2/);
  assert.match(call.sql, /fencing_token = \$3::bigint/);
});


test('marks a worker draining without disabling existing lease renewals', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  assert.equal(await registry.drainWorker('worker-a'), true);
  const call = pool.calls.find(item => item.sql.startsWith('UPDATE rahman_session_workers SET draining'));
  assert.match(call.sql, /draining = TRUE/);
  assert.doesNotMatch(call.sql, /enabled = FALSE/);
});

test('supports draining a worker by disabling new placements', async () => {
  const pool = fakePool();
  const registry = createWorkerRegistry(pool);
  assert.equal(await registry.disableWorker('worker-a'), true);
  assert.match(pool.calls[0].sql, /enabled = FALSE/);
  await assert.rejects(registry.disableWorker('../bad'), /Invalid worker ID/);
});

test('rejects malformed account IDs, worker IDs, tokens, and invalid lease configuration', async () => {
  assert.throws(() => createWorkerRegistry(fakePool(), { leaseMs: 1 }), /leaseMs/);
  const registry = createWorkerRegistry(fakePool());
  await assert.rejects(registry.claimAssignment('not-a-uuid'), /UUID/);
  await assert.rejects(registry.renewAssignment(USER_ID, '../bad', '1'), /Invalid worker ID/);
  await assert.rejects(registry.renewAssignment(USER_ID, 'worker-a', '0'), /fencing token/);
  await assert.rejects(registry.releaseAssignment(USER_ID, 'worker-a', 'nope'), /fencing token/);
});
