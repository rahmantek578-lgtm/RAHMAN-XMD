'use strict';

const recentMessages = new Map();
const PREFIX = '.';
const LINK_PATTERN = /(?:https?:\/\/|www\.|chat\.whatsapp\.com\/)/i;

function getText(message) {
  const body = message && message.message;
  if (!body) return '';
  return body.conversation ||
    (body.extendedTextMessage && body.extendedTextMessage.text) ||
    (body.imageMessage && body.imageMessage.caption) ||
    (body.videoMessage && body.videoMessage.caption) || '';
}
function isAdmin(metadata, jid) {
  const participant = metadata.participants.find(item => item.id === jid);
  return Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
}
function bilingual(fa, en, language) {
  return language === 'en' ? en : fa;
}
async function sendText(socket, jid, fa, en, language) {
  await socket.sendMessage(jid, { text: bilingual(fa, en, language) });
}
async function handleCommand(socket, message, settings, saveSettings) {
  const jid = message.key.remoteJid;
  const sender = message.key.participant || message.key.remoteJid;
  const text = getText(message).trim();
  if (!jid || !jid.endsWith('@g.us') || !text.startsWith(PREFIX)) return false;
  const [rawCommand, ...args] = text.slice(PREFIX.length).trim().split(/\s+/);
  const command = (rawCommand || '').toLowerCase();
  const language = settings.language === 'en' ? 'en' : 'fa';
  const metadata = await socket.groupMetadata(jid);
  const senderAdmin = isAdmin(metadata, sender);
  const botJid = socket.user && socket.user.id;
  const botAdmin = botJid ? isAdmin(metadata, botJid) : false;

  if (['menu', 'help', 'راهنما'].includes(command)) {
    await sendText(socket, jid,
      '🤖 RAHMAN-XMD | فهرست فرمان‌ها\n.ping — آزمایش ربات\n.groupinfo — معلومات گروه\n.antilink on/off — محافظت لینک\n.antispam on/off — محافظت اسپم\n.welcome on/off — پیام ورود\n.goodbye on/off — پیام خروج\n.settings — تنظیمات گروه',
      '🤖 RAHMAN-XMD | Commands\n.ping — check bot\n.groupinfo — group information\n.antilink on/off — link protection\n.antispam on/off — anti-spam\n.welcome on/off — welcome messages\n.goodbye on/off — goodbye messages\n.settings — group settings', language);
    return true;
  }
  if (command === 'ping') {
    await sendText(socket, jid, '✅ ربات فعال است.', '✅ Bot is online.', language);
    return true;
  }
  if (command === 'groupinfo') {
    await sendText(socket, jid,
      '👥 نام گروه: ' + metadata.subject + '\n👤 اعضا: ' + metadata.participants.length,
      '👥 Group: ' + metadata.subject + '\n👤 Members: ' + metadata.participants.length, language);
    return true;
  }
  if (command === 'settings') {
    await sendText(socket, jid,
      'تنظیمات گروه:\nضد لینک: ' + (settings.antilink ? 'روشن' : 'خاموش') +
      '\nضد اسپم: ' + (settings.antispam ? 'روشن' : 'خاموش') +
      '\nخوش‌آمد: ' + (settings.welcome ? 'روشن' : 'خاموش') +
      '\nخداحافظی: ' + (settings.goodbye ? 'روشن' : 'خاموش'),
      'Group settings:\nAnti-link: ' + (settings.antilink ? 'ON' : 'OFF') +
      '\nAnti-spam: ' + (settings.antispam ? 'ON' : 'OFF') +
      '\nWelcome: ' + (settings.welcome ? 'ON' : 'OFF') +
      '\nGoodbye: ' + (settings.goodbye ? 'ON' : 'OFF'), language);
    return true;
  }
  const settingNames = {
    antilink: 'antilink', antispam: 'antispam', welcome: 'welcome', goodbye: 'goodbye'
  };
  if (Object.hasOwn(settingNames, command)) {
    if (!senderAdmin) {
      await sendText(socket, jid, '❌ فقط مدیران گروه می‌توانند این تنظیم را تغییر دهند.', '❌ Only group admins can change this setting.', language);
      return true;
    }
    if (!['on', 'off'].includes((args[0] || '').toLowerCase())) {
      await sendText(socket, jid, 'روش استفاده: .' + command + ' on/off', 'Usage: .' + command + ' on/off', language);
      return true;
    }
    settings[settingNames[command]] = args[0].toLowerCase() === 'on';
    await saveSettings(jid, settings);
    await sendText(socket, jid, '✅ تنظیم ذخیره شد.', '✅ Setting saved.', language);
    return true;
  }
  return false;
}

async function handleMessage(socket, message, store) {
  if (!message || !message.message || message.key.fromMe || !message.key.remoteJid) return;
  const jid = message.key.remoteJid;
  if (!jid.endsWith('@g.us')) return;
  const settings = await store.getGroupSettings(jid);
  try {
    if (await handleCommand(socket, message, settings, store.setGroupSettings)) return;
    if (!settings.antilink && !settings.antispam) return;
    const sender = message.key.participant || '';
    const botJid = socket.user && socket.user.id;
    const metadata = await socket.groupMetadata(jid);
    if (!botJid || !isAdmin(metadata, botJid)) return;

    const body = getText(message);
    if (settings.antilink && LINK_PATTERN.test(body)) {
      await socket.sendMessage(jid, { delete: message.key });
      return;
    }
    if (settings.antispam && body.length > 0 && sender) {
      const now = Date.now();
      const key = jid + ':' + sender + ':' + body.toLowerCase();
      const previous = recentMessages.get(key) || [];
      const recent = previous.filter(time => now - time < 8000);
      recent.push(now);
      recentMessages.set(key, recent);
      if (recent.length >= 5) {
        await socket.sendMessage(jid, { delete: message.key });
        recentMessages.delete(key);
      }
      if (recentMessages.size > 5000) {
        for (const [entry, times] of recentMessages) {
          if (!times.length || now - times[times.length - 1] > 30000) recentMessages.delete(entry);
        }
      }
    }
  } catch (error) {
    console.error('Group command/moderation error:', error.message);
  }
}

function attach(socket, store) {
  socket.ev.on('messages.upsert', async event => {
    for (const message of event.messages || []) {
      await handleMessage(socket, message, store);
    }
  });
  socket.ev.on('group-participants.update', async event => {
    try {
      const settings = await store.getGroupSettings(event.id);
      const action = event.action;
      if (action !== 'add' && action !== 'remove') return;
      const enabled = action === 'add' ? settings.welcome : settings.goodbye;
      if (!enabled) return;
      const language = settings.language === 'en' ? 'en' : 'fa';
      for (const participant of event.participants || []) {
        await sendText(socket, event.id,
          action === 'add' ? 'خوش آمدی به گروه 🌟' : 'یکی از اعضا گروه را ترک کرد.',
          action === 'add' ? 'Welcome to the group 🌟' : 'A member left the group.',
          language);
      }
    } catch (error) {
      console.error('Group participant event error:', error.message);
    }
  });
}
module.exports = { attach, getText };
