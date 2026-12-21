'use strict';
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { BufferJSON } = require('@whiskeysockets/baileys');

const databaseUrl = process.env.DATABASE_URL;
const encryptionSecret = String(process.env.SESSION_ENCRYPTION_KEY || '').trim();
if (!databaseUrl) throw new Error('DATABASE_URL is required for multi-user mode.');
if (!encryptionSecret) throw new Error('SESSION_ENCRYPTION_KEY is required for encrypted session storage.');
// Accept a 32-byte base64 key, a 64-character hex key, or a strong raw secret.
// Raw secrets are normalized with SHA-256 so the AES-256-GCM key is always 32 bytes.
let encryptionKey;
if (/^[a-f0-9]{64}$/i.test(encryptionSecret)) {
  encryptionKey = Buffer.from(encryptionSecret, 'hex');
} else {
  const decoded = Buffer.from(encryptionSecret, 'base64');
  const canonicalBase64 = decoded.toString('base64').replace(/=+$/, '');
  if (decoded.length === 32 && canonicalBase64 === encryptionSecret.replace(/=+$/, '')) {
    encryptionKey = decoded;
  } else {
    encryptionKey = crypto.createHash('sha256').update(encryptionSecret, 'utf8').digest();
  }
}

// Render's internal PostgreSQL URL is on a private network and does not need TLS.
// Set PGSSL=require only when connecting through an external URL.
const ssl = process.env.PGSSL === 'require' ? { rejectUnauthorized: true } : false;
const pool = new Pool({
  connectionString: databaseUrl,
  ssl,
  max: (() => { const requested = Number.parseInt(process.env.DB_POOL_MAX || '5', 10); return Number.isInteger(requested) ? Math.min(30, Math.max(5, requested)) : 5; })(),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});
// A PostgreSQL session-level advisory lock elects exactly one Render instance
// to own all WhatsApp sockets. The lock is released automatically if the process dies.
let instanceLockClient = null;
async function tryAcquireInstanceLock() {
  if (instanceLockClient) return true;
  const client = await pool.connect();
  try {
    const result = await client.query('SELECT pg_try_advisory_lock($1, $2) AS locked', [782431, 190578]);
    if (!result.rows[0].locked) { client.release(); return false; }
    instanceLockClient = client;
    client.on('error', error => {
      console.error('WhatsApp instance lock connection lost:', error.message);
      if (instanceLockClient === client) instanceLockClient = null;
    });
    return true;
  } catch (error) {
    client.release();
    throw error;
  }
}
function hasInstanceLock() { return Boolean(instanceLockClient); }
async function isLegacySessionManagerActive() {
  const client = await pool.connect();
  let acquired = false;
  try {
    const result = await client.query('SELECT pg_try_advisory_lock($1, $2) AS locked', [782431, 190578]);
    acquired = Boolean(result.rows[0] && result.rows[0].locked);
    if (!acquired) return true;
    await client.query('SELECT pg_advisory_unlock($1, $2)', [782431, 190578]);
    acquired = false;
    return false;
  } finally {
    if (acquired) {
      try { await client.query('SELECT pg_advisory_unlock($1, $2)', [782431, 190578]); } catch (_) {}
    }
    client.release();
  }
}

async function releaseInstanceLock() {
  const client = instanceLockClient;
  instanceLockClient = null;
  if (!client) return;
  try { await client.query('SELECT pg_advisory_unlock($1, $2)', [782431, 190578]); }
  catch (error) { console.error('Could not release WhatsApp instance lock:', error.message); }
  finally { client.release(); }
}

function seal(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const plain = Buffer.from(JSON.stringify(value, BufferJSON.replacer), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
}
function unseal(payload) {
  const [iv, tag, body] = String(payload).split('.');
  if (!iv || !tag || !body) throw new Error('Invalid encrypted session record.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'), BufferJSON.reviver);
}
async function initStore() {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS rahman_multi_users (' +
    'id UUID PRIMARY KEY, token_hash CHAR(64) UNIQUE NOT NULL, phone VARCHAR(20), ' +
    "status VARCHAR(20) NOT NULL DEFAULT 'new', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), " +
    'updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
  );
  await pool.query(
    'CREATE TABLE IF NOT EXISTS rahman_multi_auth (' +
    'user_id UUID NOT NULL REFERENCES rahman_multi_users(id) ON DELETE CASCADE, ' +
    'record_key TEXT NOT NULL, payload TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), ' +
    'PRIMARY KEY (user_id, record_key))'
  );
  await pool.query("ALTER TABLE rahman_multi_users ADD COLUMN IF NOT EXISTS bot_mode VARCHAR(10) NOT NULL DEFAULT 'public'");
  await pool.query('CREATE INDEX IF NOT EXISTS rahman_multi_users_status_idx ON rahman_multi_users(status)');
  await pool.query('CREATE TABLE IF NOT EXISTS rahman_bot_config (config_key TEXT PRIMARY KEY, config_value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
  await pool.query(
    'CREATE TABLE IF NOT EXISTS rahman_session_workers (' +
    'worker_id TEXT PRIMARY KEY, capacity INTEGER NOT NULL CHECK (capacity > 0), internal_url TEXT, ' +
    'enabled BOOLEAN NOT NULL DEFAULT TRUE, draining BOOLEAN NOT NULL DEFAULT FALSE, heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), ' +
    'created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
  );
  await pool.query('ALTER TABLE rahman_session_workers ADD COLUMN IF NOT EXISTS internal_url TEXT');
  await pool.query('ALTER TABLE rahman_session_workers ADD COLUMN IF NOT EXISTS draining BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query(
    'CREATE TABLE IF NOT EXISTS rahman_session_assignments (' +
    'user_id UUID PRIMARY KEY REFERENCES rahman_multi_users(id) ON DELETE CASCADE, ' +
    'worker_id TEXT NOT NULL REFERENCES rahman_session_workers(worker_id), lease_expires_at TIMESTAMPTZ NOT NULL, ' +
    'fencing_token BIGINT NOT NULL DEFAULT 1 CHECK (fencing_token > 0), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
  );
  await pool.query('CREATE INDEX IF NOT EXISTS rahman_session_assignments_worker_lease_idx ON rahman_session_assignments(worker_id, lease_expires_at)');
  await pool.query('CREATE INDEX IF NOT EXISTS rahman_session_workers_heartbeat_idx ON rahman_session_workers(enabled, heartbeat_at)');
  await pool.query(
    'CREATE TABLE IF NOT EXISTS rahman_group_settings_v2 (' +
    'owner_id UUID NOT NULL REFERENCES rahman_multi_users(id) ON DELETE CASCADE, group_jid TEXT NOT NULL, settings JSONB NOT NULL DEFAULT \'{}\'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (owner_id, group_jid))'
  );
}
async function findOrCreateUser(tokenHash, newId) {
  const found = await pool.query('SELECT id, phone, status FROM rahman_multi_users WHERE token_hash = $1', [tokenHash]);
  if (found.rowCount) return found.rows[0];
  const inserted = await pool.query(
    'INSERT INTO rahman_multi_users (id, token_hash) VALUES ($1, $2) ' +
    'ON CONFLICT (token_hash) DO UPDATE SET updated_at = NOW() RETURNING id, phone, status',
    [newId, tokenHash]
  );
  return inserted.rows[0];
}
async function updateUser(userId, patch) {
  const fields = [], values = [userId];
  if (Object.hasOwn(patch, 'phone')) { values.push(patch.phone); fields.push('phone = $' + values.length); }
  if (Object.hasOwn(patch, 'status')) { values.push(patch.status); fields.push('status = $' + values.length); }
  if (fields.length) await pool.query('UPDATE rahman_multi_users SET ' + fields.join(', ') + ', updated_at = NOW() WHERE id = $1', values);
}
async function getUser(userId) {
  const r = await pool.query('SELECT id, phone, status FROM rahman_multi_users WHERE id = $1', [userId]);
  return r.rows[0] || null;
}
async function listConnectedUsers() {
  const r = await pool.query("SELECT id, phone FROM rahman_multi_users WHERE status = 'connected' ORDER BY created_at ASC");
  return r.rows;
}
async function listRestorableUsers() {
  // Restore only sessions that are still expected to be active. A WhatsApp
  // 401 marks the account disconnected; its rejected credentials must not be
  // retried on every server restart. The user can request a fresh pairing.
  const r = await pool.query(
    "SELECT u.id FROM rahman_multi_users u JOIN rahman_multi_auth a " +
    "ON a.user_id = u.id AND a.record_key = 'creds' " +
    "WHERE u.status IN ('connecting', 'connected')"
  );
  return r.rows.map(row => row.id);
}
async function readRecord(userId, key) {
  const r = await pool.query('SELECT payload FROM rahman_multi_auth WHERE user_id = $1 AND record_key = $2', [userId, key]);
  return r.rowCount ? unseal(r.rows[0].payload) : null;
}
async function writeRecord(userId, key, value) {
  await pool.query(
    'INSERT INTO rahman_multi_auth (user_id, record_key, payload) VALUES ($1, $2, $3) ' +
    'ON CONFLICT (user_id, record_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()',
    [userId, key, seal(value)]
  );
}
async function getGroupSettings(ownerId, groupJid) {
  const r = await pool.query('SELECT settings FROM rahman_group_settings_v2 WHERE owner_id = $1 AND group_jid = $2', [ownerId, groupJid]);
  return Object.assign({ antilink: false, antiLinkMode: 'warn', linkAllowedUsers: [], antibot: false, antiBotUsers: [], antispam: false, antisticker: false, antibadsticker: false, antibadvideo: false, antiinsult: false, blockedWords: [], warningCounts: {}, welcome: false, goodbye: false, welcomeText: '', autoAds: false, language: 'bilingual' }, r.rows[0] ? r.rows[0].settings : {});
}
async function setGroupSettings(ownerId, groupJid, settings) {
  const safe = {
    antilink: Boolean(settings.antilink),
    antiLinkMode: settings.antiLinkMode === 'kick' ? 'kick' : 'warn',
    linkAllowedUsers: Array.isArray(settings.linkAllowedUsers) ? [...new Set(settings.linkAllowedUsers.map(value => String(value).trim().toLowerCase()).filter(value => value.length > 5 && value.length <= 120))].slice(0, 100) : [],
    antibot: Boolean(settings.antibot),
    antiBotUsers: Array.isArray(settings.antiBotUsers) ? [...new Set(settings.antiBotUsers.map(value => String(value).trim().toLowerCase()).filter(value => value.length > 5 && value.length <= 120))].slice(0, 50) : [],
    warningCounts: settings.warningCounts && typeof settings.warningCounts === 'object' && !Array.isArray(settings.warningCounts) ? Object.fromEntries(Object.entries(settings.warningCounts).slice(0, 500).map(([jid, count]) => [String(jid).slice(0, 120), Math.max(0, Math.min(3, Number(count) || 0))])) : {},
    antispam: Boolean(settings.antispam),
    antisticker: Boolean(settings.antisticker),
    antibadsticker: Boolean(settings.antibadsticker),
    antibadvideo: Boolean(settings.antibadvideo),
    antiinsult: Boolean(settings.antiinsult),
    blockedWords: Array.isArray(settings.blockedWords) ? settings.blockedWords.map(word => String(word).slice(0, 40)).filter(Boolean).slice(0, 50) : [],
    welcome: Boolean(settings.welcome),
    goodbye: Boolean(settings.goodbye),
    welcomeText: typeof settings.welcomeText === 'string' ? settings.welcomeText.slice(0, 500) : '',
    goodbyeText: typeof settings.goodbyeText === 'string' ? settings.goodbyeText.slice(0, 500) : '',
    autoAds: Boolean(settings.autoAds),
    language: ['fa', 'en', 'bilingual'].includes(settings.language) ? settings.language : 'bilingual'
  };
  await pool.query(
    'INSERT INTO rahman_group_settings_v2 (owner_id, group_jid, settings) VALUES ($1, $2, $3::jsonb) ' +
    'ON CONFLICT (owner_id, group_jid) DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()',
    [ownerId, groupJid, JSON.stringify(safe)]
  );
}
async function listAdEnabledGroups(ownerId) {
  const r = await pool.query("SELECT group_jid FROM rahman_group_settings_v2 WHERE owner_id = $1 AND settings->>'autoAds' = 'true'", [ownerId]);
  return r.rows.map(row => row.group_jid);
}
async function setChannelMenu(userId, message) {
  if (!userId) throw new Error('A WhatsApp account ID is required to save its channel menu.');
  if (!message || !message.key || !message.message ||
      !String(message.key.remoteJid || '').endsWith('@newsletter')) {
    throw new Error('Invalid channel menu message.');
  }
  const payload = JSON.stringify(message, BufferJSON.replacer);
  await pool.query(
    "INSERT INTO rahman_bot_config (config_key, config_value) VALUES ($1, $2::jsonb) " +
    "ON CONFLICT (config_key) DO UPDATE SET config_value = EXCLUDED.config_value, updated_at = NOW()",
    ['channel_menu:' + userId, JSON.stringify({ payload })]
  );
}
async function getChannelMenu(userId) {
  if (!userId) throw new Error('A WhatsApp account ID is required to read its channel menu.');
  const r = await pool.query('SELECT config_value FROM rahman_bot_config WHERE config_key = $1', ['channel_menu:' + userId]);
  const payload = r.rowCount && r.rows[0].config_value && r.rows[0].config_value.payload;
  return payload ? JSON.parse(payload, BufferJSON.reviver) : null;
}
async function getBotMode(userId) {
  if (!userId) throw new Error('A WhatsApp account ID is required to read bot mode.');
  const r = await pool.query('SELECT bot_mode FROM rahman_multi_users WHERE id = $1', [userId]);
  return r.rowCount ? r.rows[0].bot_mode : 'public';
}
async function setBotMode(userId, mode) {
  if (!userId) throw new Error('A WhatsApp account ID is required to update bot mode.');
  if (!['public', 'private'].includes(mode)) throw new Error('Invalid bot mode.');
  const r = await pool.query('UPDATE rahman_multi_users SET bot_mode = $2, updated_at = NOW() WHERE id = $1 RETURNING id', [userId, mode]);
  if (!r.rowCount) throw new Error('WhatsApp account was not found.');
}
async function getAutoAdsEnabled() {
  const r = await pool.query("SELECT config_value FROM rahman_bot_config WHERE config_key = 'auto_ads_enabled'");
  return Boolean(r.rowCount && r.rows[0].config_value && r.rows[0].config_value.enabled === true);
}
async function setAutoAdsEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new Error('Auto-ad setting must be boolean.');
  await pool.query("INSERT INTO rahman_bot_config (config_key, config_value) VALUES ('auto_ads_enabled', $1::jsonb) ON CONFLICT (config_key) DO UPDATE SET config_value = EXCLUDED.config_value, updated_at = NOW()", [JSON.stringify({ enabled })]);
}
async function getAdminOverview(userId) {
  const r = await pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'connected')::int AS connected FROM rahman_multi_users");
  return { totalAccounts: r.rows[0].total, connectedAccounts: r.rows[0].connected, mode: await getBotMode(userId) };
}
async function clearAuth(userId) {
  await pool.query('DELETE FROM rahman_multi_auth WHERE user_id = $1', [userId]);
}
function makeAuthState(userId, initAuthCreds, assertOwnership) {
  async function ensureOwnership() {
    if (typeof assertOwnership === 'function' && !(await assertOwnership())) {
      throw new Error('Session ownership was lost; refusing to write WhatsApp auth data.');
    }
  }
  return (async () => {
    const state = {
      creds: await readRecord(userId, 'creds') || initAuthCreds(),
      keys: {
        async get(type, ids) {
          const out = {};
          if (!ids.length) return out;
          const recordKeys = ids.map(id => type + ':' + id);
          const r = await pool.query(
            'SELECT record_key, payload FROM rahman_multi_auth WHERE user_id = $1 AND record_key = ANY($2::text[])',
            [userId, recordKeys]
          );
          for (const row of r.rows) out[row.record_key.slice(type.length + 1)] = unseal(row.payload);
          return out;
        },
        async set(data) {
          await ensureOwnership();
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            for (const [type, entries] of Object.entries(data)) {
              for (const [id, value] of Object.entries(entries)) {
                const key = type + ':' + id;
                if (value === null || value === undefined) {
                  await client.query('DELETE FROM rahman_multi_auth WHERE user_id = $1 AND record_key = $2', [userId, key]);
                } else {
                  await client.query(
                    'INSERT INTO rahman_multi_auth (user_id, record_key, payload) VALUES ($1, $2, $3) ' +
                    'ON CONFLICT (user_id, record_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()',
                    [userId, key, seal(value)]
                  );
                }
              }
            }
            await client.query('COMMIT');
          } catch (error) {
            await client.query('ROLLBACK');
            throw error;
          } finally { client.release(); }
        },
        async clear() {
          await ensureOwnership();
          await clearAuth(userId);
        }
      }
    };
    return {
      state,
      async saveCreds() {
        await ensureOwnership();
        await writeRecord(userId, 'creds', state.creds);
      }
    };
  })();
}
module.exports = { pool, tryAcquireInstanceLock, hasInstanceLock, isLegacySessionManagerActive, releaseInstanceLock, initStore, findOrCreateUser, updateUser, getUser, listRestorableUsers, listConnectedUsers, clearAuth, makeAuthState, getGroupSettings, setGroupSettings, listAdEnabledGroups, getBotMode, setBotMode, getAutoAdsEnabled, setAutoAdsEnabled, setChannelMenu, getChannelMenu, getAdminOverview };
