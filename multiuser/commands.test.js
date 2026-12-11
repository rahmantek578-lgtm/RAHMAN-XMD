'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { attach, getText } = require('./commands');

function makeHarness(initialMode = 'public') {
  const sent = [];
  let mode = initialMode;
  const ev = new EventEmitter();
  const socket = {
    ev,
    user: { id: '15550000000:1@s.whatsapp.net' },
    async sendMessage(jid, payload) { sent.push({ jid, payload }); },
    async updateProfileName(name) { socket.profileName = name; }
  };
  const store = {
    async getBotMode() { return mode; },
    async setBotMode(value) { mode = value; },
    async getGroupSettings() {
      return { language: 'fa', antilink: false, antispam: false, antisticker: false, antiinsult: false, blockedWords: [], welcome: false, goodbye: false, welcomeText: '' };
    },
    async setGroupSettings() {}
  };
  attach(socket, store, 'owner');
  return { socket, sent, getMode: () => mode };
}

async function emitMessage(harness, text, fromMe = true, jid = '15550000000@s.whatsapp.net') {
  harness.socket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{ key: { remoteJid: jid, fromMe }, message: { conversation: text } }]
  });
  await new Promise(resolve => setImmediate(resolve));
}

test('reads ephemeral wrapped message text', () => {
  assert.equal(getText({ message: { ephemeralMessage: { message: { conversation: '.ping' } } } }), '.ping');
});

test('owner can use menu in a private self chat', async () => {
  const h = makeHarness();
  await emitMessage(h, '.menu');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /RAHMAN-XMD/);
});

test('owner can switch bot mode from private chat', async () => {
  const h = makeHarness();
  await emitMessage(h, '.mode private');
  assert.equal(h.getMode(), 'private');
  assert.match(h.sent[0].payload.text, /خصوصی/);
});

test('unsupported commands receive an explicit response instead of silence', async () => {
  const h = makeHarness();
  await emitMessage(h, '.play');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /فعال نیست/);
});

test('non-owner private messages do not execute bot commands', async () => {
  const h = makeHarness();
  await emitMessage(h, '.ping', false);
  assert.equal(h.sent.length, 0);
});
