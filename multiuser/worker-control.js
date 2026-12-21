'use strict';

const crypto = require('node:crypto');

function createWorkerControl(secret, options = {}) {
  const key = String(secret || '');
  if (Buffer.byteLength(key, 'utf8') < 32) {
    throw new Error('WORKER_SHARED_SECRET must contain at least 32 bytes.');
  }
  const clock = typeof options.now === 'function' ? options.now : Date.now;
  const windowMs = options.windowMs === undefined ? 30000 : Number(options.windowMs);
  if (!Number.isSafeInteger(windowMs) || windowMs < 5000 || windowMs > 120000) {
    throw new RangeError('Worker request window must be between 5000 and 120000ms.');
  }
  const usedNonces = new Map();

  function bodyHash(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload === undefined ? null : payload)).digest('hex');
  }

  function canonical(method, path, timestamp, nonce, payload) {
    if (typeof method !== 'string' || !/^[A-Z]{3,10}$/.test(method)) throw new TypeError('Invalid worker HTTP method.');
    if (typeof path !== 'string' || !path.startsWith('/') || path.length > 300 || path.includes('\n')) throw new TypeError('Invalid worker request path.');
    if (typeof nonce !== 'string' || !/^[a-f0-9]{32,64}$/.test(nonce)) throw new TypeError('Invalid worker request nonce.');
    return [method, path, String(timestamp), nonce, bodyHash(payload)].join('\n');
  }

  function signature(method, path, timestamp, nonce, payload) {
    return crypto.createHmac('sha256', key).update(canonical(method, path, timestamp, nonce, payload)).digest('hex');
  }

  function createHeaders(method, path, payload) {
    const timestamp = String(clock());
    const nonce = crypto.randomBytes(16).toString('hex');
    return {
      'x-rahman-worker-time': timestamp,
      'x-rahman-worker-nonce': nonce,
      'x-rahman-worker-signature': signature(method, path, timestamp, nonce, payload)
    };
  }

  function verify(method, path, payload, headers = {}) {
    const timestamp = String(headers['x-rahman-worker-time'] || '');
    const nonce = String(headers['x-rahman-worker-nonce'] || '');
    const supplied = String(headers['x-rahman-worker-signature'] || '');
    if (!/^\d{10,16}$/.test(timestamp) || !/^[a-f0-9]{32}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(supplied)) return false;
    const time = Number(timestamp);
    if (!Number.isSafeInteger(time) || Math.abs(clock() - time) > windowMs) return false;
    const expected = signature(method, path, timestamp, nonce, payload);
    const a = Buffer.from(supplied, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

    for (const [storedNonce, expiresAt] of usedNonces) {
      if (expiresAt <= clock()) usedNonces.delete(storedNonce);
    }
    if (usedNonces.has(nonce)) return false;
    usedNonces.set(nonce, time + windowMs);
    return true;
  }

  return { createHeaders, verify };
}

module.exports = { createWorkerControl };
