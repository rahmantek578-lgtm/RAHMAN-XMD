'use strict';

const crypto = require('node:crypto');
const express = require('express');
const pino = require('pino');
const {
  default: makeWASocket,
  initAuthCreds,
  DisconnectReason,
  jidNormalizedUser
} = require('@whiskeysockets/baileys');
const store = require('./store');
const commands = require('./commands');
const { createWorkerRegistry } = require('./worker-registry-db');
const { createWorkerRuntime } = require('./worker-runtime');
const { createWorkerControl } = require('./worker-control');
const { attachWorkerHttpRoutes } = require('./worker-http');

const PORT = Number(process.env.PORT || 10000);
const WORKER_ID = String(process.env.WORKER_ID || '');
const WORKER_CAPACITY = Number.parseInt(process.env.WORKER_CAPACITY || '50', 10);
const WORKER_INTERNAL_URL = String(process.env.WORKER_INTERNAL_URL || '');
const WORKER_SHARED_SECRET = String(process.env.WORKER_SHARED_SECRET || '');
const logger = pino({ level: 'silent' });
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
const sockets = new Map();
const retryTimers = new Map();
const startingSessions = new Set();
let recoveryTimer = null;
let shuttingDown = false;

if (!WORKER_ID || !WORKER_INTERNAL_URL || Buffer.byteLength(WORKER_SHARED_SECRET, 'utf8') < 32) {
  throw new Error('WORKER_ID, WORKER_INTERNAL_URL, and a 32+ byte WORKER_SHARED_SECRET are required.');
}

const registry = createWorkerRegistry(store.pool);
const control = createWorkerControl(WORKER_SHARED_SECRET);
let runtime;

async function stopSocket(userId, logout = false) {
  const entry = sockets.get(userId);
  if (entry) {
    sockets.delete(userId);
    try {
      if (logout) await entry.socket.logout();
      else entry.socket.end(undefined);
    } catch (_) {}
  }
  const timer = retryTimers.get(userId);
  if (timer) clearTimeout(timer);
  retryTimers.delete(userId);
}

async function startSocket(identity, phone, requestPairing) {
  const userId = identity.userId;
  if (startingSessions.has(userId)) throw new Error('A socket startup is already in progress for this account.');
  startingSessions.add(userId);
  try {
  const ownsLease = () => registry.validateAssignment(userId, WORKER_ID, identity.fencingToken);
  if (!(await ownsLease())) throw new Error('Account assignment expired before socket startup.');
  await runtime.adopt(identity);
  await stopSocket(userId, false);
  if (requestPairing) {
    if (!(await ownsLease())) throw new Error('Account assignment expired before fresh pairing.');
    await store.clearAuth(userId);
  }
  const auth = await store.makeAuthState(userId, initAuthCreds, ownsLease);
  const user = await store.getUser(userId);
  if (!user) throw new Error('Session not found.');
  if (phone) await store.updateUser(userId, { phone, status: 'connecting' });

  const socket = makeWASocket({
    auth: auth.state,
    logger,
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    emitOwnEvents: true,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000
  });
  sockets.set(userId, { socket, fencingToken: identity.fencingToken });
  commands.attach(socket, store, userId);

  socket.ev.on('creds.update', async () => {
    try { await auth.saveCreds(); }
    catch (error) { console.error('Fenced credential save failed:', error.message); }
  });

  socket.ev.on('connection.update', async update => {
    try {
      if (update.connection === 'open') {
        if (!(await ownsLease())) return stopSocket(userId, false);
        await store.updateUser(userId, { status: 'connected' });
        console.log('Worker session connected:', userId);
      } else if (update.connection === 'connecting') {
        await store.updateUser(userId, { status: 'connecting' });
      } else if (update.connection === 'close') {
        if (sockets.get(userId)?.socket === socket) sockets.delete(userId);
        const code = update.lastDisconnect?.error?.output?.statusCode;
        const reason = String(update.lastDisconnect?.error?.message || update.lastDisconnect?.error || 'unknown');
        const conflict = /conflict/i.test(reason);
        const explicitLogout = /logged out|device (was )?removed|session replaced/i.test(reason);
        const loggedOut = (code === 401 && !conflict) ||
          (code === DisconnectReason.loggedOut && explicitLogout && !conflict);
        await store.updateUser(userId, { status: loggedOut ? 'disconnected' : 'connecting' });
        if (!loggedOut && !shuttingDown && await ownsLease()) {
          const delay = conflict ? 15000 : (code === 401 ? 30000 : (code === 515 ? 1200 : 8000));
          const timer = setTimeout(() => {
            startSocket(identity, null, false).catch(error => console.error('Worker reconnect failed:', error.message));
          }, delay);
          retryTimers.set(userId, timer);
        }
      }
    } catch (error) {
      console.error('Worker connection update failed:', error.message);
    }
  });

  if (requestPairing && !auth.state.creds.registered) {
    const validPhone = typeof user.phone === 'string' && /^\d{8,15}$/.test(user.phone);
    if (!validPhone) throw new Error('Invalid phone number.');
    return await new Promise((resolve, reject) => {
      let settled = false;
      let pairingRequested = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.ev.off('connection.update', onReady);
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error('Timed out waiting for WhatsApp pairing readiness.')), 30000);
      const onReady = async update => {
        if (update.connection === 'close') return finish(new Error('WhatsApp closed before pairing was ready.'));
        if (pairingRequested || !update.qr) return;
        pairingRequested = true;
        try {
          if (!(await ownsLease())) throw new Error('Account assignment expired during pairing.');
          const code = String(await socket.requestPairingCode(user.phone)).toUpperCase();
          if (!/^[1-9A-HJKMNP-TV-Z]{8}$/.test(code)) throw new Error('WhatsApp returned an invalid pairing code.');
          finish(null, code);
        } catch (error) { finish(error); }
      };
      socket.ev.on('connection.update', onReady);
    });
  }
  return null;
  } finally {
    startingSessions.delete(userId);
  }
}

async function stopSession(identity, logout) {
  const valid = await registry.validateAssignment(identity.userId, WORKER_ID, identity.fencingToken);
  if (!valid) throw new Error('Account assignment changed; refusing to disconnect another worker session.');
  await runtime.adopt(identity);
  await stopSocket(identity.userId, Boolean(logout));
  if (logout) {
    await store.clearAuth(identity.userId);
    await store.updateUser(identity.userId, { status: 'disconnected' });
  } else {
    await store.updateUser(identity.userId, { status: 'connecting' });
  }
  await runtime.release(identity.userId);
}

async function listGroupsForAccount(identity) {
  if (!(await registry.validateAssignment(identity.userId, WORKER_ID, identity.fencingToken))) throw new Error('Account assignment changed.');
  const entry = sockets.get(identity.userId);
  if (!entry || !entry.socket || !entry.socket.user) return { groups: [] };
  const socket = entry.socket;
  const groups = await socket.groupFetchAllParticipating();
  const botJid = jidNormalizedUser(socket.user.id);
  const user = await store.getUser(identity.userId);
  const phone = String(user && user.phone || '');
  const accountLabel = phone ? phone.slice(0, 3) + '••••' + phone.slice(-2) : 'Connected account';
  const result = [];
  for (const [jid, group] of Object.entries(groups || {})) {
    if (!jid.endsWith('@g.us')) continue;
    const settings = await store.getGroupSettings(identity.userId, jid);
    let botIsAdmin = false;
    try {
      const metadata = await socket.groupMetadata(jid);
      const bot = (metadata.participants || []).find(participant =>
        jidNormalizedUser(participant.id || participant.jid) === botJid);
      botIsAdmin = Boolean(bot && (bot.admin === 'admin' || bot.admin === 'superadmin'));
    } catch (_) {}
    result.push({
      ownerId: identity.userId,
      accountLabel,
      jid,
      name: String(group.subject || jid).slice(0, 100),
      botIsAdmin,
      autoAds: Boolean(settings.autoAds)
    });
  }
  return { groups: result };
}

async function updateGroupAds(identity, jid, enabled) {
  if (!(await registry.validateAssignment(identity.userId, WORKER_ID, identity.fencingToken))) throw new Error('Account assignment changed.');
  const entry = sockets.get(identity.userId);
  if (!entry || !entry.socket || !entry.socket.user) throw new Error('Selected WhatsApp account is not connected.');
  const socket = entry.socket;
  const groups = await socket.groupFetchAllParticipating();
  if (!Object.prototype.hasOwnProperty.call(groups || {}, jid)) throw new Error('Group not found in this WhatsApp account.');
  const metadata = await socket.groupMetadata(jid);
  const botJid = jidNormalizedUser(socket.user.id);
  const bot = (metadata.participants || []).find(participant =>
    jidNormalizedUser(participant.id || participant.jid) === botJid);
  if (!bot || (bot.admin !== 'admin' && bot.admin !== 'superadmin')) throw new Error('RAHMAN-XMD must be a group admin.');
  const settings = await store.getGroupSettings(identity.userId, jid);
  settings.autoAds = enabled;
  await store.setGroupSettings(identity.userId, jid, settings);
  return { jid, autoAds: enabled };
}

async function recoverSessions() {
  if (shuttingDown) return;
  try {
    const ids = await store.listRestorableUsers();
    for (const userId of ids) {
      if (sockets.has(userId) || startingSessions.has(userId)) continue;
      try {
        const assignment = await registry.claimAssignment(userId);
        if (!assignment || assignment.workerId !== WORKER_ID) continue;
        await runtime.adopt(assignment);
        await startSocket(assignment, null, false);
      } catch (error) {
        console.error('Worker session recovery failed:', userId, error.message);
      }
    }
  } catch (error) {
    console.error('Worker recovery scan failed:', error.message);
  }
}

async function waitForLegacyManagerExit() {
  while (!shuttingDown && await store.isLegacySessionManagerActive()) {
    console.log('Waiting for the previous single-instance WhatsApp manager to release its lock.');
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

async function main() {
  await store.initStore();
  runtime = createWorkerRuntime({
    registry,
    workerId: WORKER_ID,
    capacity: WORKER_CAPACITY,
    internalUrl: WORKER_INTERNAL_URL,
    onLeaseLost: async assignment => {
      console.warn('Worker lease lost; stopping socket:', assignment.userId);
      await stopSocket(assignment.userId, false);
    },
    onError: error => console.error('Worker runtime error:', error.message)
  });
  await runtime.start();
  attachWorkerHttpRoutes(app, {
    control,
    registry,
    workerId: WORKER_ID,
    startSession: async (identity, phone) => ({ pairingCode: await startSocket(identity, phone, true) }),
    stopSession,
    getSessionStatus: async identity => {
      if (!(await registry.validateAssignment(identity.userId, WORKER_ID, identity.fencingToken))) {
        throw new Error('Account assignment changed.');
      }
      const user = await store.getUser(identity.userId);
      return { status: user ? user.status : 'new' };
    },
    listGroups: listGroupsForAccount,
    setGroupAds: updateGroupAds
  });
  app.get('/health', (_req, res) => res.json({
    ok: true,
    service: 'RAHMAN-XMD session worker',
    workerId: WORKER_ID,
    activeSessions: sockets.size,
    capacity: WORKER_CAPACITY
  }));
  app.listen(PORT, '0.0.0.0', () => console.log('RAHMAN-XMD worker listening on ' + PORT));
  await waitForLegacyManagerExit();
  await recoverSessions();
  recoveryTimer = setInterval(() => { void recoverSessions(); }, 15000);
  if (recoveryTimer.unref) recoveryTimer.unref();
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (recoveryTimer) clearInterval(recoveryTimer);
  for (const timer of retryTimers.values()) clearTimeout(timer);
  retryTimers.clear();
  for (const userId of [...sockets.keys()]) await stopSocket(userId, false);
  await runtime?.stop();
  await store.pool.end();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
main().catch(error => {
  console.error('Session worker startup failed:', error.message);
  process.exit(1);
});
