'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { attach, getText, validCommandInvocation, searchCommonsMedia } = require('./commands');
const { detectPlatform, validateMediaUrl, normalizeSearchQuery } = require('./downloader');

function makeHarness(initialMode = 'public') {
  const sent = [];
  let mode = initialMode;
  const ev = new EventEmitter();
  const socket = {
    ev,
    user: { id: '15550000000@s.whatsapp.net' },
    async sendMessage(jid, payload) { sent.push({ jid, payload }); },
    async updateProfileName(name) { socket.profileName = name; },
    async groupMetadata() { return { subject: 'Test Group', participants: [ { id: '15550000000@s.whatsapp.net', admin: 'admin' }, { id: '15550000001@s.whatsapp.net', admin: null } ] }; },
    async groupParticipantsUpdate(jid, targets, action) { socket.lastGroupAction = { jid, targets, action }; },
    async groupUpdateSubject(jid, subject) { socket.lastSubject = subject; },
    async groupUpdateDescription(jid, description) { socket.lastDescription = description; },
    async groupInviteCode() { return 'testInviteCode'; },
    async groupSettingUpdate(jid, setting) { socket.lastGroupSetting = { jid, setting }; },
    async groupRevokeInvite(jid) { socket.revokedGroup = jid; },
    async groupLeave(jid) { socket.leftGroup = jid; }
  };
  let channelMenu = { key: { remoteJid: '120363000000000000@newsletter', id: 'channel-menu' }, message: { conversation: 'RAHMAN-XMD official channel menu' } };
  let autoAdsEnabled = false;
  let groupSettings = { language: 'bilingual', antilink: false, antiLinkMode: 'warn', antispam: false, antisticker: false, antiinsult: false, blockedWords: [], welcome: false, goodbye: false, welcomeText: '', goodbyeText: '', autoAds: false, antibot: false };
  const store = {
    async getChannelMenu() { return channelMenu; },
    async setChannelMenu(value) { channelMenu = value; },
    async getBotMode(accountId) { assert.equal(accountId, 'owner', 'bot mode must be read for the current WhatsApp account'); return mode; },
    async setBotMode(accountId, value) { assert.equal(accountId, 'owner', 'bot mode must be saved for the current WhatsApp account'); mode = value; },
    async getAutoAdsEnabled() { return autoAdsEnabled; },
    async setAutoAdsEnabled(value) { autoAdsEnabled = value; },
    async listAdEnabledGroups() { return groupSettings.autoAds ? ['12345@g.us'] : []; },
    async getGroupSettings() { return { ...groupSettings }; },
    async setGroupSettings(_ownerId, _jid, value) { groupSettings = { ...value }; },
    getGroupSettingsSnapshot() { return { ...groupSettings }; }
  };
  attach(socket, store, 'owner');
  return { socket, sent, getMode: () => mode, getAutoAdsEnabled: () => autoAdsEnabled, getGroupSettings: () => ({ ...groupSettings }), setGroupSettings: value => { groupSettings = { ...groupSettings, ...value }; } };
}

async function emitMessage(harness, text, fromMe = true, jid = '15550000000@s.whatsapp.net') {
  harness.socket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{ key: { remoteJid: jid, fromMe, ...(jid.endsWith('@g.us') ? { participant: '15550000000@s.whatsapp.net' } : {}) }, message: { conversation: text } }]
  });
  await new Promise(resolve => setImmediate(resolve));
}

async function emitMentionCommand(harness, text, target, jid = '12345@g.us') {
  harness.socket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { remoteJid: jid, participant: '15550000000@s.whatsapp.net', fromMe: true },
      message: { extendedTextMessage: { text, contextInfo: { mentionedJid: [target] } } }
    }]
  });
  await new Promise(resolve => setImmediate(resolve));
}

async function emitMemberCommand(harness, text, sender, jid = '12345@g.us') {
  harness.socket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{
      key: { remoteJid: jid, participant: sender, fromMe: false },
      message: { conversation: text }
    }]
  });
  await new Promise(resolve => setImmediate(resolve));
}

test('media downloader validates secure links for supported platforms only', () => {
  assert.equal(detectPlatform('https://www.youtube.com/watch?v=abc123'), 'youtube');
  assert.equal(detectPlatform('https://youtu.be/abc123'), 'youtube');
  assert.equal(detectPlatform('https://www.tiktok.com/@user/video/123'), 'tiktok');
  assert.equal(detectPlatform('https://www.instagram.com/reel/abc123/'), 'instagram');
  assert.equal(validateMediaUrl('http://www.youtube.com/watch?v=abc123'), false);
  assert.equal(validateMediaUrl('https://example.com/file.mp4'), false);
  assert.equal(validateMediaUrl('https://www.youtube.com.evil.example/watch?v=abc123'), false);
  assert.equal(validateMediaUrl('https://user:pass@youtube.com/watch?v=abc123'), false);
});

test('Persian image, audio, and video search aliases accept titles with dot prefix', () => {
  assert.equal(validCommandInvocation('image', ['کوه', 'افغانستان'], { message: { conversation: '.عکس کوه افغانستان' } }), true);
  assert.equal(validCommandInvocation('play', ['آهنگ', 'آزاد'], { message: { conversation: '.آهنگ آهنگ آزاد' } }), true);
  assert.equal(validCommandInvocation('video', ['طبیعت', 'افغانستان'], { message: { conversation: '.ویدیو طبیعت افغانستان' } }), true);
  assert.equal(validCommandInvocation('video', ['https://www.youtube.com/watch?v=abc123'], { message: { conversation: '.ویدیو https://www.youtube.com/watch?v=abc123' } }), true);
  assert.equal(validCommandInvocation('image', [], { message: { conversation: '.عکس' } }), false);
});

test('open audio search retries shorter titles and returns license attribution', async () => {
  const originalFetch = global.fetch;
  const requested = [];
  global.fetch = async url => {
    requested.push(String(url));
    return {
      ok: true,
      async json() {
        if (requested.length === 1) return { query: { pages: {} } };
        return {
          query: {
            pages: {
              42: {
                title: 'File:Open licensed sample song.mp3',
                imageinfo: [{
                  url: 'https://upload.wikimedia.org/example/open-song.mp3',
                  mime: 'audio/mpeg',
                  size: 1024 * 1024,
                  extmetadata: {
                    LicenseShortName: { value: 'CC BY-SA 4.0' },
                    Artist: { value: 'Open Artist' }
                  }
                }]
              }
            }
          }
        };
      }
    };
  };
  try {
    const result = await searchCommonsMedia('open licensed sample song track', 'audio');
    assert.equal(requested.length, 2, 'a shorter title should be tried when the full title has no result');
    assert.equal(result.mime, 'audio/mpeg');
    assert.equal(result.license, 'CC BY-SA 4.0');
    assert.equal(result.artist, 'Open Artist');
    assert.match(result.source, /commons\.wikimedia\.org\/wiki\//);
  } finally {
    global.fetch = originalFetch;
  }
});

test('download commands reject unsupported domains with a clear bilingual reply', async () => {
  const h = makeHarness();
  await emitMessage(h, '.play https://example.com/audio.mp3');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /لینک معتبر نیست/);
  assert.match(h.sent[0].payload.text, /Invalid link/);
});


test('play and video accept search titles while platform download commands require public URLs', () => {
  assert.equal(validCommandInvocation('play', ['Believer', 'Imagine', 'Dragons'], { message: { conversation: '.play Believer Imagine Dragons' } }), true);
  assert.equal(validCommandInvocation('play', ['https://www.youtube.com/watch?v=abc123'], { message: { conversation: '.play https://www.youtube.com/watch?v=abc123' } }), true);
  assert.equal(validCommandInvocation('video', ['Believer'], { message: { conversation: '.video Believer' } }), true);
  assert.equal(validCommandInvocation('yt', ['Believer'], { message: { conversation: '.yt Believer' } }), false);
});

test('song search query normalization rejects empty, URL, oversized, and multiline input', () => {
  assert.equal(normalizeSearchQuery('  Believer   Imagine Dragons  '), 'Believer Imagine Dragons');
  assert.equal(normalizeSearchQuery('https://youtube.com/watch?v=abc'), '');
  assert.equal(normalizeSearchQuery('   '), '');
  assert.equal(normalizeSearchQuery('line one' + String.fromCharCode(10) + 'line two'), '');
  assert.equal(normalizeSearchQuery('x'.repeat(181)), '');
});

test('reads ephemeral wrapped message text', () => {
  assert.equal(getText({ message: { ephemeralMessage: { message: { conversation: '.ping' } } } }), '.ping');
});

test('owner receives the full command menu as text with the panel logo preview in one message', async () => {
  const h = makeHarness();
  await emitMessage(h, '.menu');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(h.sent.length, 1);
  assert.equal(typeof h.sent[0].payload.text, 'string');
  assert.ok(h.sent[0].payload.text.includes('┃ .ai       ⟡ .هوش'));
  assert.ok(h.sent[0].payload.text.includes('.settings'));
  assert.ok(Buffer.isBuffer(h.sent[0].payload.contextInfo.externalAdReply.thumbnail), 'panel logo must be attached as the preview thumbnail');
  assert.equal(h.sent[0].payload.templateButtons[0].urlButton.displayText, '📢 مشاهده کانال');
  assert.equal(h.sent[0].payload.contextInfo.externalAdReply.sourceUrl, undefined);
  assert.equal(h.sent[0].payload.templateButtons[0].urlButton.url, 'https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m');
  assert.equal(h.sent[0].payload.image, undefined);
});

test('short .m command sends the text menu with logo preview once', async () => {
  const h = makeHarness();
  await emitMessage(h, '.m');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /𝐍𝐄𝐗𝐓 𝐆𝐄𝐍𝐄𝐑𝐀𝐓𝐈𝐎𝐍 𝐁𝐎𝐓/);
  assert.ok(Buffer.isBuffer(h.sent[0].payload.contextInfo.externalAdReply.thumbnail));
});

test('owner can switch bot mode from private chat', async () => {
  const h = makeHarness();
  await emitMessage(h, '.mode private');
  assert.equal(h.getMode(), 'private');
  assert.match(h.sent[0].payload.text, /خصوصی/);
});

test('alive command reports bot uptime', async () => {
  const h = makeHarness();
  await emitMessage(h, '.alive');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /فعال است/);
});

test('repo command returns the RAHMAN-XMD repository', async () => {
  const h = makeHarness();
  await emitMessage(h, '.repo');
  assert.match(h.sent[0].payload.text, /github.com\/rahmantek578-lgtm\/RAHMAN-XMD/);
});

test('jid command returns the current chat identifier', async () => {
  const h = makeHarness();
  await emitMessage(h, '.jid');
  assert.match(h.sent[0].payload.text, /15550000000@s.whatsapp.net/);
});

test('incomplete commands receive usage guidance', async () => {
  const h = makeHarness();
  await emitMessage(h, '.play');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /روش استفاده نادرست است/);
  assert.match(h.sent[0].payload.text, /\.play نام آهنگ/);
});

test('a no-argument command with extra text receives usage guidance', async () => {
  const h = makeHarness();
  await emitMessage(h, '.ping please');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /روش استفاده نادرست است/);
});

test('ordinary text containing a command name is ignored', async () => {
  const h = makeHarness();
  await emitMessage(h, 'hello .ping');
  assert.equal(h.sent.length, 0);
});

test('an exact registered command still works', async () => {
  const h = makeHarness();
  await emitMessage(h, '.ping');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /ربات فعال است/);
});

test('link and ginfo aliases are routed to their group commands', async () => {
  const h = makeHarness();
  await emitMessage(h, '.ginfo', true, '12345@g.us');
  assert.match(h.sent[0].payload.text, /Test Group/);
  h.sent.length = 0;
  await emitMessage(h, '.link', true, '12345@g.us');
  assert.ok(h.sent[0].payload.text.includes('https://chat.whatsapp.com/testInviteCode'));
});

test('antilink warn and kick modes can be selected and persisted', async () => {
  const h = makeHarness();
  await emitMessage(h, '.antilink warn', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, true);
  assert.equal(h.getGroupSettings().antiLinkMode, 'warn');
  await emitMessage(h, '.antilink kick', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, true);
  assert.equal(h.getGroupSettings().antiLinkMode, 'kick');
});

test('new group security switches are persisted with explicit confirmations', async () => {
  const h = makeHarness();
  for (const command of ['.antisticker on', '.antibadsticker on', '.antibadvideo on']) {
    await emitMessage(h, command, true, '12345@g.us');
  }
  const settings = h.getGroupSettings();
  assert.equal(settings.antisticker, true);
  assert.equal(settings.antibadsticker, true);
  assert.equal(settings.antibadvideo, true);
  assert.match(h.sent[0].payload.text, /حالت ضد استیکر/);
  assert.match(h.sent[1].payload.text, /استیکر خراب/);
  assert.match(h.sent[2].payload.text, /ویدیوی خراب/);
});

test('admins can add a mentioned member to the persistent link allowlist', async () => {
  const h = makeHarness();
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.linkallow add @15550000001', contextInfo: { mentionedJid: ['15550000001@s.whatsapp.net'] } } }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.getGroupSettings().linkAllowedUsers, ['15550000001@s.whatsapp.net']);
  assert.match(h.sent[0].payload.text, /اجازه ارسال لینک/);
});

test('English anti-link commands activate, disable, and select warning mode', async () => {
  const h = makeHarness();
  await emitMessage(h, '.antilink on', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, true);
  assert.match(h.sent.at(-1).payload.text, /ضدلینک فعال شد/);
  await emitMessage(h, '.antilink warn', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antiLinkMode, 'warn');
  await emitMessage(h, '.antilink off', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, false);
});

test('English security commands activate anti-spam and anti-insult', async () => {
  const h = makeHarness();
  await emitMessage(h, '.antispam on', true, '12345@g.us');
  await emitMessage(h, '.antiinsult on', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antispam, true);
  assert.equal(h.getGroupSettings().antiinsult, true);
});

test('Anti-Bot member list is stored through the group settings handler', async () => {
  const h = makeHarness();
  await emitMentionCommand(h, '.antibot add @15550000001', '15550000001@s.whatsapp.net');
  assert.equal(h.getGroupSettings().antibot, false);
  assert.deepEqual(h.getGroupSettings().antiBotUsers, ['15550000001@s.whatsapp.net']);
});

test('member warnings persist and the third warning removes a regular member', async () => {
  const h = makeHarness();
  const target = '15550000001@s.whatsapp.net';
  await emitMentionCommand(h, '.warn @15550000001 first reason', target);
  await emitMentionCommand(h, '.warn @15550000001 second reason', target);
  assert.equal(h.getGroupSettings().warningCounts[target], 2);
  await emitMentionCommand(h, '.warnings @15550000001', target);
  assert.match(h.sent.at(-1).payload.text, /2 از ۳/);
  await emitMentionCommand(h, '.warn @15550000001 third reason', target);
  assert.equal(h.socket.lastGroupAction.action, 'remove');
  assert.deepEqual(h.socket.lastGroupAction.targets, [target]);
  assert.equal(h.getGroupSettings().warningCounts[target], 3);
});

test('font command returns styled text', async () => {
  const h = makeHarness();
  await emitMessage(h, '.font Hello');
  assert.ok(h.sent[0].payload.text.startsWith('𝗛𝗲𝗹𝗹𝗼'));
});

test('delete command deletes the replied-to message', async () => {
  const h = makeHarness();
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.del', contextInfo: { stanzaId: 'quoted-message-id', participant: '15550000001@s.whatsapp.net' } } }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sent[0].payload.delete.id, 'quoted-message-id');
  assert.equal(h.sent[0].payload.delete.remoteJid, '12345@g.us');
});

test('group tagall mentions all group members', async () => {
  const h = makeHarness();
  await emitMessage(h, '.tagall', true, '12345@g.us');
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].payload.mentions, ['15550000001@s.whatsapp.net']);
});

test('group promote calls the Baileys participant action', async () => {
  const h = makeHarness();
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true }, message: { extendedTextMessage: { text: '.promote', contextInfo: { mentionedJid: ['15550000001@s.whatsapp.net'] } } } }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.socket.lastGroupAction, { jid: '12345@g.us', targets: ['15550000001@s.whatsapp.net'], action: 'promote' });
});

test('group mute restricts messages to admins', async () => {
  const h = makeHarness();
  await emitMessage(h, '.mute', true, '12345@g.us');
  assert.deepEqual(h.socket.lastGroupSetting, { jid: '12345@g.us', setting: 'announcement' });
});

test('group revoke resets the invite link', async () => {
  const h = makeHarness();
  await emitMessage(h, '.revoke', true, '12345@g.us');
  assert.equal(h.socket.revokedGroup, '12345@g.us');
});

test('any user can request the text menu with logo preview in public mode', async () => {
  const h = makeHarness();
  await emitMessage(h, '.menu', false, '15550000001@s.whatsapp.net');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(h.sent.length, 1);
  assert.equal(typeof h.sent[0].payload.text, 'string');
  assert.ok(Buffer.isBuffer(h.sent[0].payload.contextInfo.externalAdReply.thumbnail));
});

test('public menu hides the channel URL and shows a working channel button', async () => {
  const h = makeHarness('public');
  await emitMessage(h, '.menu', false, '15550000001@s.whatsapp.net');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(h.sent.length, 1);
  assert.ok(!h.sent[0].payload.text.includes('https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'));
  assert.equal(h.sent[0].payload.templateButtons[0].urlButton.displayText, '📢 مشاهده کانال');
  assert.equal(h.sent[0].payload.templateButtons[0].urlButton.url, 'https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m');
  assert.equal(h.sent[0].payload.contextInfo.externalAdReply.sourceUrl, undefined);
  assert.ok(Buffer.isBuffer(h.sent[0].payload.contextInfo.externalAdReply.thumbnail));
});

test('non-owner private commands are blocked in private mode', async () => {
  const h = makeHarness('private');
  await emitMessage(h, '.menu', false, '15550000001@s.whatsapp.net');
  assert.equal(h.sent.length, 0);
});

test('private mode allows group admins to use admin commands', async () => {
  const h = makeHarness('private');
  await emitMemberCommand(h, '.antilink on', '15550000000@s.whatsapp.net');
  assert.equal(h.getGroupSettings().antilink, true);
  assert.match(h.sent.at(-1).payload.text, /ضدلینک فعال شد/);
});

test('group admin checks resolve the bot LID to its phone JID', async () => {
  const h = makeHarness();
  h.socket.user = { id: '99887766@lid' };
  h.socket.signalRepository = {
    lidMapping: {
      async getPNForLID(lid) {
        assert.equal(lid, '99887766@lid');
        return '15550000000@s.whatsapp.net';
      }
    }
  };
  await emitMemberCommand(h, '.antilink on', '15550000000@s.whatsapp.net');
  assert.equal(h.getGroupSettings().antilink, true);
  assert.match(h.sent.at(-1).payload.text, /ضدلینک فعال شد/);
});

test('private mode blocks regular users from all commands in groups', async () => {
  const h = makeHarness('private');
  await emitMemberCommand(h, '.antilink on', '15550000001@s.whatsapp.net');
  await emitMemberCommand(h, '.menu', '15550000001@s.whatsapp.net');
  await emitMemberCommand(h, '.ping', '15550000001@s.whatsapp.net');
  assert.equal(h.getGroupSettings().antilink, false);
  assert.equal(h.sent.length, 0);
});

test('only group admins can customize welcome and goodbye messages', async () => {
  const h = makeHarness();
  await emitMessage(h, '.setwelcome Welcome {user}', true, '12345@g.us');
  await emitMessage(h, '.setgoodbye Goodbye {user}', true, '12345@g.us');
  assert.equal(h.getGroupSettings().welcomeText, 'Welcome {user}');
  assert.equal(h.getGroupSettings().goodbyeText, 'Goodbye {user}');
  h.sent.length = 0;
  await emitMemberCommand(h, '.setwelcome Not allowed', '15550000001@s.whatsapp.net');
  await emitMemberCommand(h, '.setgoodbye Not allowed', '15550000001@s.whatsapp.net');
  assert.equal(h.getGroupSettings().welcomeText, 'Welcome {user}');
  assert.equal(h.getGroupSettings().goodbyeText, 'Goodbye {user}');
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[0].payload.text, /فقط مدیران همین گروه/);
  assert.match(h.sent[1].payload.text, /فقط مدیران همین گروه/);
});

test('only group admins can enable welcome and goodbye', async () => {
  const h = makeHarness();
  await emitMessage(h, '.welcome on', true, '12345@g.us');
  await emitMessage(h, '.goodbye on', true, '12345@g.us');
  assert.equal(h.getGroupSettings().welcome, true);
  assert.equal(h.getGroupSettings().goodbye, true);
  h.sent.length = 0;
  await emitMemberCommand(h, '.welcome off', '15550000001@s.whatsapp.net');
  await emitMemberCommand(h, '.goodbye off', '15550000001@s.whatsapp.net');
  assert.equal(h.getGroupSettings().welcome, true);
  assert.equal(h.getGroupSettings().goodbye, true);
  assert.equal(h.sent.length, 2);
});

test('non-admin group members cannot run admin commands in public mode', async () => {
  const h = makeHarness('public');
  await emitMemberCommand(h, '.antilink on', '15550000001@s.whatsapp.net');
  await emitMemberCommand(h, '.antispam on', '15550000001@s.whatsapp.net');
  assert.equal(h.getGroupSettings().antilink, false);
  assert.equal(h.getGroupSettings().antispam, false);
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[0].payload.text, /فقط مدیران همین گروه/);
});

test('admin commands are blocked until the bot account itself is a group admin', async () => {
  const h = makeHarness('public');
  h.socket.groupMetadata = async () => ({
    subject: 'Test Group',
    participants: [
      { id: '15550000000@s.whatsapp.net', admin: null },
      { id: '15550000001@s.whatsapp.net', admin: 'admin' }
    ]
  });
  await emitMemberCommand(h, '.antilink on', '15550000001@s.whatsapp.net');
  assert.equal(h.getGroupSettings().antilink, false);
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /خود RAHMAN-XMD را مدیر همین گروه کنید/);
});

test('private mode still moderates ordinary group messages', async () => {
  const h = makeHarness('private');
  h.setGroupSettings({ antilink: true, antiLinkMode: 'warn' });
  await emitMemberCommand(h, 'https://example.com', '15550000001@s.whatsapp.net');
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.remoteJid, '12345@g.us');
  assert.match(h.sent[1].payload.text, /ارسال لینک بدون اجازه مدیران ممنوع است/);
});

test('legacy hard-coded creator numbers cannot bypass private mode', async () => {
  for (const number of ['93770075129', '93794411265']) {
    const h = makeHarness('private');
    await emitMessage(h, '.menu', false, number + '@s.whatsapp.net');
    assert.equal(h.sent.length, 0);
  }
});

test('private mode does not give group admins public user commands', async () => {
  const h = makeHarness('private');
  await emitMemberCommand(h, '.menu', '15550000000@s.whatsapp.net');
  await emitMemberCommand(h, '.ping', '15550000000@s.whatsapp.net');
  assert.equal(h.sent.length, 0);
});

test('public mode allows regular users to use public commands', async () => {
  const h = makeHarness('public');
  await emitMemberCommand(h, '.menu', '15550000001@s.whatsapp.net');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(h.sent.length, 1);
  assert.equal(typeof h.sent[0].payload.text, 'string', 'public group menu must remain real text');
  assert.ok(Buffer.isBuffer(h.sent[0].payload.contextInfo.externalAdReply.thumbnail));
});

test('group kick accepts a mentioned member and removes them', async () => {
  const h = makeHarness();
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.kick @15550000001', contextInfo: { mentionedJid: ['15550000001@s.whatsapp.net'] } } }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.socket.lastGroupAction, { jid: '12345@g.us', targets: ['15550000001@s.whatsapp.net'], action: 'remove' });
});

test('group demote accepts a mentioned member and removes admin role', async () => {
  const h = makeHarness();
  h.socket.groupMetadata = async () => ({ subject: 'Test Group', participants: [ { id: '15550000000@s.whatsapp.net', admin: 'admin' }, { id: '15550000001@s.whatsapp.net', admin: 'admin' } ] });
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.demote @15550000001', contextInfo: { mentionedJid: ['15550000001@s.whatsapp.net'] } } }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.socket.lastGroupAction, { jid: '12345@g.us', targets: ['15550000001@s.whatsapp.net'], action: 'demote' });
});


test('strict anti-link mode confirms strict state and removes unallowed link senders', async () => {
  const h = makeHarness();
  await emitMessage(h, '.antilink kick', true, '12345@g.us');
  assert.match(h.sent.at(-1).payload.text, /حالت ضدلینک سخت‌گیرانه فعال شد/);
  h.sent.length = 0;
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000001@s.whatsapp.net', fromMe: false, id: 'link-message' },
    message: { conversation: 'https://example.com' }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.id, 'link-message');
  assert.deepEqual(h.socket.lastGroupAction, { jid: '12345@g.us', targets: ['15550000001@s.whatsapp.net'], action: 'remove' });
  assert.deepEqual(h.sent[1].payload.mentions, ['15550000001@s.whatsapp.net']);
  assert.match(h.sent[1].payload.text, /RAHMAN-XMD/);
});

test('warning anti-link mode deletes and mentions without removing the member', async () => {
  const h = makeHarness();
  await emitMessage(h, '.antilink warn', true, '12345@g.us');
  h.sent.length = 0;
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000001@s.whatsapp.net', fromMe: false, id: 'warn-link' },
    message: { conversation: 'https://example.com' }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.id, 'warn-link');
  assert.deepEqual(h.sent[1].payload.mentions, ['15550000001@s.whatsapp.net']);
  assert.equal(h.socket.lastGroupAction, undefined);
  assert.match(h.sent[1].payload.text, /در حالت هشدار از گروه اخراج نمی‌شوید/);
});

test('a non-admin member with admin-granted link permission is exempt', async () => {
  const h = makeHarness();
  await emitMessage(h, '.antilink kick', true, '12345@g.us');
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.linkallow add @15550000001', contextInfo: { mentionedJid: ['15550000001@s.whatsapp.net'] } } }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  h.sent.length = 0;
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000001@s.whatsapp.net', fromMe: false, id: 'allowed-link' },
    message: { conversation: 'https://example.com' }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sent.length, 0);
  assert.equal(h.socket.lastGroupAction, undefined);
});

test('advertising control commands are no longer available in WhatsApp', async () => {
  const h = makeHarness();
  await emitMessage(h, '.autoad on');
  await emitMessage(h, '.rahmanad on', true, '12345@g.us');
  assert.equal(h.sent.length, 0);
});


test('sticker command explains how to use it when no image is attached or quoted', async () => {
  const h = makeHarness();
  await emitMessage(h, '.sticker');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /Reply to an image or video/);
});

test('anti-insult detects blocked words anywhere in Persian messages including spaced and Arabic variants', async () => {
  const h = makeHarness();
  await emitMessage(h, '.badword add دشنام', true, '12345@g.us');
  await emitMessage(h, '.antiinsult on', true, '12345@g.us');
  h.sent.length = 0;
  await emitMemberCommand(h, 'سلام دوست من، د ش نام گفتی؟', '15550000001@s.whatsapp.net');
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.remoteJid, '12345@g.us');
  assert.equal(h.sent[0].payload.delete.participant, '15550000001@s.whatsapp.net');
  assert.match(h.sent[1].payload.text, /هشدار ضد دشنام/);
});

test('welcome and goodbye events mention the correct member and personalize owner templates', async () => {
  const h = makeHarness();
  h.setGroupSettings({
    welcome: true,
    goodbye: true,
    welcomeText: 'Welcome {user}!',
    goodbyeText: 'Goodbye {name}!'
  });
  h.socket.ev.emit('group-participants.update', {
    id: '12345@g.us',
    action: 'add',
    participants: ['15550000001@s.whatsapp.net']
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /Welcome @15550000001!/);
  assert.deepEqual(h.sent[0].payload.mentions, ['15550000001@s.whatsapp.net']);
  h.sent.length = 0;
  h.socket.ev.emit('group-participants.update', {
    id: '12345@g.us',
    action: 'remove',
    participants: ['15550000001@s.whatsapp.net']
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /Goodbye @15550000001!/);
  assert.deepEqual(h.sent[0].payload.mentions, ['15550000001@s.whatsapp.net']);
});


test('group language can be selected and persists Persian, English, or bilingual replies', async () => {
  const h = makeHarness();
  await emitMessage(h, '.lang fa', true, '12345@g.us');
  assert.equal(h.getGroupSettings().language, 'fa');
  assert.match(h.sent.at(-1).payload.text, /زبان فارسی فعال شد/);
  assert.doesNotMatch(h.sent.at(-1).payload.text, /Persian and English replies enabled/);

  await emitMessage(h, '.lang en', true, '12345@g.us');
  assert.equal(h.getGroupSettings().language, 'en');
  assert.match(h.sent.at(-1).payload.text, /English replies enabled/);
  assert.doesNotMatch(h.sent.at(-1).payload.text, /زبان انگلیسی فعال شد/);

  await emitMessage(h, '.lang bilingual', true, '12345@g.us');
  assert.equal(h.getGroupSettings().language, 'bilingual');
  assert.match(h.sent.at(-1).payload.text, /پاسخ‌های فارسی و انگلیسی فعال شد/);
  assert.match(h.sent.at(-1).payload.text, /Persian and English replies enabled/);
  await emitMessage(h, '.settings', true, '12345@g.us');
  assert.match(h.sent.at(-1).payload.text, /Reply language: Persian and English/);
});


test('broken-sticker filter explains that AI content review needs an API key', async () => {
  const previous = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const h = makeHarness();
    await emitMessage(h, '.antibadsticker on', true, '12345@g.us');
    assert.equal(h.getGroupSettings().antibadsticker, true);
    assert.match(h.sent.at(-1).payload.text, /بررسی محتوای توهین‌آمیز به کلید هوش مصنوعی نیاز دارد/);
    assert.match(h.sent.at(-1).payload.text, /AI content review requires an API key/);
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});


test('anti-link moderation uses the selected English group language', async () => {
  const h = makeHarness();
  await emitMessage(h, '.lang en', true, '12345@g.us');
  await emitMessage(h, '.antilink warn', true, '12345@g.us');
  h.sent.length = 0;
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: '12345@g.us', participant: '15550000001@s.whatsapp.net', fromMe: false, id: 'english-link' },
    message: { conversation: 'https://example.com' }
  }] });
  await new Promise(resolve => setImmediate(resolve));
  const warning = h.sent.at(-1).payload.text;
  assert.match(warning, /Posting links without admin permission is not allowed/);
  assert.doesNotMatch(warning, /ارسال لینک بدون اجازه مدیران/);
  assert.match(warning, /Official RAHMAN-XMD channel/);
});


test('default welcome and goodbye messages follow the selected group language', async () => {
  const h = makeHarness();
  h.setGroupSettings({ language: 'en', welcome: true, goodbye: true, welcomeText: '', goodbyeText: '' });
  h.socket.ev.emit('group-participants.update', { id: '12345@g.us', action: 'add', participants: ['15550000001@s.whatsapp.net'] });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(h.sent[0].payload.text, /Welcome @15550000001 to the group/);
  assert.doesNotMatch(h.sent[0].payload.text, /خوش آمدی/);
  assert.match(h.sent[0].payload.text, /Official RAHMAN-XMD channel/);
  assert.doesNotMatch(h.sent[0].payload.text, /کانال رسمی RAHMAN-XMD/);
});

test('anti-spam counters are scoped to the active WhatsApp account and delete the sixth rapid message', async () => {
  const h = makeHarness();
  h.setGroupSettings({ antispam: true });
  for (let i = 0; i < 5; i++) {
    await emitMemberCommand(h, 'rapid message ' + i, '15550000001@s.whatsapp.net');
  }
  assert.equal(h.sent.length, 0);
  await emitMemberCommand(h, 'rapid message 6', '15550000001@s.whatsapp.net');
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.remoteJid, '12345@g.us');
  assert.equal(h.sent[0].payload.delete.participant, '15550000001@s.whatsapp.net');
  assert.match(h.sent[1].payload.text, /هشدار ضد اسپم/);
  assert.match(h.sent[1].payload.text, /Anti-spam warning/);
});

test('anti-spam counts sticker-only messages without captions', async () => {
  const h = makeHarness();
  h.setGroupSettings({ antispam: true });
  for (let i = 0; i < 6; i++) {
    h.socket.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [{
        key: {
          remoteJid: '12345@g.us',
          participant: '15550000001@s.whatsapp.net',
          fromMe: false,
          id: 'sticker-spam-' + i
        },
        message: {
          stickerMessage: {
            mimetype: 'image/webp',
            fileLength: 128,
            mediaKey: Buffer.from('test-media-key')
          }
        }
      }]
    });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.id, 'sticker-spam-5');
  assert.match(h.sent[1].payload.text, /هشدار ضد اسپم/);
  assert.match(h.sent[1].payload.text, /Anti-spam warning/);
});

test('badword list and clear commands manage the group blocklist', async () => {
  const h = makeHarness();
  await emitMessage(h, '.badword add دشنام', true, '12345@g.us');
  await emitMessage(h, '.badword add insult', true, '12345@g.us');
  h.sent.length = 0;
  await emitMessage(h, '.badword list', true, '12345@g.us');
  assert.match(h.sent.at(-1).payload.text, /دشنام/);
  assert.match(h.sent.at(-1).payload.text, /insult/);
  await emitMessage(h, '.badword clear', true, '12345@g.us');
  assert.deepEqual(h.getGroupSettings().blockedWords, []);
  assert.match(h.sent.at(-1).payload.text, /تمام واژه‌های ممنوع پاک شدند/);
});


test('anti-insult does not delete long normal text because a blocked word is only a substring', async () => {
  const h = makeHarness();
  await emitMessage(h, '.badword add ass', true, '12345@g.us');
  await emitMessage(h, '.antiinsult on', true, '12345@g.us');
  h.sent.length = 0;
  await emitMemberCommand(h, 'This is a long ordinary message about classes, assignments, and assistance for everyone in the classroom.', '15550000001@s.whatsapp.net');
  assert.equal(h.sent.length, 0);
});

test('anti-insult still detects a complete blocked word in a long message', async () => {
  const h = makeHarness();
  await emitMessage(h, '.badword add دشنام', true, '12345@g.us');
  await emitMessage(h, '.antiinsult on', true, '12345@g.us');
  h.sent.length = 0;
  await emitMemberCommand(h, 'سلام دوستان، این یک پیام طولانی است و در پایان دشنام گفته شد.', '15550000001@s.whatsapp.net');
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].payload.delete.remoteJid, '12345@g.us');
  assert.match(h.sent[1].payload.text, /هشدار ضد دشنام/);
});

test('Persian aliases work with the required dot prefix across bot and group commands', async () => {
  const h = makeHarness();
  await emitMessage(h, '.پینگ');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /ربات فعال است/);

  h.sent.length = 0;
  await emitMessage(h, '.ضدلینک حالت هشدار', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, true);
  assert.equal(h.getGroupSettings().antiLinkMode, 'warn');

  await emitMessage(h, '.ضداسپم روشن', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antispam, true);

  await emitMessage(h, '.حالت خصوصی');
  assert.equal(h.getMode(), 'private');
});

test('Persian command words without the dot prefix are ordinary text', async () => {
  const h = makeHarness();
  await emitMessage(h, 'پینگ');
  await emitMessage(h, 'ضدلینک روشن', true, '12345@g.us');
  assert.equal(h.sent.length, 0);
  assert.equal(h.getGroupSettings().antilink, false);
});


test('promote and demote accept a quoted participant as well as a mention', async () => {
  const h = makeHarness();
  const quoted = {
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.promote', contextInfo: { participant: '15550000001@s.whatsapp.net', quotedMessage: { conversation: 'hello' } } } }
  };
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [quoted] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.socket.lastGroupAction, {
    jid: '12345@g.us', targets: ['15550000001@s.whatsapp.net'], action: 'promote'
  });

  h.socket.groupMetadata = async () => ({
    subject: 'Test Group',
    participants: [
      { id: '15550000000@s.whatsapp.net', admin: 'admin' },
      { id: '15550000001@s.whatsapp.net', admin: null },
      { id: '15550000002@s.whatsapp.net', admin: 'admin' }
    ]
  });
  const demote = {
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.demote', contextInfo: { participant: '15550000002@s.whatsapp.net', quotedMessage: { conversation: 'hello' } } } }
  };
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [demote] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.socket.lastGroupAction, {
    jid: '12345@g.us', targets: ['15550000002@s.whatsapp.net'], action: 'demote'
  });
});

test('Persian spaced unmute and mention-all commands are accepted', async () => {
  const h = makeHarness();
  await emitMessage(h, '.رفع سکوت', true, '12345@g.us');
  assert.deepEqual(h.socket.lastGroupSetting, { jid: '12345@g.us', setting: 'not_announcement' });

  h.sent.length = 0;
  await emitMessage(h, '.منشن همه', true, '12345@g.us');
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].payload.mentions, ['15550000001@s.whatsapp.net']);
});

test('short off commands disable group protections', async () => {
  const h = makeHarness();
  h.setGroupSettings({ antilink: true });
  await emitMessage(h, '.خاموش ضد لینک', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, false);
});


test('dice command returns a bilingual six-sided result', async () => {
  const h = makeHarness();
  await emitMessage(h, '.تاس');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /تاس RAHMAN-XMD/);
  assert.match(h.sent[0].payload.text, /RAHMAN-XMD dice/);
  assert.match(h.sent[0].payload.text, /[1-6]/);
});


test('Pashto command aliases and Pashto language setting are accepted', async () => {
  const h = makeHarness();
  await emitMessage(h, '.پنګ');
  assert.match(h.sent[0].payload.text, /Bot is online/);

  h.sent.length = 0;
  await emitMessage(h, '.lang ps', true, '12345@g.us');
  assert.equal(h.getGroupSettings().language, 'ps');
  assert.match(h.sent[0].payload.text, /Pashto command aliases enabled/);
});

test('Persian and Pashto off words disable link and spam protections', async () => {
  const h = makeHarness();
  h.setGroupSettings({ antilink: true, antispam: true });
  await emitMessage(h, '.ضد لینک آف', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, false);

  h.setGroupSettings({ antispam: true });
  await emitMessage(h, '.ضد اسپم اف', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antispam, false);

  h.setGroupSettings({ antilink: true });
  await emitMessage(h, '.د لینک ضد بند', true, '12345@g.us');
  assert.equal(h.getGroupSettings().antilink, false);
});

test('short .ادمین command promotes the replied-to member', async () => {
  const h = makeHarness();
  const message = {
    key: { remoteJid: '12345@g.us', participant: '15550000000@s.whatsapp.net', fromMe: true },
    message: { extendedTextMessage: { text: '.ادمین', contextInfo: { participant: '15550000001@s.whatsapp.net', quotedMessage: { conversation: 'hello' } } } }
  };
  h.socket.ev.emit('messages.upsert', { type: 'notify', messages: [message] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.socket.lastGroupAction, {
    jid: '12345@g.us', targets: ['15550000001@s.whatsapp.net'], action: 'promote'
  });
});

test('Pashto coin alias produces a coin toss result', async () => {
  const h = makeHarness();
  await emitMessage(h, '.سکه');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /RAHMAN-XMD coin/);
  assert.match(h.sent[0].payload.text, /Heads|Tails/);
});


test('Persian rock paper scissors game plays against the bot', async () => {
  const h = makeHarness();
  await emitMessage(h, '.بازی سنگ');
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].payload.text, /سنگ، کاغذ، قیچی/);
  assert.match(h.sent[0].payload.text, /انتخاب ربات/);
  assert.match(h.sent[0].payload.text, /برنده|مساوی/);
});
