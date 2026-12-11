'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const pino = require('pino');
const { default: makeWASocket, initAuthCreds, DisconnectReason } = require('@whiskeysockets/baileys');
const store = require('./store');
const commands = require('./commands');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const COOKIE_NAME = 'rahman_uid';
const COOKIE_AGE = 30 * 24 * 60 * 60 * 1000;
const sockets = new Map();
const retryTimers = new Map();
const requestWindows = new Map();
let shuttingDown = false;
const logger = pino({ level: 'silent' });
const MAX_ACTIVE_SESSIONS = Math.max(1, Number(process.env.MAX_ACTIVE_SESSIONS || 5));
const OWNER_NUMBER = String(process.env.OWNER_NUMBER || '').replace(/\D/g, '');
function isOwnerBrowser(req) {
  if (!OWNER_NUMBER) return false;
  const entry = sockets.get(req.owner.id);
  const jid = entry && entry.socket && entry.socket.user && entry.socket.user.id;
  if (!jid) return false;
  const connectedNumber = String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
  return connectedNumber === OWNER_NUMBER;
}

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2kb' }));
app.use((req, res, next) => req.path === '/admin.html' ? res.sendStatus(404) : next());
app.use(express.static(path.join(__dirname, '..', 'gift'), { index: false }));

function sha(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function parseCookies(header) {
  const out = {};
  for (const part of (header || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) {
      try { out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim()); }
      catch (_) { /* Ignore malformed cookies. */ }
    }
  }
  return out;
}
function setOwnerCookie(res, token) {
  const parts = [COOKIE_NAME + '=' + encodeURIComponent(token), 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=' + Math.floor(COOKIE_AGE / 1000)];
  if (process.env.COOKIE_SECURE !== 'false') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
async function ownerSession(req, res, next) {
  try {
    let token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
      token = crypto.randomBytes(32).toString('hex');
      setOwnerCookie(res, token);
    }
    req.owner = await store.findOrCreateUser(sha(token), crypto.randomUUID());
    next();
  } catch (error) {
    console.error('Session initialization failed:', error.message);
    res.status(503).json({ message: 'Session service unavailable.' });
  }
}
function rateLimit(req, res, next) {
  const now = Date.now(), key = (req.owner && req.owner.id ? req.owner.id : req.ip) + ':' + req.path;
  const current = requestWindows.get(key) || { count: 0, reset: now + 600000 };
  if (now > current.reset) { current.count = 0; current.reset = now + 600000; }
  current.count++;
  requestWindows.set(key, current);
  if (current.count > 5) return res.status(429).json({ message: 'Too many requests. Try again later.' });
  next();
}
function validPhone(value) { return typeof value === 'string' && /^\d{8,15}$/.test(value); }

async function stopSocket(userId, logout) {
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
async function startSocket(userId, requestPairing) {
  await stopSocket(userId, false);
  const auth = await store.makeAuthState(userId, initAuthCreds);
  const state = auth.state;
  const user = await store.getUser(userId);
  if (!user) throw new Error('Session not found.');
  const socket = makeWASocket({
    auth: state, logger, printQRInTerminal: false, markOnlineOnConnect: false, emitOwnEvents: true,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    syncFullHistory: false, connectTimeoutMs: 60000, defaultQueryTimeoutMs: 60000
  });
  sockets.set(userId, { socket });
  commands.attach(socket, store, userId);
  socket.ev.on('creds.update', async () => {
    try { await auth.saveCreds(); }
    catch (error) { console.error('Encrypted auth save failed:', error.message); }
  });
  socket.ev.on('connection.update', async update => {
    try {
      if (update.connection === 'open') {
        await store.updateUser(userId, { status: 'connected' });
        console.log('WhatsApp session connected:', userId);
      } else if (update.connection === 'connecting') {
        await store.updateUser(userId, { status: 'connecting' });
        console.log('WhatsApp session connecting:', userId);
      } else if (update.connection === 'close') {
        const code = update.lastDisconnect && update.lastDisconnect.error &&
          update.lastDisconnect.error.output && update.lastDisconnect.error.output.statusCode;
        const reason = update.lastDisconnect && update.lastDisconnect.error
          ? String(update.lastDisconnect.error.message || update.lastDisconnect.error)
          : 'unknown';
        // WhatsApp uses 401 for both a real logout and a temporary multi-device
        // conflict during Render rolling deploys. A conflict is recoverable and
        // must not erase the saved session or exclude it from session restore.
        const conflict = /conflict/i.test(reason);
        const explicitLogout = /logged out|device (was )?removed|session replaced/i.test(reason);
        // Treat generic 401 "Connection Failure" as transient; only clear the
        // retained session when WhatsApp explicitly reports a logout/revocation.
        const loggedOut = code === DisconnectReason.loggedOut && explicitLogout && !conflict;
        const disconnectError = update.lastDisconnect && update.lastDisconnect.error;
        const output = disconnectError && disconnectError.output;
        console.warn('WhatsApp session closed:', userId, 'code:', code || 'unknown',
          'loggedOut:', loggedOut, 'conflict:', conflict, 'reason:', reason,
          'details:', output ? JSON.stringify({ statusCode: output.statusCode, payload: output.payload }) : 'none');
        await store.updateUser(userId, { status: loggedOut ? 'disconnected' : 'connecting' });
        sockets.delete(userId);
        if (!loggedOut && !shuttingDown) {
          const retryDelay = conflict ? 15000 : (code === 401 ? 30000 : (code === 515 ? 1200 : 8000));
          const timer = setTimeout(() => {
            startSocket(userId, false).catch(err => console.error('Reconnect failed:', err.message));
          }, retryDelay);
          retryTimers.set(userId, timer);
        }
      }
    } catch (error) {
      console.error('Connection state update failed for session:', userId, error.message);
    }
  });
  if (requestPairing && !state.creds.registered) {
    if (!validPhone(user.phone)) throw new Error('Invalid phone number.');
    // Baileys must finish its initial handshake before a pairing-code request.
    // Its connection.update event emits "qr" as the readiness signal even in
    // pairing-code mode; never request a code immediately after socket creation.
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
        if (update.connection === 'close') {
          return finish(new Error('WhatsApp connection closed before pairing was ready.'));
        }
        // Wait for Baileys' QR update: it signals that the pairing handshake
        // is ready, even when the user requested a phone-number pairing code.
        if (pairingRequested || !update.qr) return;
        pairingRequested = true;
        try {
          const code = String(await socket.requestPairingCode(user.phone)).toUpperCase();
          // Baileys pairing codes are 8-character Crockford-style codes, not
          // necessarily eight decimal digits. Preserve letters exactly.
          if (!/^[1-9A-HJKMNP-TV-Z]{8}$/.test(code)) {
            throw new Error('WhatsApp returned an invalid pairing code.');
          }
          finish(null, code);
        } catch (error) {
          finish(error);
        }
      };
      socket.ev.on('connection.update', onReady);
    });
  }
  return null;
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'RAHMAN-XMD multi-user connection service', activeSessions: sockets.size, maxSessions: MAX_ACTIVE_SESSIONS }));
app.get('/admin', ownerSession, (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).send('مالک باید ابتدا حساب واتساپ خودش را در همین مرورگر متصل کند. | Owner WhatsApp account must be connected in this browser first.');
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, '..', 'gift', 'admin.html'));
});
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, '..', 'gift', 'index.html')));
app.use('/api', ownerSession);

app.get('/api/admin/overview', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  try {
    const overview = await store.getAdminOverview();
    res.set('Cache-Control', 'no-store');
    res.json({ ...overview, liveSockets: sockets.size, maxSessions: MAX_ACTIVE_SESSIONS, uptimeSeconds: Math.floor(process.uptime()) });
  } catch (error) {
    console.error('Admin overview failed:', error.message);
    res.status(503).json({ message: 'Admin data is unavailable.' });
  }
});
app.post('/api/admin/mode', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  const mode = String(req.body && req.body.mode || '');
  if (!['public', 'private'].includes(mode)) return res.status(400).json({ message: 'Mode must be public or private.' });
  try {
    await store.setBotMode(mode);
    res.set('Cache-Control', 'no-store');
    res.json({ mode });
  } catch (error) {
    console.error('Bot mode update failed:', error.message);
    res.status(503).json({ message: 'Could not save bot mode.' });
  }
});
app.get('/api/session', async (req, res) => {
  const user = await store.getUser(req.owner.id);
  res.set('Cache-Control', 'no-store');
  res.json({ status: user ? user.status : 'new', phone: user && user.phone ? user.phone.slice(0, 3) + '••••' + user.phone.slice(-2) : null });
});
app.post('/api/pair', rateLimit, async (req, res) => {
  const phone = String(req.body && req.body.phone || '');
  if (!validPhone(phone)) return res.status(400).json({ message: 'Enter 8–15 digits including country code.' });
  try {
    const existing = await store.getUser(req.owner.id);
    if (existing && existing.status === 'connected') return res.status(409).json({ message: 'Disconnect the current account first.' });
    if (!sockets.has(req.owner.id) && sockets.size >= MAX_ACTIVE_SESSIONS) return res.status(503).json({ message: 'The service is at its current session limit. Try again later.' });
    await store.clearAuth(req.owner.id);
    await store.updateUser(req.owner.id, { phone, status: 'connecting' });
    const pairingCode = await startSocket(req.owner.id, true);
    res.set('Cache-Control', 'no-store');
    res.json({ pairingCode });
  } catch (error) {
    await stopSocket(req.owner.id, false);
    await store.updateUser(req.owner.id, { status: 'error' });
    console.error('Pairing request failed:', error.message);
    res.status(502).json({ message: 'Could not create a pairing code. Check the number and try again later.' });
  }
});
app.post('/api/disconnect', rateLimit, async (req, res) => {
  try {
    await stopSocket(req.owner.id, true);
    await store.clearAuth(req.owner.id);
    await store.updateUser(req.owner.id, { status: 'disconnected' });
    res.json({ status: 'disconnected' });
  } catch (error) {
    console.error('Disconnect failed:', error.message);
    res.status(500).json({ message: 'Could not disconnect this session.' });
  }
});
app.use((error, _req, res, _next) => {
  console.error('HTTP request failed:', error.message);
  res.status(500).json({ message: 'Internal server error.' });
});

async function restoreSessions() {
  const ids = await store.listRestorableUsers();
  for (const id of ids.slice(0, MAX_ACTIVE_SESSIONS)) {
    try { await startSocket(id, false); }
    catch (error) { console.error('Session restore failed:', error.message); }
  }
}
async function main() {
  await store.initStore();
  await restoreSessions();
  app.listen(PORT, '0.0.0.0', () => console.log('RAHMAN-XMD multi-user service listening on ' + PORT));
}
main().catch(error => {
  console.error('Multi-user service startup failed:', error.message);
  process.exit(1);
});
async function shutdown() {
  shuttingDown = true;
  for (const timer of retryTimers.values()) clearTimeout(timer);
  retryTimers.clear();
  for (const id of sockets.keys()) await stopSocket(id, false);
  await store.pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
