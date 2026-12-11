'use strict';

// RAHMAN-XMD multi-user service configuration.
// Secrets are supplied through the hosting environment, never hard-coded here.
module.exports = Object.freeze({
  BOT_NAME: 'RAHMAN-XMD',
  OWNER_NAME: process.env.OWNER_NAME || 'RAIS RAHMAN',
  OWNER_NUMBER: String(process.env.OWNER_NUMBER || '').replace(/\\D/g, ''),
  PREFIX: '.',
  MODE: process.env.MODE === 'private' ? 'private' : 'public',
  MAX_ACTIVE_SESSIONS: Math.max(1, Number(process.env.MAX_ACTIVE_SESSIONS || 5))
});
