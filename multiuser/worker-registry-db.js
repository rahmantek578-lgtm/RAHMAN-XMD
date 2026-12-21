'use strict';

const DEFAULT_LEASE_MS = 30_000;
const ALLOCATION_LOCK = [782432, 190579];

function createWorkerRegistry(pool, options = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('A PostgreSQL pool is required.');
  const leaseMs = options.leaseMs === undefined ? DEFAULT_LEASE_MS : Number(options.leaseMs);
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 5_000 || leaseMs > 300_000) {
    throw new RangeError('leaseMs must be between 5000 and 300000.');
  }

  async function registerWorker(workerId, capacity, internalUrl) {
    if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) throw new TypeError('Invalid worker ID.');
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1000) throw new RangeError('Worker capacity must be between 1 and 1000.');
    let endpoint;
    try { endpoint = new URL(String(internalUrl || '')); } catch (_) { throw new TypeError('A valid worker internal URL is required.'); }
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new TypeError('Invalid worker internal URL.');
    await pool.query(
      'INSERT INTO rahman_session_workers (worker_id, capacity, internal_url, enabled, draining, heartbeat_at, updated_at) VALUES ($1, $2, $3, TRUE, FALSE, NOW(), NOW()) ' +
      'ON CONFLICT (worker_id) DO UPDATE SET capacity = EXCLUDED.capacity, internal_url = EXCLUDED.internal_url, enabled = TRUE, draining = FALSE, heartbeat_at = NOW(), updated_at = NOW()',
      [workerId, capacity, endpoint.toString().replace(/\/$/, '')]
    );
  }

  async function heartbeatWorker(workerId) {
    const result = await pool.query(
      'UPDATE rahman_session_workers SET heartbeat_at = NOW(), updated_at = NOW() WHERE worker_id = $1 AND enabled = TRUE RETURNING worker_id',
      [workerId]
    );
    return result.rowCount === 1;
  }

  async function claimAssignment(userId) {
    if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
      throw new TypeError('A valid account UUID is required.');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize placement decisions so concurrent claims cannot overbook a worker.
      await client.query('SELECT pg_advisory_xact_lock($1, $2)', ALLOCATION_LOCK);
      const existing = await client.query(
        'SELECT a.worker_id, a.lease_expires_at, a.fencing_token, w.heartbeat_at, w.enabled, w.internal_url ' +
        'FROM rahman_session_assignments a JOIN rahman_session_workers w ON w.worker_id = a.worker_id ' +
        'WHERE a.user_id = $1 FOR UPDATE OF a',
        [userId]
      );
      if (existing.rowCount) {
        const row = existing.rows[0];
        const leaseValid = new Date(row.lease_expires_at).getTime() > Date.now();
        const heartbeatFresh = Date.now() - new Date(row.heartbeat_at).getTime() <= leaseMs;
        if (row.enabled && leaseValid && heartbeatFresh) {
          await client.query('COMMIT');
          return { userId, workerId: row.worker_id, internalUrl: row.internal_url, fencingToken: String(row.fencing_token), leaseExpiresAt: new Date(row.lease_expires_at).toISOString() };
        }
      }

      const selected = await client.query(
        'SELECT w.worker_id, w.capacity, w.internal_url, ' +
        '(SELECT COUNT(*)::int FROM rahman_session_assignments a ' +
        ' WHERE a.worker_id = w.worker_id AND a.lease_expires_at > NOW()) AS active_count ' +
        'FROM rahman_session_workers w ' +
        'WHERE w.enabled = TRUE AND w.draining = FALSE AND w.heartbeat_at > NOW() - ($1::bigint * INTERVAL \'1 millisecond\') ' +
        'AND (SELECT COUNT(*) FROM rahman_session_assignments a ' +
        '     WHERE a.worker_id = w.worker_id AND a.lease_expires_at > NOW()) < w.capacity ' +
        'ORDER BY (SELECT COUNT(*)::numeric FROM rahman_session_assignments a ' +
        '          WHERE a.worker_id = w.worker_id AND a.lease_expires_at > NOW()) / w.capacity, ' +
        'active_count, w.worker_id LIMIT 1 FOR UPDATE OF w SKIP LOCKED',
        [leaseMs]
      );
      if (!selected.rowCount) {
        await client.query('COMMIT');
        return null;
      }
      const workerId = selected.rows[0].worker_id;
      const assigned = await client.query(
        'INSERT INTO rahman_session_assignments (user_id, worker_id, lease_expires_at, fencing_token, updated_at) ' +
        'VALUES ($1, $2, NOW() + ($3::bigint * INTERVAL \'1 millisecond\'), 1, NOW()) ' +
        'ON CONFLICT (user_id) DO UPDATE SET worker_id = EXCLUDED.worker_id, ' +
        'lease_expires_at = EXCLUDED.lease_expires_at, fencing_token = rahman_session_assignments.fencing_token + 1, updated_at = NOW() ' +
        'RETURNING worker_id, fencing_token, lease_expires_at',
        [userId, workerId, leaseMs]
      );
      await client.query('COMMIT');
      const row = assigned.rows[0];
      return { userId, workerId: row.worker_id, internalUrl: selected.rows[0].internal_url, fencingToken: String(row.fencing_token), leaseExpiresAt: new Date(row.lease_expires_at).toISOString() };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw error;
    } finally {
      client.release();
    }
  }

  function validateAssignmentIdentity(userId, workerId, fencingToken) {
    if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
      throw new TypeError('A valid account UUID is required.');
    }
    if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) throw new TypeError('Invalid worker ID.');
    const token = String(fencingToken);
    if (!/^[1-9][0-9]{0,18}$/.test(token)) throw new TypeError('Invalid fencing token.');
    return token;
  }

  async function listWorkerAssignments(workerId) {
    if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) throw new TypeError('Invalid worker ID.');
    const result = await pool.query(
      'SELECT a.user_id, a.worker_id, a.fencing_token, a.lease_expires_at, w.internal_url ' +
      'FROM rahman_session_assignments a JOIN rahman_session_workers w ON w.worker_id = a.worker_id ' +
      'WHERE a.worker_id = $1 AND a.lease_expires_at > NOW() AND w.enabled = TRUE ' +
      'ORDER BY a.updated_at ASC',
      [workerId]
    );
    return result.rows.map(row => ({
      userId: row.user_id,
      workerId: row.worker_id,
      internalUrl: row.internal_url,
      fencingToken: String(row.fencing_token),
      leaseExpiresAt: new Date(row.lease_expires_at).toISOString()
    }));
  }

  async function validateAssignment(userId, workerId, fencingToken) {
    const token = validateAssignmentIdentity(userId, workerId, fencingToken);
    const result = await pool.query(
      'SELECT 1 FROM rahman_session_assignments a JOIN rahman_session_workers w ON w.worker_id = a.worker_id ' +
      'WHERE a.user_id = $1 AND a.worker_id = $2 AND a.fencing_token = $3::bigint ' +
      'AND a.lease_expires_at > NOW() AND w.enabled = TRUE ' +
      'AND w.heartbeat_at > NOW() - ($4::bigint * INTERVAL \'1 millisecond\')',
      [userId, workerId, token, leaseMs]
    );
    return result.rowCount === 1;
  }

  async function renewAssignment(userId, workerId, fencingToken) {
    const token = validateAssignmentIdentity(userId, workerId, fencingToken);
    const result = await pool.query(
      'UPDATE rahman_session_assignments a SET lease_expires_at = NOW() + ($4::bigint * INTERVAL \'1 millisecond\'), updated_at = NOW() ' +
      'WHERE a.user_id = $1 AND a.worker_id = $2 AND a.fencing_token = $3::bigint AND a.lease_expires_at > NOW() ' +
      'AND EXISTS (SELECT 1 FROM rahman_session_workers w WHERE w.worker_id = a.worker_id AND w.enabled = TRUE ' +
      'AND w.heartbeat_at > NOW() - ($4::bigint * INTERVAL \'1 millisecond\')) ' +
      'RETURNING a.lease_expires_at',
      [userId, workerId, token, leaseMs]
    );
    if (!result.rowCount) return null;
    return { userId, workerId, fencingToken: token, leaseExpiresAt: new Date(result.rows[0].lease_expires_at).toISOString() };
  }

  async function releaseAssignment(userId, workerId, fencingToken) {
    const token = validateAssignmentIdentity(userId, workerId, fencingToken);
    const result = await pool.query(
      'DELETE FROM rahman_session_assignments WHERE user_id = $1 AND worker_id = $2 AND fencing_token = $3::bigint RETURNING user_id',
      [userId, workerId, token]
    );
    return result.rowCount === 1;
  }

  async function drainWorker(workerId) {
    if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) throw new TypeError('Invalid worker ID.');
    const result = await pool.query(
      'UPDATE rahman_session_workers SET draining = TRUE, updated_at = NOW() WHERE worker_id = $1 AND enabled = TRUE RETURNING worker_id',
      [workerId]
    );
    return result.rowCount === 1;
  }

  async function disableWorker(workerId) {
    if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) throw new TypeError('Invalid worker ID.');
    const result = await pool.query(
      'UPDATE rahman_session_workers SET enabled = FALSE, draining = TRUE, updated_at = NOW() WHERE worker_id = $1 RETURNING worker_id',
      [workerId]
    );
    return result.rowCount === 1;
  }

  return { registerWorker, heartbeatWorker, claimAssignment, listWorkerAssignments, validateAssignment, renewAssignment, releaseAssignment, drainWorker, disableWorker };
}

module.exports = { createWorkerRegistry, DEFAULT_LEASE_MS };
