'use strict';

function createWorkerRouter(options = {}) {
  const registry = options.registry;
  const control = options.control;
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs === undefined ? 20000 : Number(options.timeoutMs);
  if (!registry || typeof registry.claimAssignment !== 'function' ||
      typeof registry.releaseAssignment !== 'function') throw new TypeError('A worker registry is required.');
  if (!control || typeof control.createHeaders !== 'function') throw new TypeError('Worker request authentication is required.');
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new RangeError('Invalid worker request timeout.');

  async function dispatch(userId, action, payload = {}) {
    if (!['pair', 'disconnect', 'status', 'groups', 'ads-group'].includes(action)) throw new Error('Unsupported worker action.');
    const assignment = await registry.claimAssignment(userId);
    if (!assignment) throw new Error('No available session worker has capacity.');
    if (!assignment.internalUrl) throw new Error('The assigned worker has no private endpoint.');
    const body = {
      ...payload,
      userId,
      workerId: assignment.workerId,
      fencingToken: assignment.fencingToken
    };
    const path = '/internal/session/' + action;
    const headers = {
      'content-type': 'application/json',
      ...control.createHeaders('POST', path, body)
    };
    const response = await fetchImpl(assignment.internalUrl + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
    let result = {};
    try { result = await response.json(); } catch (_) {}
    if (!response.ok) {
      const error = new Error(result.message || 'Session worker request failed.');
      error.status = response.status;
      throw error;
    }
    return { assignment, result };
  }

  return { dispatch };
}

module.exports = { createWorkerRouter };
