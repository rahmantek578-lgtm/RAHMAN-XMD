'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { attachWorkerHttpRoutes } = require('./worker-http');

function fakeApp() {
  const routes = new Map();
  return { routes, post(path, ...handlers) { routes.set(path, handlers); } };
}

function response() {
  return {
    code: 200, body: null, headers: {},
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    set(name, value) { this.headers[name] = value; return this; }
  };
}

test('requires a valid signature and live assignment before starting a session', async () => {
  const app = fakeApp();
  const calls = [];
  attachWorkerHttpRoutes(app, {
    workerId: 'worker-a',
    control: { verify(method, path, body) { calls.push(['verify', method, path, body]); return true; } },
    registry: { async validateAssignment(userId, workerId, token) { calls.push(['validate', userId, workerId, token]); return true; } },
    startSession: async (identity, phone) => { calls.push(['start', identity.userId, phone]); return { pairingCode: 'AB12CD34' }; },
    stopSession: async () => {}
  });
  const handlers = app.routes.get('/internal/session/pair');
  const req = { method: 'POST', path: '/internal/session/pair', headers: {}, body: { userId: 'account-1', workerId: 'worker-a', fencingToken: '7', phone: '937000000' } };
  const res = response();
  await handlers[0](req, res, async () => handlers[1](req, res));
  assert.equal(res.code, 200);
  assert.equal(res.body.pairingCode, 'AB12CD34');
  assert.ok(calls.some(call => call[0] === 'validate' && call[3] === '7'));
});


test('routes group listing and group setting changes through authenticated account identity', async () => {
  const app = fakeApp();
  const calls = [];
  attachWorkerHttpRoutes(app, {
    workerId: 'worker-a',
    control: { verify() { return true; } },
    registry: { async validateAssignment() { return true; } },
    startSession: async () => ({}),
    stopSession: async () => {},
    listGroups: async identity => ({ groups: [{ ownerId: identity.userId, jid: '123-456@g.us' }] }),
    setGroupAds: async (identity, jid, enabled) => {
      calls.push([identity.userId, jid, enabled]);
      return { jid, autoAds: enabled };
    }
  });
  const groupsHandlers = app.routes.get('/internal/session/groups');
  const baseBody = { userId: 'account-8', workerId: 'worker-a', fencingToken: '5' };
  const groupsRes = response();
  await groupsHandlers[0]({ method: 'POST', path: '/internal/session/groups', headers: {}, body: baseBody }, groupsRes,
    async () => groupsHandlers[1]({ method: 'POST', path: '/internal/session/groups', headers: {}, body: baseBody }, groupsRes));
  assert.equal(groupsRes.body.groups[0].ownerId, 'account-8');

  const adsHandlers = app.routes.get('/internal/session/ads-group');
  const adsBody = { ...baseBody, jid: '123-456@g.us', enabled: true };
  const adsRes = response();
  await adsHandlers[0]({ method: 'POST', path: '/internal/session/ads-group', headers: {}, body: adsBody }, adsRes,
    async () => adsHandlers[1]({ method: 'POST', path: '/internal/session/ads-group', headers: {}, body: adsBody }, adsRes));
  assert.equal(adsRes.body.autoAds, true);
  assert.deepEqual(calls[0], ['account-8', '123-456@g.us', true]);
});

test('rejects a forged signature or stale lease before calling socket handlers', async () => {
  const app = fakeApp();
  let started = false;
  attachWorkerHttpRoutes(app, {
    workerId: 'worker-a',
    control: { verify() { return false; } },
    registry: { async validateAssignment() { throw new Error('must not run'); } },
    startSession: async () => { started = true; },
    stopSession: async () => {}
  });
  const handlers = app.routes.get('/internal/session/pair');
  const req = { method: 'POST', path: '/internal/session/pair', headers: {}, body: { userId: 'account-1', workerId: 'worker-a', fencingToken: '7', phone: '937000000' } };
  const res = response();
  await handlers[0](req, res, async () => handlers[1](req, res));
  assert.equal(res.code, 401);
  assert.equal(started, false);
});

test('rejects stale assignment even when the signature is valid', async () => {
  const app = fakeApp();
  let started = false;
  attachWorkerHttpRoutes(app, {
    workerId: 'worker-a',
    control: { verify() { return true; } },
    registry: { async validateAssignment() { return false; } },
    startSession: async () => { started = true; },
    stopSession: async () => {}
  });
  const handlers = app.routes.get('/internal/session/pair');
  const req = { method: 'POST', path: '/internal/session/pair', headers: {}, body: { userId: 'account-1', workerId: 'worker-a', fencingToken: '7', phone: '937000000' } };
  const res = response();
  await handlers[0](req, res, async () => handlers[1](req, res));
  assert.equal(res.code, 409);
  assert.equal(started, false);
});
