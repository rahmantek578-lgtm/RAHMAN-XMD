'use strict';

/**
 * Pure worker-placement primitives for the staged multi-worker migration.
 * This module is intentionally not wired into the live socket lifecycle yet.
 * A worker is eligible only while its heartbeat lease is fresh and it has
 * capacity. Placement is deterministic to avoid unnecessary account churn.
 */
const DEFAULT_LEASE_MS = 30_000;

function normalizeWorker(worker, now, leaseMs = DEFAULT_LEASE_MS) {
  if (!worker || typeof worker.id !== 'string' || !worker.id.trim()) return null;
  const capacity = Number(worker.capacity);
  const activeSessions = Number(worker.activeSessions);
  const heartbeatAt = Number(worker.heartbeatAt);
  if (!Number.isSafeInteger(capacity) || capacity < 1) return null;
  if (!Number.isSafeInteger(activeSessions) || activeSessions < 0) return null;
  if (!Number.isFinite(heartbeatAt) || heartbeatAt > now || now - heartbeatAt > leaseMs) return null;
  if (activeSessions >= capacity) return null;
  return { id: worker.id, capacity, activeSessions, heartbeatAt };
}

function chooseWorker(workers, options = {}) {
  if (!Array.isArray(workers)) throw new TypeError('workers must be an array');
  const now = options.now === undefined ? Date.now() : Number(options.now);
  const leaseMs = options.leaseMs === undefined ? DEFAULT_LEASE_MS : Number(options.leaseMs);
  if (!Number.isFinite(now) || !Number.isFinite(leaseMs) || leaseMs <= 0) {
    throw new TypeError('now and leaseMs must be valid positive time values');
  }

  const eligible = workers
    .map(worker => normalizeWorker(worker, now, leaseMs))
    .filter(Boolean)
    .sort((a, b) => {
      const loadA = a.activeSessions / a.capacity;
      const loadB = b.activeSessions / b.capacity;
      return loadA - loadB || a.activeSessions - b.activeSessions || a.id.localeCompare(b.id);
    });

  return eligible.length ? eligible[0].id : null;
}

module.exports = { DEFAULT_LEASE_MS, chooseWorker };
