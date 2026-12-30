'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const pino = require('pino');
const { default: makeWASocket, initAuthCreds, DisconnectReason, jidNormalizedUser } = require('@whiskeysockets/baileys');
const store = require('./store');
const commands = require('./commands');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const COOKIE_NAME = 'rahman_uid';
const COOKIE_AGE = 30 * 24 * 60 * 60 * 1000;
const sockets = new Map();
const retryTimers = new Map();
// Serialize socket creation per account; different accounts remain independent.
const socketStartLocks = new Map();
const activationNotified = new Set();
const requestWindows = new Map();
const pairingInFlight = new Set();
const pairingPhonesInFlight = new Set();
let shuttingDown = false;
let instanceLeader = false;
let leadershipCheckRunning = false;
let leadershipTimer = null;
let keepaliveTimer = null;
let keepaliveInFlight = false;
const logger = pino({ level: 'silent' });
const activationLogo = Buffer.from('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', 'base64');
const requestedSessionLimit = Number.parseInt(process.env.MAX_ACTIVE_SESSIONS || '5', 10);
const MAX_ACTIVE_SESSIONS = Number.isInteger(requestedSessionLimit) ? Math.min(50, Math.max(1, requestedSessionLimit)) : 5;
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
  const now = Date.now();
  // Use the original URL too, so proxy/router path handling cannot misclassify pairing requests.
  const requestPath = String(req.originalUrl || req.path).split('?')[0].replace(/\/+$/, '');
  const routePath = req.route && typeof req.route.path === 'string' ? req.route.path : '';
  const normalizedPath = String(req.path || '').replace(/\/+$/, '');
  const isPairing = req.method === 'POST' &&
    (routePath === '/api/pair' || requestPath === '/api/pair' || normalizedPath === '/api/pair');
  const phone = isPairing ? String(req.body && req.body.phone || '').replace(/\D/g, '') : '';
  const identity = isPairing && phone
    ? 'phone:' + sha(phone)
    : (req.owner && req.owner.id ? 'user:' + req.owner.id : 'ip:' + req.ip);
  const key = identity + ':' + requestPath;
  // Keep a per-number daily application limit instead of the old 5/hour
  // ceiling. WhatsApp's own anti-abuse limits still apply independently.
  // The key is a hash of the phone number, never the raw number.
  const windowMs = isPairing ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000;
  const limit = isPairing ? 100 : 10;
  let current = requestWindows.get(key);
  if (!current || now > current.reset) current = { count: 0, reset: now + windowMs };
  current.count++;
  requestWindows.set(key, current);
  if (current.count > limit) {
    // Never log a phone number, IP address, or cookie/token.
    console.warn('Request rate limit reached:', { path: requestPath, method: req.method, pairing: isPairing, identityType: isPairing && phone ? 'phone-hash' : 'user-or-ip', count: current.count, limit });
    return res.status(429).json({ message: isPairing
      ? 'Daily pairing limit reached (100 attempts per WhatsApp number per 24 hours). WhatsApp may also apply its own limits.'
      : 'Too many requests. Try again later.' });
  }
  // Remove expired counters occasionally to keep memory bounded.
  if (requestWindows.size > 1000) {
    for (const [storedKey, value] of requestWindows) {
      if (now > value.reset) requestWindows.delete(storedKey);
    }
  }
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
async function startSocketUnlocked(userId, requestPairing) {
  if (requestPairing) activationNotified.delete(userId);
  await stopSocket(userId, false);
  const auth = await store.makeAuthState(userId, initAuthCreds);
  const state = auth.state;
  const user = await store.getUser(userId);
  if (!user) throw new Error('Session not found.');
  const socket = makeWASocket({
    auth: state, logger, printQRInTerminal: false, markOnlineOnConnect: false, emitOwnEvents: true,
    // Use the same explicit browser identity for both QR and phone-number pairing.
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    // Register every event listener before opening the WebSocket so the first QR
    // event cannot be missed on a fast connection.
    autoConnect: false,
    syncFullHistory: false, connectTimeoutMs: 60000, defaultQueryTimeoutMs: 60000
  });
  sockets.set(userId, { socket });
  const isCurrentSocket = () => sockets.get(userId)?.socket === socket;
  commands.attach(socket, store, userId);
  socket.ev.on('creds.update', async () => {
    try { await auth.saveCreds(); }
    catch (error) { console.error('Encrypted auth save failed:', error.message); }
  });
  socket.ev.on('connection.update', async update => {
    try {
      // Baileys can emit delayed events after a replacement socket has started.
      // An old socket must never change this account's current status or socket.
      if (!isCurrentSocket()) return;
      if (update.connection === 'open') {
        await store.updateUser(userId, { status: 'connected' });
        if (!isCurrentSocket()) return;
        console.log('WhatsApp session connected:', userId);
        const connectedNumber = socket.user && socket.user.id
          ? String(socket.user.id).split('@')[0].split(':')[0].replace(/\D/g, '')
          : '';
        // Send the startup notice to the same WhatsApp account that connected this bot session.
        if (connectedNumber && !activationNotified.has(userId)) {
          activationNotified.add(userId);
          try {
            const ownerJid = jidNormalizedUser(socket.user.id);
            const activationMessage = await socket.sendMessage(ownerJid, {
              image: activationLogo,
              caption: '👑 『 RAHMAN-XMD 』\n━━━━━━━━━━━━━━━━━━\n\n✅ ربات رحمان ایکس ام دی با موفقیت فعال شد!\nRAHMAN-XMD Bot Successfully Activated!\n\n🤖 دستیار هوشمند واتساپ آماده خدمت‌رسانی است.\nYour Smart WhatsApp Assistant Is Ready!\n\n━━━━━━━━━━━━━━━━━━\n🛡️ امنیت گروه‌ها | Group Security\n⚙️ مدیریت هوشمند | Smart Management\n🚫 ضداسپم و ضدلینک | Anti-Spam & Anti-Link\n🧠 هوش مصنوعی | AI Assistant\n\n━━━━━━━━━━━━━━━━━━\n💙 قدرت، هوشمندی و امنیت\nPOWERFUL • SMART • SECURE\n\n👑 Powered by RAIS RAHMAN'
            });
            if (!activationMessage || !activationMessage.key) {
              throw new Error('WhatsApp did not return the activation message key.');
            }
            console.log('Bilingual activation notice sent to the owner; it will be deleted in 60 seconds.');
            setTimeout(async () => {
              try {
                await socket.sendMessage(ownerJid, { delete: activationMessage.key });
                console.log('Owner activation notice deleted after 60 seconds.');
              } catch (deleteError) {
                console.error('Owner activation notice could not be deleted:', deleteError.message);
              }
            }, 60 * 1000);
          } catch (noticeError) {
            activationNotified.delete(userId);
            console.error('Owner activation notice could not be sent:', noticeError.message);
          }
        }
      } else if (update.connection === 'connecting') {
        await store.updateUser(userId, { status: 'connecting' });
        if (!isCurrentSocket()) return;
        console.log('WhatsApp session connecting:', userId);
      } else if (update.connection === 'close') {
        // Ignore a delayed close from a socket that has already been replaced.
        if (!isCurrentSocket()) return;
        const code = update.lastDisconnect && update.lastDisconnect.error &&
          update.lastDisconnect.error.output && update.lastDisconnect.error.output.statusCode;
        const reason = update.lastDisconnect && update.lastDisconnect.error
          ? String(update.lastDisconnect.error.message || update.lastDisconnect.error)
          : 'unknown';
        // A multi-device conflict is recoverable and must retain the saved
        // session. A 401 Unauthorized without a conflict means WhatsApp rejected
        // the stored credentials: stop reconnecting and let the user explicitly
        // request a fresh pairing code. Credentials are retained until that action.
        const conflict = /conflict/i.test(reason);
        const explicitLogout = /logged out|device (was )?removed|session replaced/i.test(reason);
        const authRejected = code === 401 && !conflict;
        const forbidden = code === 403 && !conflict;
        const loggedOut = (authRejected || (code === DisconnectReason.loggedOut && explicitLogout)) && !conflict;
        const terminalFailure = loggedOut || forbidden;
        const disconnectError = update.lastDisconnect && update.lastDisconnect.error;
        const output = disconnectError && disconnectError.output;
        console.warn('WhatsApp session closed:', userId, 'code:', code || 'unknown',
          'loggedOut:', loggedOut, 'conflict:', conflict, 'reason:', reason,
          'details:', output ? JSON.stringify({ statusCode: output.statusCode, payload: output.payload }) : 'none');
        // Remove only this socket, and only while it is still the current one.
        if (!isCurrentSocket()) return;
        sockets.delete(userId);
        await store.updateUser(userId, { status: loggedOut ? 'disconnected' : (forbidden ? 'error' : 'connecting') });
        // A replacement may have started while the database update was pending.
        if (sockets.has(userId)) {
          const current = sockets.get(userId);
          await store.updateUser(userId, { status: current && current.socket && current.socket.user ? 'connected' : 'connecting' });
          return;
        }
        if (!terminalFailure && !shuttingDown) {
          const retryDelay = conflict ? 15000 : (code === 401 ? 30000 : (code === 515 ? 1200 : 8000));
          const previousTimer = retryTimers.get(userId);
          if (previousTimer) clearTimeout(previousTimer);
          const timer = setTimeout(() => {
            if (retryTimers.get(userId) === timer) retryTimers.delete(userId);
            if (!sockets.has(userId) && !shuttingDown) {
              startSocket(userId, false).catch(err => console.error('Reconnect failed:', err.message));
            }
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
    // Baileys requires the socket to be ready before requesting a phone-number
    // code. In the supported flow, wait for the first QR event (not merely the
    // earlier "connecting" state), then request exactly one code.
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
      const timer = setTimeout(() => finish(new Error('Timed out waiting for WhatsApp QR readiness.')), 60000);
      const onReady = async update => {
        if (update.connection === 'close') {
          return finish(new Error('WhatsApp connection closed before pairing was ready.'));
        }
        if (pairingRequested || !update.qr) return;
        pairingRequested = true;
        try {
          const code = String(await socket.requestPairingCode(user.phone))
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '');
          if (!/^[A-Z0-9]{8}$/.test(code)) {
            throw new Error('WhatsApp returned a pairing code with an unexpected format.');
          }
          finish(null, code);
        } catch (error) {
          finish(error);
        }
      };
      // Attach the pairing listener first, then start the socket. This avoids
      // missing the initial QR event because makeWASocket auto-connected early.
      socket.ev.on('connection.update', onReady);
      socket.connect().catch(error => finish(error));
    });
  }
  // Restored sessions also need their listeners attached before connecting.
  socket.connect().catch(error => {
    console.error('WhatsApp socket connect failed:', userId, error.message);
  });
  return null;
}


async function startSocket(userId, requestPairing) {
  // Pair/reconnect/restore requests for one account run sequentially.
  // This lock is per userId, never global, so another user can connect freely.
  const previous = socketStartLocks.get(userId) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  socketStartLocks.set(userId, current);
  await previous.catch(() => {});
  try {
    return await startSocketUnlocked(userId, requestPairing);
  } finally {
    if (socketStartLocks.get(userId) === current) socketStartLocks.delete(userId);
    release();
  }
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'RAHMAN-XMD multi-user connection service', activeSessions: sockets.size, maxSessions: MAX_ACTIVE_SESSIONS }));
app.get('/admin', ownerSession, (_req, res) => {
  // Always render the dashboard shell. Its protected API endpoints still
  // enforce owner authentication and show a clear connection message.
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, '..', 'gift', 'admin.html'));
});
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, '..', 'gift', 'index.html')));
app.use('/api', ownerSession);

app.get('/api/admin/overview', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  try {
    const overview = await store.getAdminOverview(req.owner.id);
    res.set('Cache-Control', 'no-store');
    res.json({ ...overview, liveSockets: sockets.size, maxSessions: MAX_ACTIVE_SESSIONS, uptimeSeconds: Math.floor(process.uptime()) });
  } catch (error) {
    console.error('Admin overview failed:', error.message);
    res.status(503).json({ message: 'Admin data is unavailable.' });
  }
});
app.get('/api/admin/groups', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  if (!sockets.size) return res.status(409).json({ message: 'No WhatsApp accounts are connected.' });
  try {
    const result = [];
    for (const [accountId, entry] of sockets.entries()) {
      const socket = entry && entry.socket;
      if (!socket || !socket.user) continue;
      const groups = await socket.groupFetchAllParticipating();
      const botJid = jidNormalizedUser(socket.user.id);
      const user = await store.getUser(accountId);
      const phone = String(user && user.phone || '');
      const accountLabel = phone ? phone.slice(0, 3) + '••••' + phone.slice(-2) : 'Connected account';
      for (const [jid, group] of Object.entries(groups || {})) {
        if (!jid.endsWith('@g.us')) continue;
        const settings = await store.getGroupSettings(accountId, jid);
        let botIsAdmin = false;
        try {
          const metadata = await socket.groupMetadata(jid);
          const bot = (metadata.participants || []).find(p => jidNormalizedUser(p.id || p.jid) === botJid);
          botIsAdmin = Boolean(bot && (bot.admin === 'admin' || bot.admin === 'superadmin'));
        } catch (_) {}
        result.push({ ownerId: accountId, accountLabel, jid, name: String(group.subject || jid).slice(0, 100), botIsAdmin, autoAds: Boolean(settings.autoAds) });
      }
    }
    result.sort((a, b) => a.accountLabel.localeCompare(b.accountLabel) || a.name.localeCompare(b.name));
    res.set('Cache-Control', 'no-store');
    res.json({ groups: result });
  } catch (error) {
    console.error('Admin group discovery failed:', error.message);
    res.status(503).json({ message: 'Could not load WhatsApp groups.' });
  }
});
app.post('/api/admin/ads/group', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  const jid = String(req.body && req.body.jid || '');
  const accountId = String(req.body && req.body.ownerId || '');
  const enabled = req.body && req.body.enabled;
  if (!/^\d+-\d+@g\.us$/.test(jid) || !/^[0-9a-f-]{36}$/i.test(accountId) || typeof enabled !== 'boolean') return res.status(400).json({ message: 'Invalid group setting.' });
  const entry = sockets.get(accountId);
  if (!entry || !entry.socket) return res.status(409).json({ message: 'Selected WhatsApp account is not connected.' });
  try {
    const groups = await entry.socket.groupFetchAllParticipating();
    if (!Object.prototype.hasOwnProperty.call(groups || {}, jid)) return res.status(404).json({ message: 'Group not found in this WhatsApp account.' });
    const metadata = await entry.socket.groupMetadata(jid);
    const botJid = jidNormalizedUser(entry.socket.user.id);
    const bot = (metadata.participants || []).find(p => jidNormalizedUser(p.id || p.jid) === botJid);
    if (!bot || (bot.admin !== 'admin' && bot.admin !== 'superadmin')) return res.status(403).json({ message: 'RAHMAN-XMD must be a group admin.' });
    const settings = await store.getGroupSettings(accountId, jid);
    settings.autoAds = enabled;
    await store.setGroupSettings(accountId, jid, settings);
    res.set('Cache-Control', 'no-store');
    res.json({ jid, autoAds: enabled });
  } catch (error) {
    console.error('Admin group ad setting failed:', error.message);
    res.status(503).json({ message: 'Could not save this group setting.' });
  }
});
app.post('/api/admin/ads/global', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  const enabled = req.body && req.body.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({ message: 'Invalid advertising setting.' });
  try {
    await store.setAutoAdsEnabled(enabled);
    res.set('Cache-Control', 'no-store');
    res.json({ enabled });
  } catch (error) {
    console.error('Global ad setting failed:', error.message);
    res.status(503).json({ message: 'Could not save advertising setting.' });
  }
});
app.post('/api/admin/mode', async (req, res) => {
  if (!isOwnerBrowser(req)) return res.status(403).json({ message: 'Owner access required.' });
  const mode = String(req.body && req.body.mode || '');
  if (!['public', 'private'].includes(mode)) return res.status(400).json({ message: 'Mode must be public or private.' });
  try {
    await store.setBotMode(req.owner.id, mode);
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
  if (!instanceLeader || !store.hasInstanceLock()) return res.status(503).json({ message: 'WhatsApp session manager is changing servers. Please try again shortly.' });
  const phone = String(req.body && req.body.phone || '').replace(/\D/g, '');
  if (!validPhone(phone)) return res.status(400).json({ message: 'Enter 8–15 digits including country code.' });
  if (pairingInFlight.has(req.owner.id)) {
    return res.status(409).json({ message: 'A pairing request is already running for this browser. Wait for it to finish.' });
  }
  const requestOwnerId = req.owner.id;
  if (pairingPhonesInFlight.has(phone)) {
    return res.status(409).json({ message: 'This WhatsApp number already has a pairing request in progress. Wait for it to finish.' });
  }
  pairingInFlight.add(requestOwnerId);
  pairingPhonesInFlight.add(phone);
  try {
    const activePhoneOwner = await store.findActivePhoneOwner(phone, requestOwnerId);
    if (activePhoneOwner) {
      return res.status(409).json({ message: 'This WhatsApp number is already active in another RAHMAN-XMD session. Disconnect that session before linking this number again.' });
    }
    let existing = await store.getUser(req.owner.id);
    let liveEntry = sockets.get(req.owner.id);
    const liveSocket = Boolean(liveEntry && liveEntry.socket);
    if (liveSocket && existing && existing.phone === phone) {
      return res.status(409).json({ message: 'This WhatsApp number is already connected in this browser.' });
    }
    // A browser can link more than one WhatsApp number. Give each additional
    // account a fresh persistent owner ID and cookie; never stop or overwrite
    // the previously connected socket or its encrypted credentials.
    if (liveSocket) {
      const nextToken = crypto.randomBytes(32).toString('hex');
      const nextOwner = await store.findOrCreateUser(sha(nextToken), crypto.randomUUID());
      setOwnerCookie(res, nextToken);
      req.owner = nextOwner;
      existing = nextOwner;
      liveEntry = null;
    }
    if (existing && existing.status === 'connected' && !liveSocket) {
      console.warn('Recovering stale connected status for a browser with no live socket.');
      await store.updateUser(req.owner.id, { status: 'disconnected' });
    }
    if (!liveSocket && sockets.size >= MAX_ACTIVE_SESSIONS) return res.status(503).json({ message: 'The service is at its current session limit. Try again later.' });
    await store.clearAuth(req.owner.id);
    await store.updateUser(req.owner.id, { phone, status: 'connecting' });
    const pairingCode = await startSocket(req.owner.id, true);
    res.set('Cache-Control', 'no-store');
    res.json({ pairingCode });
  } catch (error) {
    await stopSocket(req.owner.id, false);
    await store.updateUser(req.owner.id, { status: 'error' });
    const errorMessage = String(error && error.message || 'unknown pairing error');
    const errorCode = Number(error && (error.output && error.output.statusCode || error.statusCode || error.data));
    console.error('Pairing request failed:', errorMessage, 'status:', errorCode || 'unknown');
    if (errorCode === 429 || /rate-overlimit|too many requests|rate.?limit/i.test(errorMessage)) {
      return res.status(429).json({ message: 'WhatsApp is temporarily limiting pairing requests. Please wait before trying again.' });
    }
    res.status(502).json({ message: 'Could not create a pairing code. Check the number and try again later.' });
  } finally {
    pairingInFlight.delete(requestOwnerId);
    pairingPhonesInFlight.delete(phone);
  }
});
app.post('/api/disconnect', rateLimit, async (req, res) => {
  if (!instanceLeader || !store.hasInstanceLock()) return res.status(503).json({ message: 'WhatsApp session manager is changing servers. Please try again shortly.' });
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
async function checkInstanceLeadership() {
  if (leadershipCheckRunning || shuttingDown) return;
  leadershipCheckRunning = true;
  try {
    if (instanceLeader && !store.hasInstanceLock()) {
      instanceLeader = false;
      console.error('WhatsApp instance lock was lost; stopping local sockets to prevent duplicate sessions.');
      for (const id of [...sockets.keys()]) await stopSocket(id, false);
    }
    if (!instanceLeader) {
      const acquired = await store.tryAcquireInstanceLock();
      if (acquired) {
        instanceLeader = true;
        console.log('WhatsApp session manager lock acquired; this instance owns WhatsApp connections.');
        await restoreSessions();
      }
    }
  } catch (error) {
    console.error('WhatsApp instance leadership check failed:', error.message);
  } finally {
    leadershipCheckRunning = false;
  }
}
function startKeepalive() {
  // Free Render web services sleep after 15 minutes without inbound traffic.
  // A small health request keeps this web endpoint active while the WhatsApp
  // client is running. This does not override Render restarts or monthly limits.
  const baseUrl = process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL || 'https://rahman-xmd.onrender.com';
  const pingUrl = new URL('/health', baseUrl).toString();
  const ping = async () => {
    if (keepaliveInFlight || shuttingDown) return;
    keepaliveInFlight = true;
    try {
      const response = await fetch(pingUrl, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) console.warn('Keepalive health request returned:', response.status);
    } catch (error) {
      console.warn('Keepalive health request failed:', error.message);
    } finally {
      keepaliveInFlight = false;
    }
  };
  ping();
  keepaliveTimer = setInterval(ping, 5 * 60 * 1000);
}

async function main() {
  await store.initStore();
  app.listen(PORT, '0.0.0.0', () => {
    console.log('RAHMAN-XMD multi-user service listening on ' + PORT);
    startKeepalive();
  });
  await checkInstanceLeadership();
  leadershipTimer = setInterval(checkInstanceLeadership, 5000);
}
main().catch(error => {
  console.error('Multi-user service startup failed:', error.message);
  process.exit(1);
});
async function shutdown() {
  shuttingDown = true;
  if (leadershipTimer) clearInterval(leadershipTimer);
  if (keepaliveTimer) clearInterval(keepaliveTimer);
  for (const timer of retryTimers.values()) clearTimeout(timer);
  retryTimers.clear();
  for (const id of [...sockets.keys()]) await stopSocket(id, false);
  await store.releaseInstanceLock();
  await store.pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
