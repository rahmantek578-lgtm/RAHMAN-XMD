'use strict';

function createWorkerRuntime(options = {}) {
  const registry = options.registry;
  const workerId = options.workerId;
  const capacity = options.capacity;
  const internalUrl = options.internalUrl;
  const heartbeatEveryMs = options.heartbeatEveryMs === undefined ? 5000 : Number(options.heartbeatEveryMs);
  const renewEveryMs = options.renewEveryMs === undefined ? 10000 : Number(options.renewEveryMs);
  const onLeaseLost = typeof options.onLeaseLost === 'function' ? options.onLeaseLost : async () => {};
  const onError = typeof options.onError === 'function' ? options.onError : () => {};

  if (!registry || typeof registry.registerWorker !== 'function' ||
      typeof registry.heartbeatWorker !== 'function' ||
      typeof registry.claimAssignment !== 'function' ||
      typeof registry.listWorkerAssignments !== 'function' ||
      typeof registry.validateAssignment !== 'function' ||
      typeof registry.renewAssignment !== 'function' ||
      typeof registry.releaseAssignment !== 'function' ||
      typeof registry.drainWorker !== 'function' ||
      typeof registry.disableWorker !== 'function') {
    throw new TypeError('A complete worker registry is required.');
  }
  if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) {
    throw new TypeError('Invalid worker ID.');
  }
  let endpoint;
  try { endpoint = new URL(String(internalUrl || '')); } catch (_) { throw new TypeError('A worker internal URL is required.'); }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new TypeError('Invalid worker internal URL.');
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1000) {
    throw new RangeError('Worker capacity must be between 1 and 1000.');
  }
  if (!Number.isSafeInteger(heartbeatEveryMs) || heartbeatEveryMs < 1000 ||
      !Number.isSafeInteger(renewEveryMs) || renewEveryMs < 1000) {
    throw new RangeError('Worker intervals must be at least 1000ms.');
  }

  const assignments = new Map();
  let started = false;
  let draining = false;
  let heartbeatTimer = null;
  let renewTimer = null;
  let heartbeatBusy = false;
  let renewBusy = false;

  async function heartbeat() {
    if (!started || heartbeatBusy) return false;
    heartbeatBusy = true;
    try {
      const alive = await registry.heartbeatWorker(workerId);
      if (!alive) throw new Error('Worker heartbeat was rejected; the worker is no longer enabled.');
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      heartbeatBusy = false;
    }
  }

  async function renewAll() {
    if (!started || renewBusy) return;
    renewBusy = true;
    try {
      for (const [userId, assignment] of [...assignments]) {
        try {
          const renewed = await registry.renewAssignment(userId, workerId, assignment.fencingToken);
          if (!renewed) {
            assignments.delete(userId);
            await onLeaseLost({ ...assignment, userId, workerId });
          } else {
            assignments.set(userId, renewed);
          }
        } catch (error) {
          onError(error);
        }
      }
    } finally {
      renewBusy = false;
    }
  }

  async function start() {
    if (started) return;
    await registry.registerWorker(workerId, capacity, endpoint.toString().replace(/\/$/, ''));
    const alive = await registry.heartbeatWorker(workerId);
    if (!alive) throw new Error('Worker could not establish its initial heartbeat.');
    started = true;
    draining = false;
    heartbeatTimer = setInterval(() => { void heartbeat(); }, heartbeatEveryMs);
    renewTimer = setInterval(() => { void renewAll(); }, renewEveryMs);
    if (heartbeatTimer.unref) heartbeatTimer.unref();
    if (renewTimer.unref) renewTimer.unref();
  }

  async function restore() {
    if (!started) throw new Error('Worker runtime has not started.');
    const active = await registry.listWorkerAssignments(workerId);
    for (const assignment of active) {
      if (assignment.workerId !== workerId || !assignment.fencingToken) continue;
      assignments.set(assignment.userId, assignment);
    }
    return [...assignments.values()].map(item => ({ ...item }));
  }

  async function adopt(assignment) {
    if (!started) throw new Error('Worker runtime has not started.');
    if (!assignment || assignment.workerId !== workerId ||
        typeof assignment.userId !== 'string' || !assignment.fencingToken) {
      throw new Error('Invalid worker assignment.');
    }
    const valid = await registry.validateAssignment(assignment.userId, workerId, assignment.fencingToken);
    if (!valid) throw new Error('Worker assignment is no longer valid.');
    assignments.set(assignment.userId, assignment);
    return { ...assignment };
  }

  async function claim(userId) {
    if (!started) throw new Error('Worker runtime has not started.');
    if (draining) throw new Error('Worker is draining and cannot accept new accounts.');
    const assignment = await registry.claimAssignment(userId);
    if (!assignment) return null;
    if (assignment.workerId !== workerId) {
      throw new Error('Assignment was placed on a different worker.');
    }
    assignments.set(userId, assignment);
    return assignment;
  }

  async function release(userId) {
    const assignment = assignments.get(userId);
    if (!assignment) return false;
    const released = await registry.releaseAssignment(userId, workerId, assignment.fencingToken);
    assignments.delete(userId);
    return released;
  }

  async function drain() {
    if (!started) throw new Error('Worker runtime has not started.');
    if (!draining) {
      draining = true;
      await registry.drainWorker(workerId);
    }
    return [...assignments.values()].map(item => ({ ...item }));
  }

  async function stop(options = {}) {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (renewTimer) clearInterval(renewTimer);
    heartbeatTimer = null;
    renewTimer = null;
    if (options.releaseAssignments === true) {
      for (const userId of [...assignments.keys()]) await release(userId);
    }
    if (assignments.size === 0) await registry.disableWorker(workerId);
    started = false;
  }

  return {
    start,
    claim,
    restore,
    adopt,
    renewAll,
    release,
    drain,
    stop,
    get started() { return started; },
    get draining() { return draining; },
    get assignments() { return [...assignments.values()].map(item => ({ ...item })); }
  };
}

module.exports = { createWorkerRuntime };
