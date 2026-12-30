'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const sharp = require('sharp');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { detectPlatform, validateMediaUrl, normalizeSearchQuery, downloadMedia, cleanupDownload } = require('./downloader');
const recentMessages = new Map();
const antiBotTimers = new Map();
const PREFIX = '.';

// In private mode, only group administrators may use group-management commands.
// Ordinary users cannot run public/user commands such as .menu or .ping.
const PRIVATE_MODE_ADMIN_COMMANDS = new Set([
  'groupinfo', 'ginfo', 'admins', 'mute', 'unmute', 'revoke', 'linkgroup', 'link',
  'promote', 'demote', 'kick', 'k', 'tagall', 'hidetag', 'add', 'groupname',
  'groupdesc', 'setgrouppic', 'setbotpic', 'warn', 'warnings', 'resetwarn', 'badword', 'antilink',
  'linkallow', 'antibot', 'antispam', 'antisticker', 'antibadsticker',
  'antibadvideo', 'antiinsult', 'welcome', 'goodbye', 'setwelcome', 'setgoodbye',
  'settings', 'lang'
]);

// Commands that change group state or manage members require BOTH the sender and bot account to be group admins.
const GROUP_ADMIN_COMMANDS = new Set([
  'tagall', 'hidetag', 'promote', 'demote', 'kick', 'add', 'groupname', 'groupdesc', 'setgrouppic',
  'linkgroup', 'mute', 'unmute', 'revoke', 'warn', 'warnings', 'resetwarn',
  'antibot', 'badword', 'linkallow', 'antilink', 'antispam', 'antisticker',
  'antibadsticker', 'antibadvideo', 'antiinsult', 'welcome', 'goodbye',
  'setwelcome', 'setgoodbye', 'lang', 'settings', 'delete'
]);

// Persian command aliases are disabled; English commands only.
// Persian aliases are accepted only after the required dot prefix.
const PERSIAN_COMMAND_ALIASES = Object.freeze({
  'منو': 'menu', 'راهنما': 'help', 'م': 'menu', 'تغییرعکسگروه': 'setgrouppic', 'تنظیم‌عکس‌گروه': 'setgrouppic', 'تغییرپروفایلگروه': 'setgrouppic', 'تغییرپورفایلالگروه': 'setgrouppic', 'تغییرپروفایلربات': 'setbotpic', 'تنظیم‌پروفایل‌ربات': 'setbotpic', 'تغییرپورفایلربات': 'setbotpic',
  'پینگ': 'ping', 'زنده': 'alive', 'فعالیت': 'uptime',
  'مخزن': 'repo', 'اسکریپت': 'script', 'شناسه': 'jid',
  'هوش': 'ai', 'هوش‌مصنوعی': 'ai', 'جی‌پی‌تی': 'gpt', 'جمینای': 'gemini',
  'ترجمه': 'translate', 'خلاصه': 'summarize', 'جوک': 'joke', 'دانستنی': 'fact', 'جمله‌انگیزشی': 'motivation',
  'کیوآرکد': 'qr', 'آب‌وهوا': 'weather', 'هوا': 'weather', 'پروفایل‌گروپ': 'grouppp',
  'فونت': 'font', 'استیکر': 'sticker', 'عکس‌پروفایل': 'fullpp', 'حذف': 'delete', 'پاکسازی': 'delete',
  'پخش': 'play', 'آهنگ': 'play', 'موسیقی': 'play', 'صوت': 'play', 'ویدیو': 'video', 'کلیپ': 'video', 'عکس': 'image', 'تصویر': 'image', 'عکس‌یابی': 'image',
  'دانلود': 'download', 'یوتیوب': 'yt', 'تیک‌تاک': 'tiktok', 'اینستاگرام': 'instagram',
  'ضدلینک': 'antilink', 'ضداسپم': 'antispam', 'ضداستیکر': 'antisticker',
  'ضداستیکرخراب': 'antibadsticker', 'ضدویدیویخراب': 'antibadvideo',
  'ضدتوهین': 'antiinsult', 'ضدربات': 'antibot', 'اجازه‌لینک': 'linkallow',
  'کلمه‌ممنوع': 'badword', 'خوشامد': 'welcome', 'خداحافظی': 'goodbye',
  'تنظیم‌خوشامد': 'setwelcome', 'تنظیم‌خداحافظی': 'setgoodbye',
  'تنظیمات': 'settings', 'زبان': 'lang', 'حالت': 'mode', 'نام‌ربات': 'botname',
  'آنلاین': 'setonline', 'تنظیم‌آنلاین': 'setonline', 'بیو': 'updatebio',
  'حریم‌خصوصی‌گروه': 'groupsprivacy', 'حریم‌خصوصی': 'getprivacy',
  'اطلاعیه‌کانال': 'channelpost', 'منوی‌کانال': 'channelmenu',
  'تگ‌همه': 'tagall', 'تگ‌مخفی': 'hidetag', 'ارتقا': 'promote',
  'ادمین‌کردن': 'promote', 'عزل': 'demote', 'اخراج': 'kick', 'افزودن': 'add',
  'نام‌گروه': 'groupname', 'توضیحات‌گروه': 'groupdesc', 'مدیران': 'admins',
  'سکوت': 'mute', 'رفع‌سکوت': 'unmute', 'لغولینک': 'revoke',
  'ترک': 'leave', 'لینک': 'linkgroup', 'لینک‌گروه': 'linkgroup', 'لینک‌گروپ': 'linkgroup', 'گرفتن‌لینک': 'linkgroup', 'اطلاعات‌گروه': 'groupinfo',
  'هشدار': 'warn', 'هشدارها': 'warnings', 'پاک‌کردن‌هشدار': 'resetwarn',
  'منشن': 'tagall', 'منشن‌همه': 'tagall', 'باز': 'unmute', 'تاس': 'dice', 'نرد': 'dice',
  'بازکردن‌گروه': 'unmute', 'رفع‌صمت': 'unmute', 'رفع‌الكتم': 'unmute',
  'ادمین‌سازی': 'promote', 'مدیرکردن': 'promote', 'ترفیع': 'promote', 'ترقية': 'promote',
  'عزل‌ادمین': 'demote', 'حذف‌مدیر': 'demote', 'تنزیل': 'demote', 'عزل‌المشرف': 'demote',
  'منشن‌الجميع': 'tagall', 'ټول‌منشن': 'tagall', 'سب‌کو‌مینشن': 'tagall',
  'مینو': 'menu', 'لارښود': 'help', 'مرسته': 'help', 'پنګ': 'ping', 'ژوندی': 'alive', 'وخت': 'uptime',
  'ادمین': 'promote', 'مدیر': 'promote', 'سازنده': 'creator', 'وضعیت': 'status', 'زمان': 'time', 'اطلاعات': 'groupinfo', 'قفل': 'mute', 'بازکردن': 'unmute', 'متن‌ضدفحش': 'badword', 'متن‌ضد‌فحش': 'badword', 'منشن‌مدیران': 'admins', 'عزل': 'demote', 'ټولمنشن': 'tagall', 'ټول_منشن': 'tagall',
  'لینکضد': 'antilink', 'سپمضد': 'antispam', 'سټیکر': 'sticker', 'ویډیو': 'video',
  'ډاونلوډ': 'download', 'سندره': 'play', 'غلی': 'mute', 'بیاخلاص': 'unmute', 'خلاص': 'unmute',
  'ګروپمعلومات': 'groupinfo', 'مدیران': 'admins', 'ایستل': 'kick', 'اضافه': 'add', 'تاس': 'dice', 'سکه': 'coin', 'بازی': 'rps', 'سنگکاغذقیچی': 'rps',
  // Persian/Dari aliases for all remaining registered commands.
  'جی‌پی‌تی‌چهار': 'gpt4', 'چت‌جی‌پی‌تی': 'gpt', 'هوش‌جمینای': 'gemini',
  'برچسب‌مخفی': 'hidetag', 'ارسال‌کانال': 'channelpost', 'پست‌کانال': 'channelpost',
  'منوی‌کانال': 'channelmenu', 'دریافت‌حریم‌خصوصی': 'getprivacy',
  'حالت‌ربات': 'mode', 'تغییر‌نام‌ربات': 'botname', 'تنظیم‌نام': 'botname',
  'وضعیت‌آنلاین': 'setonline', 'تنظیم‌آنلاین': 'setonline',
  'تغییر‌بیو': 'updatebio', 'تنظیم‌بیو': 'updatebio',
  'حریم‌گروه': 'groupsprivacy', 'تنظیم‌حریم‌گروه': 'groupsprivacy',
  'هشدار‌دادن': 'warn', 'فهرست‌هشدار': 'warnings', 'پاک‌کردن‌هشدارها': 'resetwarn',
  'اجازه‌لینک': 'linkallow', 'مدیریت‌لینک‌مجاز': 'linkallow',
  'ضد‌ربات': 'antibot', 'ضداستیکر‌نامناسب': 'antibadsticker',
  'ضدویدیوی‌نامناسب': 'antibadvideo', 'ضد‌توهین': 'antiinsult',
  'تنظیم‌متن‌خداحافظی': 'setgoodbye', 'تنظیم‌متن‌خوشامد': 'setwelcome',
  'سنگ‌کاغذ‌قیچی': 'rps', 'یوتیوب‌دانلود': 'youtube', 'دانلود‌یوتیوب': 'yt',
  'دانلود‌تیک‌تاک': 'tiktok', 'دانلود‌اینستاگرام': 'instagram',
  'دانلود‌رسانه': 'download', 'دریافت‌لینک': 'download',
  'لینک‌دعوت': 'linkgroup', 'گرفتن‌لینک‌گروه': 'linkgroup',
  'باطل‌کردن‌لینک': 'revoke', 'خروج‌ازگروه': 'leave', 'ترک‌گروه': 'leave',
  'حذف‌پیام': 'delete', 'پاک‌کردن‌پیام': 'delete',
  'عکس‌گروه': 'grouppp', 'تصویر‌گروه': 'grouppp',
  'عکس‌پروفایل‌کامل': 'fullpp', 'تغییر‌نام‌گروه': 'groupname',
  'تغییر‌توضیح‌گروه': 'groupdesc', 'افزودن‌عضو': 'add',
  'ارتقای‌مدیر': 'promote', 'تنزیل‌مدیر': 'demote',
  'قفل‌گروه': 'mute', 'بازکردن‌قفل‌گروه': 'unmute',
  'بازی‌سنگ‌کاغذقیچی': 'rps', 'شیر‌یا‌خط': 'coin'

});
const PERSIAN_ARGUMENT_ALIASES = Object.freeze({
  'روشن': 'on', 'فعال': 'on', 'فعال‌سازی': 'on',
  'خاموش': 'off', 'غیرفعال': 'off', 'غیرفعال‌سازی': 'off',
  'هشدار': 'warn', 'اخراج': 'kick', 'سختگیرانه': 'kick',
  'عمومی': 'public', 'خصوصی': 'private',
  'فارسی': 'fa', 'انگلیسی': 'en', 'دوزبانه': 'bilingual',
  'افزودن': 'add', 'حذف': 'remove', 'برداشتن': 'remove',
  'فهرست': 'list', 'لیست': 'list', 'پاکسازی': 'clear', 'پاک‌کردن': 'clear',
  'همه': 'all', 'مخاطبین': 'contacts', 'مخاطبان': 'contacts',
  'لیست‌سیاه': 'contact_blacklist',
  'آف': 'off', 'اف': 'off', 'بند': 'off', 'بندول': 'off', 'بندکړه': 'off',
  'چالان': 'on', 'فعالول': 'on', 'روښانه': 'on', 'خبرتیا': 'warn',
  'ایستل': 'kick', 'زیاتول': 'add', 'لرې': 'remove', 'پښتو': 'ps', 'پشتو': 'ps', 'سنگ': 'rock', 'کاغذ': 'paper', 'قیچی': 'scissors', 'قیچي': 'scissors'
});
const LINK_PATTERN = /(?:https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/|discord\.gg\/|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|edu|gov|io|co|me|info|biz|app|dev|xyz|site|online|store|pk|af|uk|us|de|ru|ir|in|tv|gg|ly|to)\b)/i;

function normalizeCommandToken(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ۀة]/g, 'ه')
    .replace(/[\u0640\u064b-\u065f\u0670\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
    .replace(/[\s_]+/g, ' ').trim();
}
function lookupAlias(map, value) {
  const token = normalizeCommandToken(value);
  for (const [key, result] of Object.entries(map)) if (normalizeCommandToken(key) === token) return result;
  return null;
}

function getText(message) {
  let body = message && message.message;
  if (!body) return '';
  // Baileys may wrap group messages in ephemeral/view-once containers.
  for (let i = 0; i < 5 && body; i++) {
    const wrapped = body.ephemeralMessage || body.viewOnceMessage ||
      body.viewOnceMessageV2 || body.viewOnceMessageV2Extension ||
      body.documentWithCaptionMessage;
    if (!wrapped) break;
    body = wrapped.message || wrapped;
  }
  return body.conversation ||
    (body.extendedTextMessage && body.extendedTextMessage.text) ||
    (body.imageMessage && body.imageMessage.caption) ||
    (body.videoMessage && body.videoMessage.caption) ||
    (body.documentMessage && body.documentMessage.caption) || '';
}
function normalizeModerationText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u0640\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function containsBlockedWord(text, words) {
  const tokens = normalizeModerationText(text).split(' ').filter(Boolean);
  if (!tokens.length) return false;
  return (Array.isArray(words) ? words : []).some(word => {
    const normalizedWord = normalizeModerationText(word).replace(/\s+/g, '');
    if (normalizedWord.length < 2) return false;
    // Match a complete word or phrase, including deliberately spaced letters,
    // but never match a blocked word as an accidental substring of a longer word.
    for (let start = 0; start < tokens.length; start++) {
      let candidate = '';
      for (let end = start; end < tokens.length && candidate.length <= normalizedWord.length; end++) {
        candidate += tokens[end];
        if (candidate === normalizedWord) return true;
        if (candidate.length >= normalizedWord.length) break;
      }
    }
    return false;
  });
}

function getQuotedImageMessage(message) {
  const body = getUnwrappedMessageBody(message);
  const context = body && body.extendedTextMessage && body.extendedTextMessage.contextInfo;
  let quoted = context && context.quotedMessage;
  for (let i = 0; i < 5 && quoted; i++) {
    const wrapped = quoted.ephemeralMessage || quoted.viewOnceMessage ||
      quoted.viewOnceMessageV2 || quoted.viewOnceMessageV2Extension || quoted.documentWithCaptionMessage;
    if (!wrapped) break;
    quoted = wrapped.message || wrapped;
  }
  return quoted && quoted.imageMessage ? { image: quoted.imageMessage, context } : null;
}
function getImageSourceMessage(message) {
  const quoted = getQuotedImageMessage(message);
  if (quoted) {
    return {
      key: {
        remoteJid: message.key.remoteJid,
        id: quoted.context.stanzaId,
        participant: quoted.context.participant || message.key.participant || message.key.remoteJid,
        fromMe: false
      },
      message: quoted.context.quotedMessage
    };
  }
  const body = getUnwrappedMessageBody(message);
  return body && body.imageMessage ? message : null;
}

function getUnwrappedMessageBody(message) {
  let body = message && message.message;
  for (let i = 0; i < 5 && body; i++) {
    const wrapped = body.ephemeralMessage || body.viewOnceMessage || body.viewOnceMessageV2 || body.viewOnceMessageV2Extension || body.documentWithCaptionMessage;
    if (!wrapped) break;
    body = wrapped.message || wrapped;
  }
  return body || null;
}
function hasUserMessageContent(message) {
  const body = getUnwrappedMessageBody(message);
  if (!body || typeof body !== 'object') return false;
  const contentTypes = [
    'conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage',
    'audioMessage', 'documentMessage', 'stickerMessage', 'contactMessage',
    'contactsArrayMessage', 'locationMessage', 'liveLocationMessage',
    'pollCreationMessage', 'buttonsResponseMessage', 'listResponseMessage',
    'templateButtonReplyMessage'
  ];
  return contentTypes.some(type => {
    const value = body[type];
    return typeof value === 'string' ? value.trim().length > 0 : Boolean(value);
  });
}

function isMediaMetadataBroken(media, expectedMimePrefix) {
  if (!media || typeof media !== 'object') return true;
  const mime = String(media.mimetype || '').toLowerCase();
  const length = Number(media.fileLength || 0);
  const mediaKey = media.mediaKey;
  return !mime.startsWith(expectedMimePrefix) || !Number.isFinite(length) || length <= 0 ||
    !mediaKey || !(Buffer.isBuffer(mediaKey) || mediaKey instanceof Uint8Array || typeof mediaKey === 'string');
}
function getStickerMessage(message) {
  let body = message && message.message;
  for (let i = 0; i < 5 && body; i++) {
    const wrapped = body.ephemeralMessage || body.viewOnceMessage ||
      body.viewOnceMessageV2 || body.viewOnceMessageV2Extension;
    if (!wrapped) break;
    body = wrapped.message || wrapped;
  }
  return body && body.stickerMessage ? body.stickerMessage : null;
}

async function inspectStickerWithAI(socket, message) {
  const key = String(process.env.OPENAI_API_KEY || '').trim();
  if (!key) {
    console.warn('Anti-sticker AI is enabled but OPENAI_API_KEY is not configured.');
    return { available: false, abusive: false };
  }
  const media = await downloadMediaMessage(
    message,
    'buffer',
    {},
    { logger: require('pino')({ level: 'silent' }), reuploadRequest: socket.updateMediaMessage }
  );
  if (!media || !Buffer.isBuffer(media) || media.length > 8 * 1024 * 1024) {
    throw new Error('Sticker media is missing or exceeds the 8 MB moderation limit.');
  }
  const dataUrl = 'data:image/webp;base64,' + media.toString('base64');
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0,
      max_tokens: 100,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Review this WhatsApp sticker for clear, targeted abusive content: direct insults, hateful slurs, or harassment aimed at a person or group. Do not flag ordinary jokes, neutral memes, cartoons, or merely unusual images. If uncertain, classify as safe. Return only JSON: {"abusive":true|false,"confidence":"high|low"}.' },
          { type: 'image_url', image_url: { url: dataUrl, detail: 'low' } }
        ]
      }]
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error && data.error.message || 'OpenAI sticker review failed.');
  const answer = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || '';
  const match = answer.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('AI returned an unreadable sticker review.');
  const result = JSON.parse(match[0]);
  return { available: true, abusive: result.abusive === true && result.confidence === 'high' };
}

function getMessageContextInfo(message) {
  const body = getUnwrappedMessageBody(message);
  return body && (
    body.extendedTextMessage && body.extendedTextMessage.contextInfo ||
    body.imageMessage && body.imageMessage.contextInfo ||
    body.videoMessage && body.videoMessage.contextInfo ||
    body.documentMessage && body.documentMessage.contextInfo
  ) || null;
}
function getMentions(message) {
  const info = getMessageContextInfo(message);
  return info && Array.isArray(info.mentionedJid) ? info.mentionedJid : [];
}
function getQuotedParticipant(message) {
  const info = getMessageContextInfo(message);
  const participant = info && info.participant;
  return participant ? normalizeJid(participant) : '';
}
function normalizeJid(jid) {
  return String(jid || '').trim().toLowerCase().replace(/:\d+(?=@)/, '');
}
function jidAliases(values) {
  const aliases = new Set();
  for (const value of (Array.isArray(values) ? values : [values])) {
    if (value && typeof value === 'object') {
      for (const field of ['id', 'jid', 'phoneNumber', 'phone_number', 'lid']) {
        if (value[field]) aliases.add(normalizeJid(value[field]));
      }
    } else if (value) {
      aliases.add(normalizeJid(value));
    }
  }
  return aliases;
}
function isLinkAllowed(metadata, sender, allowedUsers) {
  const senderAliases = jidAliases(sender);
  const participants = metadata && Array.isArray(metadata.participants) ? metadata.participants : [];
  const participant = participants.find(item => [...jidAliases(item)].some(alias => senderAliases.has(alias)));
  if (!participant) return (Array.isArray(allowedUsers) ? allowedUsers : []).some(value => senderAliases.has(normalizeJid(value)));
  const participantAliases = jidAliases(participant);
  return (Array.isArray(allowedUsers) ? allowedUsers : []).some(value =>
    [...jidAliases(value)].some(alias => participantAliases.has(alias))
  );
}
function isAdmin(metadata, jid) {
  const targets = jidAliases(jid);
  const participants = metadata && Array.isArray(metadata.participants) ? metadata.participants : [];
  const participant = participants.find(item => {
    const aliases = jidAliases(item);
    return [...targets].some(target => aliases.has(target));
  });
  return Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
}
async function isAdminForSocket(socket, metadata, jid) {
  if (isAdmin(metadata, jid)) return true;
  const mapping = socket && socket.signalRepository && socket.signalRepository.lidMapping;
  if (!mapping || typeof mapping.getPNForLID !== 'function') return false;
  for (const alias of jidAliases(jid)) {
    if (!alias.endsWith('@lid')) continue;
    try {
      const phoneJid = await mapping.getPNForLID(alias);
      if (phoneJid && isAdmin(metadata, phoneJid)) return true;
    } catch (_) {
      // A missing LID mapping must fail closed; never grant admin access by guess.
    }
  }
  return false;
}
function bilingual(fa, en) { return [fa, en].filter(Boolean).join('\n'); }
async function sendText(socket, jid, fa, en, language = 'bilingual') {
  const selected = language === 'en' ? en : language === 'fa' ? fa : bilingual(fa, en);
  const footer = language === 'en'
        ? '📢 Official RAHMAN-XMD channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'
    : language === 'fa'
      ? '📢 کانال رسمی RAHMAN-XMD:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'
      : '📢 کانال رسمی RAHMAN-XMD | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m';
  await socket.sendMessage(jid, { text: selected + '\n\n' + footer });
}


const NO_ARGUMENT_COMMANDS = new Set([
  'channelmenu', 'getprivacy', 'fullpp', 'setgrouppic', 'setbotpic', 'delete', 'menu', 'help',
  'alive', 'uptime', 'repo', 'script', 'jid', 'ping', 'dice', 'coin', 'admins', 'mute', 'sticker', 'creator', 'status', 'time', 'grouppp',
  'unmute', 'revoke', 'leave', 'linkgroup', 'groupinfo', 'settings', 'creator', 'status', 'time',
  'promote', 'demote', 'kick'
]);

function validCommandInvocation(command, args, message) {
  const value = args.join(' ').trim();
  const mentions = getMentions(message);
  if (command === 'sticker') return args.length === 0;
  if (command === 'setgrouppic' || command === 'setbotpic') return args.length === 0;
  if (command === 'rps') return args.length === 1 && ['rock', 'paper', 'scissors'].includes(args[0].toLowerCase());
  if (['promote', 'demote'].includes(command)) {
    // Either a WhatsApp @mention or a quoted participant is a valid target.
    return (mentions.length > 0 || Boolean(getQuotedParticipant(message))) &&
      args.every(arg => /^@?[0-9A-Za-z._+-]+$/.test(arg));
  }
  if (command === 'kick') return (args.length === 0 && Boolean(getQuotedParticipant(message))) || (mentions.length === 1 && args.length >= 1 && args.every(arg => /^@?[0-9A-Za-z._+-]+$/.test(arg)));
  if (NO_ARGUMENT_COMMANDS.has(command)) {
    return args.length === 0;
  }
  if (['tagall', 'hidetag'].includes(command)) return value.length <= 500;
  if (command === 'channelpost') return value.length > 0 && value.length <= 1500;
  if (command === 'setonline') return args.length === 1 && ['on', 'off'].includes(args[0].toLowerCase());
  if (command === 'groupsprivacy') return args.length === 1 && ['all', 'contacts', 'contact_blacklist'].includes(args[0].toLowerCase());
  if (command === 'mode') return args.length === 1 && ['public', 'private'].includes(args[0].toLowerCase());
  if (command === 'botname') return value.length > 0 && value.length <= 25;
  if (['setwelcome', 'setgoodbye'].includes(command)) return value.length > 0 && value.length <= 500;
  if (['ai', 'gpt', 'gemini', 'translate', 'summarize', 'joke', 'fact', 'motivation'].includes(command)) return value.length > 0 && value.length <= 4000;
  if (command === 'qr') return value.length > 0 && value.length <= 500;
  if (command === 'weather') return value.length > 0 && value.length <= 100;
  if (['play', 'song', 'audio'].includes(command)) {
    return args.length >= 1 && value.length <= 2048 &&
      (/^https:\/\//i.test(value) ? args.length === 1 : Boolean(normalizeSearchQuery(value)));
  }
  if (command === 'image') return args.length >= 1 && value.length <= 180 && Boolean(normalizeSearchQuery(value));
  if (command === 'video') return value.length <= 2048 && (args.length === 1 && /^https:\/\//i.test(value) || value.length <= 180 && Boolean(normalizeSearchQuery(value)));
  if (['download', 'yt', 'youtube', 'tiktok', 'instagram', 'ig'].includes(command)) {
    return args.length === 1 && value.length <= 2048 && /^https:\/\//i.test(value);
  }
  if (command === 'font') return value.length > 0 && value.length <= 300;
  if (command === 'updatebio') return value.length > 0 && value.length <= 139;
  if (command === 'add') return mentions.length > 0 || (args.length === 1 && /^\d{8,15}$/.test(args[0]));
  if (command === 'groupname') return value.length > 0 && value.length <= 100;
  if (command === 'groupdesc') return value.length > 0 && value.length <= 500;
  if (command === 'lang') return args.length === 1 && ['fa', 'en', 'bilingual', 'ps'].includes(normalizeCommandToken(args[0]));
  if (command === 'warn') return mentions.length === 1 && args.length >= 1 && value.length <= 240;
  if (['warnings', 'resetwarn'].includes(command)) return mentions.length === 1 && args.length === 1;
  if (command === 'badword') {
    const action = (args[0] || '').toLowerCase();
    if (action === 'list' || action === 'clear') return args.length === 1;
    const word = args.slice(1).join(' ').trim();
    return ['add', 'remove'].includes(action) && word.length >= 2 && word.length <= 40;
  }
  if (command === 'antilink') return args.length === 1 && ['on', 'off', 'warn', 'kick'].includes(args[0].toLowerCase());
  if (command === 'linkallow') return args.length === 2 && ['add', 'remove'].includes(args[0].toLowerCase()) && mentions.length > 0;
  if (command === 'antibot') return (args.length === 1 && ['on', 'off'].includes(args[0].toLowerCase())) || (args.length === 2 && ['add', 'remove'].includes(args[0].toLowerCase()) && mentions.length > 0);
  if (command === 'antisticker') {
    return args.length === 1 && ['on', 'off', 'warn', 'kick'].includes(args[0].toLowerCase());
  }
  if (['antispam', 'antibadsticker', 'antibadvideo', 'antiinsult', 'welcome', 'goodbye'].includes(command)) {
    return args.length === 1 && ['on', 'off'].includes(args[0].toLowerCase());
  }
  return false;
}

function buildChannelMenuText() {
  return `╭━━━『 ⚡ RAHMAN-XMD ⚡ 』━━━╮
┃                              ┃
┃       𓆩 𝐑𝐀𝐇𝐌𝐀𝐍 𝐗𝐌𝐃 𓆪       ┃
┃     𝐍𝐄𝐗𝐓 𝐆𝐄𝐍𝐄𝐑𝐀𝐓𝐈𝐎𝐍 𝐁𝐎𝐓     ┃
┃                              ┃
┃   👑 𝐂𝐑𝐄𝐀𝐓𝐎𝐑: 𝐑𝐀𝐈𝐒 𝐑𝐀𝐇𝐌𝐀𝐍   ┃
┃   🌐 𝐏𝐄𝐑𝐒𝐈𝐀𝐍 × 𝐄𝐍𝐆𝐋𝐈𝐒𝐇     ┃
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯

╭━━━〔 🤖 𝐀𝐈 𝐒𝐘𝐒𝐓𝐄𝐌 〕━━━╮
┃ .ai       ⟡ .هوش
┃ .gpt      ⟡ .جی‌پی‌تی
┃ .gpt4     ⟡ .جی‌پی‌تی‌چهار
┃ .gemini   ⟡ .جمینای
┃ .translate ⟡ .ترجمه
┃ .summarize ⟡ .خلاصه
┃ .joke     ⟡ .جوک
┃ .fact     ⟡ .دانستنی
┃ .font     ⟡ .فونت
┃ .qr       ⟡ .کیوآرکد
┃ .weather  ⟡ .آب‌وهوا
╰━━━━━━━━━━━━━━━━━━━━━━━━╯

╭━━━〔 🎬 𝐌𝐄𝐃𝐈𝐀 〕━━━╮
┃ .play      ⟡ .پخش
┃ .video     ⟡ .ویدیو
┃ .yt        ⟡ .یوتیوب
┃ .tiktok    ⟡ .تیک‌تاک
┃ .instagram ⟡ .اینستاگرام
┃ .sticker   ⟡ .استیکر
┃ .fullpp    ⟡ .عکس‌پروفایل
┃ .grouppp   ⟡ .عکس‌گروه
┃ .delete    ⟡ .حذف
╰━━━━━━━━━━━━━━━━━━━━━━━━╯

╭━━━〔 👥 𝐆𝐑𝐎𝐔𝐏 𝐌𝐀𝐍𝐀𝐆𝐄𝐌𝐄𝐍𝐓 〕━━━╮
┃ .kick      ⟡ .اخراج
┃ .add       ⟡ .افزودن
┃ .promote   ⟡ .ارتقا
┃ .demote    ⟡ .عزل
┃ .tagall    ⟡ .منشن‌همه
┃ .hidetag   ⟡ .تگ‌مخفی
┃ .groupinfo ⟡ .اطلاعات‌گروه
┃ .admins    ⟡ .مدیران
┃ .groupname ⟡ .نام‌گروه
┃ .groupdesc ⟡ .توضیحات‌گروه
┃ .linkgroup ⟡ .لینک‌گروه
┃ .revoke    ⟡ .لغولینک
┃ .mute      ⟡ .سکوت
┃ .unmute    ⟡ .رفع‌سکوت
┃ .leave     ⟡ .ترک
╰━━━━━━━━━━━━━━━━━━━━━━━━╯

╭━━━〔 🛡️ 𝐒𝐄𝐂𝐔𝐑𝐈𝐓𝐘 〕━━━╮
┃ .antilink      ⟡ .ضدلینک
┃ .antibot       ⟡ .ضدربات
┃ .antispam      ⟡ .ضداسپم
┃ .antisticker   ⟡ .ضداستیکر
┃ .antibadsticker ⟡ .ضداستیکرخراب
┃ .antibadvideo  ⟡ .ضدویدیوی‌خراب
┃ .antiinsult    ⟡ .ضدتوهین
┃ .badword       ⟡ .کلمه‌ممنوع
┃ .linkallow     ⟡ .اجازه‌لینک
┃ .warn          ⟡ .هشدار
┃ .warnings      ⟡ .هشدارها
┃ .resetwarn     ⟡ .پاک‌کردن‌هشدار
┃ .welcome       ⟡ .خوشامد
┃ .goodbye       ⟡ .خداحافظی
┃ .settings      ⟡ .تنظیمات
╰━━━━━━━━━━━━━━━━━━━━━━━━╯

╭━━━〔 ⚙️ 𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒 〕━━━╮
┃ .lang          ⟡ .زبان
┃ .mode          ⟡ .حالت
┃ .botname       ⟡ .نام‌ربات
┃ .setbotpic     ⟡ .تغییر‌پروفایل‌ربات
┃ .setgrouppic   ⟡ .تغییر‌پروفایل‌گروه
┃ .setonline     ⟡ .آنلاین
┃ .ping          ⟡ .پینگ
┃ .alive         ⟡ .زنده
┃ .uptime        ⟡ .فعالیت
┃ .jid           ⟡ .شناسه
┃ .repo          ⟡ .مخزن
┃ .updatebio     ⟡ .تغییر‌بیو
┃ .getprivacy    ⟡ .حریم‌خصوصی
┃ .groupsprivacy ⟡ .حریم‌گروه
┃ .channelmenu   ⟡ .منوی‌کانال
┃ .channelpost   ⟡ .اطلاعیه‌کانال
╰━━━━━━━━━━━━━━━━━━━━━━━━╯

╭━━━━━━━━━━━━━━━━━━━━━━━━━━━━╮
┃ 👑 𝐑𝐀𝐈𝐒 𝐑𝐀𝐇𝐌𝐀𝐍             ┃
┃ ⚡ 𝐏𝐎𝐖𝐄𝐑𝐄𝐃 𝐁𝐘 𝐑𝐀𝐇𝐌𝐀𝐍-𝐗𝐌𝐃   ┃
┃ 📢 𝐎𝐅𝐅𝐈𝐂𝐈𝐀𝐋 𝐂𝐇𝐀𝐍𝐍𝐄𝐋       ┃
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
}

async function searchCommonsMedia(query, kind) {
  const normalized = normalizeSearchQuery(query);
  if (!normalized || !['image', 'audio', 'video'].includes(kind)) throw new Error('INVALID_MEDIA_SEARCH');

  const fileType = kind === 'image' ? 'bitmap' : kind;
  const words = normalized.split(' ').filter(Boolean);
  const queryVariants = [...new Set([
    normalized,
    words.length > 3 ? words.slice(0, 3).join(' ') : normalized,
    words.length > 1 ? words.slice(0, 2).join(' ') : normalized
  ])];
  let pages = [];
  let successfulRequests = 0;
  let lastSearchError = null;

  // Try every query variant. A broad/shorter query may find a valid file even
  // when the first variant returns unrelated files or the API is temporarily busy.
  for (const variant of queryVariants) {
    const endpoint = new URL('https://commons.wikimedia.org/w/api.php');
    endpoint.search = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: variant + ' filetype:' + fileType,
      gsrlimit: '50',
      prop: 'imageinfo',
      iiprop: 'url|mime|extmetadata|size',
      ...(kind === 'image' ? { iiurlwidth: '1280' } : {})
    }).toString();

    let variantLoaded = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(endpoint, {
          headers: {
            accept: 'application/json',
            'user-agent': 'RAHMAN-XMD/7.1 (open media search)'
          },
          signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error('COMMONS_HTTP_' + response.status);
        const data = await response.json();
        if (data && data.error) throw new Error('COMMONS_API_' + String(data.error.code || 'ERROR'));
        const found = Array.isArray(data.query && data.query.pages)
          ? data.query.pages
          : Object.values(data.query && data.query.pages || {});
        successfulRequests += 1;
        pages = pages.concat(found);
        variantLoaded = true;
        break;
      } catch (error) {
        lastSearchError = error;
        if (attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
    }
    // A failed variant must not prevent trying the remaining query variants.
    if (!variantLoaded) continue;
  }

  if (!successfulRequests && lastSearchError) {
    console.error('Commons API unavailable for all query variants:', lastSearchError.message);
    throw new Error('COMMONS_SEARCH_FAILED');
  }

  const plain = item => String(item && item.value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#0*39;/g, "'")
    .replace(/\\s+/g, ' ')
    .trim();

  const uniquePages = [...new Map(pages.map(page => [page.title, page])).values()];
  const valid = uniquePages
    .map(page => ({ page, info: page.imageinfo && page.imageinfo[0] }))
    .filter(({ info }) => {
      if (!info || !info.url) return false;
      const mime = String(info.mime || '').toLowerCase();
      const size = Number(info.size || 0);
      if (!Number.isFinite(size) || size <= 0 || size > 45 * 1024 * 1024) return false;
      if (kind === 'audio') return mime.startsWith('audio/') && !mime.includes('midi');
      if (kind === 'video') return mime.startsWith('video/');
      return mime.startsWith('image/');
    })
    .map(item => {
      const title = String(item.page.title || '').toLowerCase();
      const matchedWords = words.filter(word => title.includes(word.toLowerCase())).length;
      const size = Number(item.info.size || 0);
      const sizeScore = size >= 256 * 1024 && size <= 18 * 1024 * 1024 ? 3 : 0;
      return { ...item, score: matchedWords * 5 + sizeScore };
    })
    .sort((a, b) => b.score - a.score || Number(a.info.size || 0) - Number(b.info.size || 0));

  const selected = valid[0];
  if (!selected) throw new Error('COMMONS_NO_RESULT');

  const { page, info } = selected;
  const meta = info.extmetadata || {};
  const license = plain(meta.LicenseShortName) || 'See the Wikimedia Commons source page';
  const artist = plain(meta.Artist) || 'Wikimedia Commons contributor';
  const source = 'https://commons.wikimedia.org/wiki/' +
    encodeURIComponent(String(page.title || '').replace(/ /g, '_'));

  return {
    url: kind === 'image' ? (info.thumburl || info.url) : info.url,
    mime: info.mime || '',
    size: Number(info.size || 0),
    title: page.title || 'Wikimedia Commons media',
    license,
    artist,
    source
  };
}

async function handleCommand(socket, message, settings, saveSettings, store, ownerId, isOwner) {
  const jid = message.key.remoteJid;
  const sender = message.key.participant || message.key.remoteJid;
  const text = getText(message).trim();
  const isGroup = Boolean(jid && jid.endsWith('@g.us'));
  const isPrivate = Boolean(jid && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')));
  if ((!isGroup && !isPrivate) || !text.startsWith(PREFIX)) return false;
  // Commands must start at the beginning of the message. Malformed dot-prefixed
  // messages are consumed silently and never trigger a reply.
  // Accept both compact and spaced Persian spelling of the anti-link command.
  const normalizedCommandText = text
    .replace(/^\.\s+(?=\S)/u, '.')
    .replace(/^\.عکس\s+پروفایل(?=\s|$)/u, '.fullpp')
    .replace(/^\.پروفایل\s+گروه(?=\s|$)/u, '.grouppp')
    .replace(/^\.پروفایل\s+گروپ(?=\s|$)/u, '.grouppp')
    .replace(/^\.عکس\s+گروه(?=\s|$)/u, '.grouppp')
    .replace(/^\.تغییر\s+عکس\s+گروه(?=\s|$)/u, '.setgrouppic')
    .replace(/^\.تغییر\s+پروفایل\s+گروه(?=\s|$)/u, '.setgrouppic')
    .replace(/^\.تغییر\s+پورفایل\s+گروه(?=\s|$)/u, '.setgrouppic')
    .replace(/^\.تغییر\s+پروفایل\s+ربات(?=\s|$)/u, '.setbotpic')
    .replace(/^\.تغییر\s+پورفایل\s+ربات(?=\s|$)/u, '.setbotpic')
    .replace(/^\.تنظیم\s+پروفایل\s+گروه(?=\s|$)/u, '.setgrouppic')
    .replace(/^\.تغییر\s+پروفایل\s+ربات(?=\s|$)/u, '.setbotpic')
    .replace(/^\.تنظیم\s+پروفایل\s+ربات(?=\s|$)/u, '.setbotpic')
    .replace(/^\.تنظیم\s+عکس\s+گروه(?=\s|$)/u, '.setgrouppic')
    .replace(/^\.ضد\s+لینک(?=\s|$)/u, '.ضدلینک')
    .replace(/^\.ضد\s+اسپم(?=\s|$)/u, '.ضداسپم')
    .replace(/^\.ضد\s+استیکر(?=\s|$)/u, '.ضداستیکر')
    .replace(/^\.ضد\s+ربات(?=\s|$)/u, '.ضدربات')
    .replace(/^\.ضد\s+توهین(?=\s|$)/u, '.ضدتوهین')
    .replace(/^\.د\s+لینک\s+ضد(?=\s|$)/u, '.antilink')
    .replace(/^\.د\s+سپم\s+ضد(?=\s|$)/u, '.antispam')
    .replace(/^\.رفع\s+سکوت(?=\s|$)/u, '.unmute')
    .replace(/^\.تگ\s+همه(?=\s|$)/u, '.tagall')
    .replace(/^\.منشن\s+همه(?=\s|$)/u, '.tagall')
    .replace(/^\.ادمین\s+کن(?=\s|$)/u, '.promote')
    .replace(/^\.قفل\s+گروه(?=\s|$)/u, '.mute')
    .replace(/^\.باز\s+کردن\s+گروه(?=\s|$)/u, '.unmute')
    .replace(/^\.منشن\s+مدیران(?=\s|$)/u, '.admins')
    .replace(/^\.متن\s+ضد\s*فحش(?=\s|$)/u, '.badword')
    .replace(/^\.عزل\s+ادمین(?=\s|$)/u, '.demote')
    .replace(/^\.خاموش\s+(.+)$/u, '.$1 off')
    .replace(/^\.off\s+(.+)$/i, '.$1 off')
    .replace(/^\.ضد\s+لینک(?=\s|$)/u, '.antilink');
  const parsed = normalizedCommandText.match(/^\.([^\s]+)(?:\s+([\s\S]*))?$/);
  if (!parsed) return true;
  const rawCommand = parsed[1];
  const args = (parsed[2] || '').trim() ? parsed[2].trim().split(/\s+/) : [];
  let command = (rawCommand || '').toLowerCase();
  command = lookupAlias(PERSIAN_COMMAND_ALIASES, command) || command;
  // Translate Persian action words while preserving the remaining user text.
  // Translate only control words, never user-supplied message text or names.
  const translatedFirstArgCommands = new Set([
    'antilink', 'antispam', 'antisticker', 'antibadsticker', 'antibadvideo',
    'antiinsult', 'welcome', 'goodbye', 'badword', 'linkallow', 'lang',
    'mode', 'setonline', 'groupsprivacy', 'antibot', 'rps'
  ]);
  if (translatedFirstArgCommands.has(command) && args.length) {
    // Natural Persian phrasing: ".ضدلینک حالت هشدار" is equivalent to ".antilink warn".
    if (['antilink', 'antispam', 'antisticker', 'antibadsticker', 'antibadvideo', 'antiinsult', 'welcome', 'goodbye', 'antibot'].includes(command) &&
        ['حالت', 'وضعیت'].includes(args[0].toLowerCase())) args.shift();
    if (args.length) args[0] = lookupAlias(PERSIAN_ARGUMENT_ALIASES, args[0]) || args[0];
  }
  // .m is a short alias for the public command menu.
  if (command === 'm') command = 'menu';
  if (command === 'k') command = 'kick';
  if (command === 'link') command = 'linkgroup';
  if (command === 'ginfo') command = 'groupinfo';
  if (command === 'del') command = 'delete';
  if (command === 'gpt4') command = 'gpt';
  if (command === 'setname') command = 'botname';
  if (command === 'youtube') command = 'yt';
  if (command === 'ig') command = 'instagram';
  if (command === 'song' || command === 'audio') command = 'play';
  if (command === 'online') command = 'setonline';
  if (command === 'bio') command = 'updatebio';
  if (command === 'um' || command === 'open') command = 'unmute';
  if (command === 'all' || command === 'mentionall') command = 'tagall';
  if (command === 'off') {
    const feature = normalizeCommandToken(args.shift() || '');
    const featureAliases = {
      antilink: 'antilink', antispam: 'antispam', antisticker: 'antisticker',
      antibot: 'antibot', antiinsult: 'antiinsult', welcome: 'welcome', goodbye: 'goodbye',
      'ضدلینک': 'antilink', 'ضداسپم': 'antispam', 'ضداستیکر': 'antisticker',
      'ضدربات': 'antibot', 'ضدتوهین': 'antiinsult', 'خوشامد': 'welcome', 'خداحافظی': 'goodbye',
      'لینکضد': 'antilink', 'سپمضد': 'antispam', 'سټیکر': 'antisticker'
    };
    command = featureAliases[feature] || feature;
    args.splice(0, args.length, 'off');
  }
  // Only registered commands with their documented argument shape reach handlers.
  const registeredCommands = new Set([
    ...NO_ARGUMENT_COMMANDS, 'tagall', 'hidetag', 'channelpost', 'setonline',
    'groupsprivacy', 'mode', 'botname', 'setwelcome', 'ai', 'gpt', 'gemini', 'translate', 'summarize', 'joke', 'fact', 'motivation',
    'font', 'updatebio', 'add', 'kick', 'promote', 'demote', 'groupname', 'groupdesc', 'grouppp', 'setgrouppic', 'setbotpic', 'qr', 'weather',
    'play', 'video', 'download', 'yt', 'tiktok', 'instagram',
    'lang', 'warn', 'warnings', 'resetwarn', 'badword', 'antilink', 'sticker', 'creator', 'status', 'time', 'linkallow', 'antibot', 'antispam', 'antisticker', 'antibadsticker', 'antibadvideo', 'antiinsult', 'welcome', 'goodbye', 'setgoodbye', 'rps'
  ]);
  if (['autoad', 'rahmanad'].includes(command)) return true;
  if (!registeredCommands.has(command)) {
    await sendText(socket, jid, '❓ این دستور شناخته نشد. برای دیدن فرمان‌های فعال .menu را بفرستید.', '❓ Unknown command. Send .menu to see available commands.', 'bilingual');
    return true;
  }
  if (!validCommandInvocation(command, args, message)) {
    const usage = {
      promote: ['روی پیام عضو ریپلای کنید و .promote را بفرستید؛ یا عضو را منشن کنید.', 'Reply to a member and send .promote, or mention the member.'],
      demote: ['روی پیام مدیر ریپلای کنید و .demote را بفرستید؛ یا مدیر را منشن کنید.', 'Reply to an admin and send .demote, or mention the admin.'],
      kick: ['روی پیام عضو ریپلای کنید و .kick را بفرستید؛ یا عضو را منشن کنید.', 'Reply to a member and send .kick, or mention the member.'],
      badword: ['نمونه: .badword add واژه | .badword remove واژه | .badword list | .badword clear', 'Examples: .badword add word | .badword remove word | .badword list | .badword clear'],
      antiinsult: ['روش استفاده: .antiinsult on یا .antiinsult off', 'Usage: .antiinsult on or .antiinsult off'],
      antilink: ['روش استفاده: .antilink on/off/warn/kick', 'Usage: .antilink on/off/warn/kick'],
      antisticker: ['روش استفاده: .antisticker on/off یا .antisticker warn/kick (همچنین: .ضداستیکر حالت هشدار / حالت اخراج)', 'Usage: .antisticker on/off or .antisticker warn/kick'],
      tagall: ['نمونه: .tagall پیام شما', 'Example: .tagall your announcement'],
      hidetag: ['نمونه: .hidetag پیام شما', 'Example: .hidetag your announcement'],
      font: ['نمونه: .font متن شما', 'Example: .font your text'],
      ai: ['نمونه: .ai سوال شما', 'Example: .ai your question'],
      gpt: ['نمونه: .gpt سوال شما', 'Example: .gpt your question'],
      gemini: ['نمونه: .gemini سوال شما', 'Example: .gemini your question'],
      setwelcome: ['نمونه: .setwelcome خوش آمدی {user}', 'Example: .setwelcome Welcome {user}'],
      setgoodbye: ['نمونه: .setgoodbye خداحافظ {user}', 'Example: .setgoodbye Goodbye {user}'],
      play: ['نمونه: .play نام آهنگ یا لینک مستقیم مجاز', 'Example: .play song title or permitted direct URL'],
      image: ['نمونه: .image نام عکس', 'Example: .image image topic'],
      translate: ['نمونه: .translate متن', 'Example: .translate text'],
      summarize: ['نمونه: .summarize متن', 'Example: .summarize text'],
      qr: ['نمونه: .qr متن یا لینک', 'Example: .qr text or URL'],
      weather: ['نمونه: .weather Kabul', 'Example: .weather Kabul'],
      video: ['نمونه: .video لینک یا موضوع', 'Example: .video URL or topic'],
      setgrouppic: ['روی عکس موردنظر ریپلای کنید و .setgrouppic را بفرستید.', 'Reply to the image you want and send .setgrouppic.'],
      setbotpic: ['مالک ربات: روی عکس ریپلای کنید و .setbotpic را بفرستید.', 'Bot owner: reply to an image and send .setbotpic.']
    };
    const hint = usage[command] || ['برای روش استفاده .menu را ببینید.', 'Send .menu to see command usage.'];
    await sendText(socket, jid, '⚠️ روش استفاده نادرست است.\\n' + hint[0], '⚠️ Incorrect command usage.\\n' + hint[1], 'bilingual');
    return true;
  }
  const language = settings && ['fa', 'en', 'bilingual'].includes(settings.language) ? settings.language : 'bilingual';
  let metadata = null;
  let senderAdmin = false;
  const ensureAdmin = async () => {
    if (!isGroup) return false;
    if (!metadata) {
      metadata = await socket.groupMetadata(jid);
      senderAdmin = await isAdminForSocket(socket, metadata, sender);
    }
    return senderAdmin;
  };

  // Fail closed: a group-admin command requires the sender AND this bot account
  // to be admins in the current group. Do not merely save settings when the bot
  // lacks the role needed to enforce them.
  if (GROUP_ADMIN_COMMANDS.has(command)) {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط داخل گروه قابل اجرا است.', '❌ This command can only be used in a group.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران همین گروه می‌توانند این فرمان را اجرا کنند.', '❌ Only admins of this group can run this command.', language);
      return true;
    }
    const botIds = socket.user ? [socket.user.id, socket.user.lid, socket.user.phoneNumber] : [];
    if (!botIds.some(Boolean) || !(await isAdminForSocket(socket, metadata, botIds))) {
      await sendText(socket, jid, '❌ ابتدا خود RAHMAN-XMD را مدیر همین گروه کنید؛ سپس فرمان را اجرا کنید.', '❌ Make RAHMAN-XMD an admin of this group first, then run the command.', language);
      return true;
    }
  }

  // Channel publishing is owner-only; user prompts and private replies stay in their chats.
  if (command === 'channelmenu' || command === 'channelpost') {
    if (!isOwner) {
      await sendText(socket, jid, '❌ فقط مالک ربات می‌تواند در کانال پست بگذارد.', '❌ Only the bot owner can publish to the channel.', language);
      return true;
    }
    try {
      if (typeof socket.newsletterMetadata !== 'function') throw new Error('Newsletter metadata API is unavailable.');
      const channel = await socket.newsletterMetadata('invite', '0029VbDJAKEA89MgRfGBVb3m');
      const channelJid = channel && channel.id;
      if (!channelJid || !String(channelJid).endsWith('@newsletter')) throw new Error('Could not resolve the official channel ID.');
      if (command === 'channelmenu') {
        const menuImage = await sharp(fs.readFileSync(path.join(__dirname, '..', 'gift', 'rahman-logo.webp')))
          .resize({ width: 640, height: 640, fit: 'contain' })
          .jpeg({ quality: 88 })
          .toBuffer();
        const channelPost = await socket.sendMessage(channelJid, {
          image: menuImage,
          caption: buildChannelMenuText()
        });
        if (!channelPost || !channelPost.key || !channelPost.message) throw new Error('WhatsApp did not return the published channel message.');
        await store.setChannelMenu(channelPost);
      } else {
        const announcement = args.join(' ').trim();
        if (!announcement || announcement.length > 1500) {
          await sendText(socket, jid, 'روش استفاده: .channelpost متن اطلاعیه (حداکثر ۱۵۰۰ حرف)', 'Usage: .channelpost announcement (up to 1500 characters)', language);
          return true;
        }
        await socket.sendMessage(channelJid, { text: '📢 RAHMAN-XMD Official Announcement\\n\\n' + announcement });
      }
      await sendText(socket, jid, '✅ پست در کانال ارسال شد.', '✅ The post was published to the channel.', language);
    } catch (error) {
      console.error('Channel publishing failed:', error.message);
      await sendText(socket, jid, '❌ ارسال به کانال ناموفق بود. دسترسی مدیر کانال و گزارش سرور را بررسی کنید.', '❌ Channel publishing failed. Check channel admin access and server logs.', language);
    }
    return true;
  }
  // Account-level settings are restricted to the owner of this WhatsApp session.
  if (['setonline', 'updatebio', 'groupsprivacy', 'getprivacy'].includes(command)) {
    if (!isOwner) {
      await sendText(socket, jid, '❌ این فرمان فقط برای مالک حساب ربات است.', '❌ This command is restricted to the bot account owner.', language);
      return true;
    }
    try {
      if (command === 'setonline') {
        const value = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(value)) {
          await sendText(socket, jid, 'روش استفاده: .setonline on یا .setonline off', 'Usage: .setonline on or .setonline off', language);
          return true;
        }
        if (typeof socket.sendPresenceUpdate !== 'function') throw new Error('Presence updates are unavailable in this Baileys build.');
        await socket.sendPresenceUpdate(value === 'on' ? 'available' : 'unavailable');
        await sendText(socket, jid, value === 'on' ? '✅ وضعیت آنلاین فعال شد.' : '✅ وضعیت آنلاین غیرفعال شد.', value === 'on' ? '✅ Online presence enabled.' : '✅ Online presence disabled.', language);
        return true;
      }
      if (command === 'updatebio') {
        const bio = args.join(' ').trim();
        if (!bio || bio.length > 139) {
          await sendText(socket, jid, 'روش استفاده: .updatebio متن (حداکثر ۱۳۹ حرف)', 'Usage: .updatebio text (up to 139 characters)', language);
          return true;
        }
        if (typeof socket.updateProfileStatus !== 'function') throw new Error('Profile status updates are unavailable in this Baileys build.');
        await socket.updateProfileStatus(bio);
        await sendText(socket, jid, '✅ بیوی واتساپ به‌روز شد.', '✅ WhatsApp profile bio updated.', language);
        return true;
      }
      if (command === 'groupsprivacy') {
        const value = (args[0] || '').toLowerCase();
        const allowed = ['all', 'contacts', 'contact_blacklist'];
        if (!allowed.includes(value)) {
          await sendText(socket, jid, 'روش استفاده: .groupsprivacy all | contacts | contact_blacklist', 'Usage: .groupsprivacy all | contacts | contact_blacklist', language);
          return true;
        }
        if (typeof socket.updateGroupsAddPrivacy !== 'function') throw new Error('WhatsApp group privacy updates are not supported by this Baileys build.');
        await socket.updateGroupsAddPrivacy(value);
        await sendText(socket, jid, '✅ تنظیم حریم خصوصی افزودن به گروه‌ها به‌روز شد.', '✅ Group-add privacy setting updated.', language);
        return true;
      }
      if (command === 'getprivacy') {
        if (typeof socket.fetchPrivacySettings !== 'function') throw new Error('Privacy settings lookup is unavailable in this Baileys build.');
        const privacy = await socket.fetchPrivacySettings(true);
        const lines = Object.entries(privacy || {}).map(([key, value]) => key + ': ' + String(value));
        await sendText(socket, jid, '🔐 تنظیمات حریم خصوصی واتساپ:\n' + (lines.join('\n') || 'اطلاعاتی دریافت نشد.'), '🔐 WhatsApp privacy settings:\n' + (lines.join('\n') || 'No settings were returned.'), language);
        return true;
      }
    } catch (error) {
      console.error('Account settings command failed:', command, error.message);
      await sendText(socket, jid, '❌ این قابلیت در اتصال فعلی واتساپ پشتیبانی نشد. جزئیات در گزارش سرور ثبت شد.', '❌ This feature is not supported by the current WhatsApp connection. Details were logged on the server.', language);
      return true;
    }
  }
  // Search song titles against open-licensed Wikimedia Commons audio first.
  // This avoids relying on YouTube search, which may block server-side requests.
  if ((command === 'play' && !/^https:\/\//i.test(args.join(' ').trim())) || command === 'image' ||
      (command === 'video' && !/^https:\/\//i.test(args.join(' ').trim()))) {
    const query = args.join(' ').trim();
    const kind = command === 'image' ? 'image' : command === 'play' ? 'audio' : 'video';
    await sendText(socket, jid, '🔎 در حال جست‌وجوی رسانهٔ آزاد در ویکی‌مدیا کامنز...', '🔎 Searching open-licensed media on Wikimedia Commons...', language);
    try {
      const media = await searchCommonsMedia(query, kind);
      const attribution = '📚 ' + media.title + '\n👤 ' + media.artist + '\n📜 ' + media.license + '\n🔗 ' + media.source;
      if (kind === 'image') {
        await socket.sendMessage(jid, { image: { url: media.url }, caption: '🖼️ RAHMAN-XMD | عکس\n' + attribution });
      } else if (kind === 'audio') {
        await socket.sendMessage(jid, { audio: { url: media.url }, mimetype: media.mime || 'audio/ogg', ptt: false });
        await sendText(socket, jid, '🎵 منبع و مجوز فایل:\n' + attribution, '🎵 Source and license:\n' + attribution, language);
      } else {
        await socket.sendMessage(jid, { video: { url: media.url }, mimetype: media.mime || 'video/mp4', caption: '🎬 RAHMAN-XMD | ویدیو\n' + attribution });
      }
    } catch (error) {
      console.error('Commons media search failed:', kind, error.message);
      const fa = error.message === 'COMMONS_NO_RESULT'
        ? '❌ رسانهٔ آزاد مناسبی پیدا نشد. عنوان دیگری بنویسید یا لینک مستقیمِ مجاز بفرستید.'
        : '❌ جست‌وجوی رسانه فعلاً ناموفق شد؛ کمی بعد دوباره تلاش کنید.';
      const en = error.message === 'COMMONS_NO_RESULT'
        ? '❌ No suitable open-licensed media was found. Try another title or send a permitted direct link.'
        : '❌ Media search is temporarily unavailable. Please try again later.';
      await sendText(socket, jid, fa, en, language);
    }
    return true;
  }
  if (['play', 'video', 'download', 'yt', 'tiktok', 'instagram'].includes(command)) {
    const mediaInput = args.join(' ').trim();
    const searchQuery = command === 'play' && !/^https:\/\//i.test(mediaInput)
      ? normalizeSearchQuery(mediaInput) : '';
    const platform = searchQuery ? 'youtube' : detectPlatform(mediaInput);
    const expectedPlatform = command === 'yt' ? 'youtube' : command;
    if ((!searchQuery && (!platform || !validateMediaUrl(mediaInput))) ||
        (searchQuery && command !== 'play') ||
        (['yt', 'tiktok', 'instagram'].includes(command) && platform !== expectedPlatform)) {
      await sendText(socket, jid, '❌ لینک معتبر نیست. فقط لینک عمومی از سرویس‌های پشتیبانی‌شده را بفرستید.', '❌ Invalid link. Send a public link from a supported platform.', language);
      return true;
    }
    const mediaType = command === 'play' ? 'audio' : 'video';
    await sendText(socket, jid, searchQuery ? '🔎 آهنگ جست‌وجو می‌شود؛ لطفاً کمی صبر کنید. فقط محتوایی را دریافت کنید که اجازهٔ ذخیره‌اش را دارید.' : '⏳ دریافت رسانه شروع شد؛ لطفاً کمی صبر کنید. فقط محتوایی را دریافت کنید که اجازهٔ ذخیره‌اش را دارید.', searchQuery ? '🔎 Searching for the song. Please wait. Only download content you have permission to save.' : '⏳ Media download started. Please wait. Only download content you have permission to save.', language);
    let result;
    try {
      result = await downloadMedia(mediaInput, mediaType, searchQuery ? { searchQuery } : {});
      const caption = '✅ RAHMAN-XMD | ' + (mediaType === 'audio' ? 'Audio' : 'Video') + '\n📦 ' + (result.size / (1024 * 1024)).toFixed(1) + ' MB';
      if (mediaType === 'audio') {
        await socket.sendMessage(jid, { audio: { url: result.filePath }, mimetype: result.mimetype, ptt: false });
      } else {
        await socket.sendMessage(jid, { video: { url: result.filePath }, mimetype: result.mimetype, caption });
      }
    } catch (error) {
      console.error('Media download failed:', error.message, error.downloaderStderr ? error.downloaderStderr.slice(-3000) : '');
      const messages = error.message === 'DOWNLOAD_BUSY'
        ? ['⏳ دانلودهای دیگر در جریان است؛ کمی بعد دوباره تلاش کنید.', '⏳ Other downloads are in progress. Please try again shortly.']
        : error.message === 'MEDIA_TOO_LARGE'
          ? ['❌ حجم فایل بیشتر از حد مجاز ۴۵ مگابایت است.', '❌ The file exceeds the 45 MB limit.']
          : error.message === 'DOWNLOADER_NOT_INSTALLED'
            ? ['❌ ابزار دانلود در سرور نصب نشده است؛ گزارش استقرار را بررسی کنید.', '❌ The downloader is not installed on the server. Check deployment logs.']
            : ['❌ دریافت این رسانه ناموفق شد؛ ممکن است لینک خصوصی، حذف‌شده یا توسط سرویس محدود شده باشد.', '❌ Download failed. The link may be private, removed, or restricted by the platform.'];
      await sendText(socket, jid, messages[0], messages[1], language);
    } finally {
      await cleanupDownload(result);
    }
    return true;
  }
  if (command === 'mode') {
    if (!isOwner) {
      await sendText(socket, jid, '❌ فقط مالک ربات می‌تواند حالت را تغییر دهد.', '❌ Only the bot owner can change the mode.', language);
      return true;
    }
    const selected = (args[0] || '').toLowerCase();
    if (!['public', 'private'].includes(selected)) {
      await sendText(socket, jid, 'روش استفاده: .mode public یا .mode private', 'Usage: .mode public or .mode private', language);
      return true;
    }
    await store.setBotMode(ownerId, selected);
    await sendText(socket, jid,
      selected === 'private'
        ? '🔒 حالت خصوصی فعال شد. مالک دسترسی کامل دارد و مدیران گروه فقط فرمان‌های مدیریتی را اجرا می‌کنند؛ کاربران عادی دسترسی ندارند.'
        : '🌐 حالت عمومی فعال شد. مالک، مدیران گروه و کاربران عادی مطابق سطح دسترسی خود می‌توانند از فرمان‌ها استفاده کنند.',
      selected === 'private'
        ? '🔒 Private mode enabled. The owner has full access; group admins can use admin commands only; regular users have no command access.'
        : '🌐 Public mode enabled. The owner, group admins, and regular users can use commands according to their permission level.',
      language);
    return true;
  }
  if (command === 'botname') {
    if (!isOwner) {
      await sendText(socket, jid, '❌ فقط مالک ربات می‌تواند نام را تغییر دهد.', '❌ Only the bot owner can change the name.', language);
      return true;
    }
    const name = args.join(' ').trim();
    if (!name || name.length > 25) {
      await sendText(socket, jid, 'نام را بنویسید؛ حداکثر ۲۵ حرف. نمونه: .botname RAHMAN-XMD', 'Provide a name up to 25 characters. Example: .botname RAHMAN-XMD', language);
      return true;
    }
    if (typeof socket.updateProfileName !== 'function') {
      await sendText(socket, jid, '❌ تغییر نام پروفایل در این نسخه پشتیبانی نمی‌شود.', '❌ Profile-name updates are not supported by this connection.', language);
      return true;
    }
    await socket.updateProfileName(name);
    await sendText(socket, jid, '✅ نام پروفایل واتساپ تغییر کرد.', '✅ WhatsApp profile name updated.', language);
    return true;
  }
  if (command === 'setwelcome' || command === 'setgoodbye') {
    const isWelcome = command === 'setwelcome';
    if (!isGroup) {
      await sendText(socket, jid, 'این فرمان را داخل گروه موردنظر بفرستید.', 'Send this command inside the target group.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران همین گروه می‌توانند پیام خوش‌آمد و خداحافظی را تنظیم کنند.', '❌ Only admins of this group can customize welcome and goodbye messages.', language);
      return true;
    }
    const customText = args.join(' ').trim();
    if (!customText || customText.length > 500) {
      await sendText(socket, jid,
        isWelcome ? 'روش استفاده: .setwelcome متن خوش‌آمدگویی (حداکثر ۵۰۰ حرف)' : 'روش استفاده: .setgoodbye متن خداحافظی (حداکثر ۵۰۰ حرف)',
        isWelcome ? 'Usage: .setwelcome welcome text (up to 500 characters)' : 'Usage: .setgoodbye goodbye text (up to 500 characters)', language);
      return true;
    }
    if (isWelcome) settings.welcomeText = customText;
    else settings.goodbyeText = customText;
    await saveSettings(jid, settings);
    await sendText(socket, jid,
      isWelcome ? '✅ پیام خوش‌آمدگویی ذخیره شد.' : '✅ پیام خداحافظی ذخیره شد.',
      isWelcome ? '✅ Welcome message saved.' : '✅ Goodbye message saved.', language);
    return true;
  }
  if (['ai', 'gpt', 'gemini', 'translate', 'summarize', 'joke', 'fact', 'motivation'].includes(command)) {
    const userText = args.join(' ').trim();
    const taskPrompts = {
      translate: 'Translate the following text. If the target language is not specified, provide Dari Persian and English. Preserve meaning and tone. Text: ',
      summarize: 'Summarize the following text clearly in Dari Persian and English. Text: ',
      joke: 'Tell one clean, age-appropriate joke in Dari Persian and English. Topic: ',
      fact: 'Share one accurate, interesting educational fact in Dari Persian and English about: ',
      motivation: 'Write one short, positive, realistic motivational sentence in Dari Persian and English about: '
    };
    const prompt = taskPrompts[command] ? taskPrompts[command] + userText : userText;
    if (!userText) {
      await sendText(socket, jid, 'روش استفاده: .' + command + ' سوال شما', 'Usage: .' + command + ' your question', language);
      return true;
    }
    try {
      let answer;
      if (command === 'gemini') {
        const key = process.env.GEMINI_API_KEY;
        if (!key) throw new Error('GEMINI_API_KEY is not configured');
        const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' + encodeURIComponent(key), {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: 'Answer in both Persian (Dari) and English. Put the Persian answer first, then the English version. Keep both versions concise and accurate.' }] }, contents: [{ parts: [{ text: prompt }] }] })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error && data.error.message || 'Gemini request failed');
        answer = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts.map(part => part.text || '').join('');
      } else {
        const key = process.env.OPENAI_API_KEY;
        if (!key) throw new Error('OPENAI_API_KEY is not configured');
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: 'Answer in both Persian (Dari) and English. Put the Persian answer first, then the English version. Keep both versions concise and accurate.' }, { role: 'user', content: prompt }], max_tokens: 900 })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error && data.error.message || 'OpenAI request failed');
        answer = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      }      if (!answer) throw new Error('The AI provider returned an empty response');
      await socket.sendMessage(jid, { text: '🤖 RAHMAN-XMD AI | هوش مصنوعی رحمان\\n\\n' + answer.slice(0, 3500) + '\\n\\n📢 کانال رسمی | Official channel:\\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m' });    } catch (error) {
      console.error('AI command error:', error.message);
      const missing = error.message.includes('_API_KEY is not configured');
      await sendText(socket, jid,
        missing ? '❌ کلید سرویس هوش مصنوعی در تنظیمات سرور ثبت نشده است.' : '❌ ارتباط با سرویس هوش مصنوعی ناموفق بود؛ بعداً دوباره تلاش کنید.',
        missing ? '❌ The AI provider API key is not configured on the server.' : '❌ The AI provider request failed. Please try again later.', language);
    }
    return true;
  }
  if (command === 'font') {
    const value = args.join(' ').trim();
    if (!value || value.length > 300) {
      await sendText(socket, jid, 'روش استفاده: .font متن (حداکثر ۳۰۰ حرف)', 'Usage: .font text (up to 300 characters)', language);
      return true;
    }
    const normal = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bold = '𝗔𝗕𝗖𝗗𝗘𝗙𝗚𝗛𝗜𝗝𝗞𝗟𝗠𝗡𝗢𝗣𝗤𝗥𝗦𝗧𝗨𝗩𝗪𝗫𝗬𝗭𝗮𝗯𝗰𝗱𝗲𝗳𝗴𝗵𝗶𝗷𝗸𝗹𝗺𝗻𝗼𝗽𝗾𝗿𝘀𝘁𝘂𝘃𝘄𝘅𝘆𝘇𝟬𝟭𝟮𝟯𝟰𝟱𝟲𝟳𝟴𝟵';
    const styled = Array.from(value, char => { const index = normal.indexOf(char); return index < 0 ? char : Array.from(bold)[index]; }).join('');
    await socket.sendMessage(jid, { text: styled + '\n\n📢 کانال رسمی | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m' });
    return true;
  }
  if (command === 'sticker') {
    let tempInput = '';
    let tempOutput = '';
    try {
      let mediaMessage = null;
      const directBody = getUnwrappedMessageBody(message) || {};
      const directMedia = directBody.imageMessage || directBody.videoMessage;
      if (directMedia) {
        mediaMessage = message;
      } else {
        const context = getMessageContextInfo(message);
        const quoted = context && context.quotedMessage;
        if (quoted && (quoted.imageMessage || quoted.videoMessage)) {
          mediaMessage = {
            key: {
              remoteJid: jid,
              id: context.stanzaId || 'quoted-media',
              fromMe: false,
              ...(context.participant ? { participant: context.participant } : {})
            },
            message: quoted
          };
        }
      }
      if (!mediaMessage) {
        await sendText(socket, jid,
          'برای ساخت استیکر، عکس یا ویدیو را ریپلای کنید و .sticker بفرستید.',
          'Reply to an image or video and send .sticker to create a sticker.', language);
        return true;
      }
      const mediaBody = getUnwrappedMessageBody(mediaMessage);
      const image = mediaBody && mediaBody.imageMessage;
      const video = mediaBody && mediaBody.videoMessage;
      const selectedMedia = image || video;
      if (image) {
        if (!String(image.mimetype || '').toLowerCase().startsWith('image/')) {
          await sendText(socket, jid, '❌ فایل انتخاب‌شده عکس معتبر نیست.', '❌ The selected media is not a valid image.', language);
          return true;
        }
        if (Number(image.fileLength || 0) > 8 * 1024 * 1024) {
          await sendText(socket, jid, '❌ حجم عکس باید کمتر از ۸ مگابایت باشد.', '❌ The image must be smaller than 8 MB.', language);
          return true;
        }
        const input = await downloadMediaMessage(
          mediaMessage,
          'buffer',
          {},
          { logger: require('pino')({ level: 'silent' }), reuploadRequest: socket.updateMediaMessage }
        );
        if (!Buffer.isBuffer(input) || input.length === 0 || input.length > 8 * 1024 * 1024) {
          throw new Error('Image download was empty or exceeded the size limit.');
        }
        const sticker = await sharp(input, { limitInputPixels: 40000000 })
          .rotate()
          .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80, effort: 4 })
          .toBuffer();
        await socket.sendMessage(jid, { sticker });
        return true;
      }
      if (!video || !String(video.mimetype || '').toLowerCase().startsWith('video/')) {
        await sendText(socket, jid, '❌ فایل انتخاب‌شده عکس یا ویدیوی معتبر نیست.', '❌ The selected media is not a valid image or video.', language);
        return true;
      }
      if (Number(video.fileLength || 0) > 20 * 1024 * 1024) {
        await sendText(socket, jid, '❌ حجم ویدیو باید کمتر از ۲۰ مگابایت باشد.', '❌ The video must be smaller than 20 MB.', language);
        return true;
      }
      const input = await downloadMediaMessage(
        mediaMessage,
        'buffer',
        {},
        { logger: require('pino')({ level: 'silent' }), reuploadRequest: socket.updateMediaMessage }
      );
      if (!Buffer.isBuffer(input) || input.length === 0 || input.length > 20 * 1024 * 1024) {
        throw new Error('Video download was empty or exceeded the size limit.');
      }
      const token = Date.now() + '-' + Math.random().toString(16).slice(2);
      tempInput = path.join(os.tmpdir(), 'rahman-sticker-' + token + '.video');
      tempOutput = path.join(os.tmpdir(), 'rahman-sticker-' + token + '.webp');
      await fs.promises.writeFile(tempInput, input);
      const baseFfmpegArgs = [
        '-hide_banner', '-loglevel', 'error', '-y', '-i', tempInput,
        '-t', '6', '-an', '-vf',
        'fps=10,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black',
        '-loop', '0', '-c:v', 'libwebp', '-quality', '50', '-compression_level', '4',
        '-threads', '2', '-f', 'webp', tempOutput
      ];
      try {
        await execFileAsync('ffmpeg', baseFfmpegArgs, { timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
      } catch (firstError) {
        console.error('Animated sticker ffmpeg primary conversion failed:', {
          message: firstError.message,
          stderr: String(firstError.stderr || '').slice(0, 1800)
        });
        // Retry with a lighter encode for videos that exceed the primary encoder's limits.
        await fs.promises.unlink(tempOutput).catch(() => {});
        await execFileAsync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y', '-i', tempInput,
          '-t', '4', '-an', '-vf',
          'fps=8,scale=480:480:force_original_aspect_ratio=decrease:flags=bicubic,pad=480:480:(ow-iw)/2:(oh-ih)/2:color=black',
          '-loop', '0', '-c:v', 'libwebp', '-quality', '35', '-compression_level', '3',
          '-threads', '1', '-f', 'webp', tempOutput
        ], { timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
      }
      const sticker = await fs.promises.readFile(tempOutput);
      if (!sticker.length || sticker.length > 1024 * 1024) {
        throw new Error('Animated sticker output is empty or exceeds 1 MB.');
      }
      await socket.sendMessage(jid, { sticker });
      await sendText(socket, jid,
        '✅ استیکر متحرک ساخته شد. توجه: استیکر واتساپ صدا ندارد و حداکثر ۶ ثانیه از ویدیو استفاده شد.',
        '✅ Animated sticker created. WhatsApp stickers are silent; up to 6 seconds of the video were used.', language);
    } catch (error) {
      console.error('Sticker creation failed:', error.message);
      await sendText(socket, jid,
        '❌ ساخت استیکر ناموفق شد. ویدیوی کوتاه‌تر یا عکس دیگری امتحان کنید.',
        '❌ Sticker creation failed. Try a shorter video or another image.', language);
    } finally {
      for (const file of [tempInput, tempOutput]) {
        if (file) await fs.promises.unlink(file).catch(() => {});
      }
    }
    return true;
  }
  if (command === 'setbotpic') {
    if (!isOwner) {
      await sendText(socket, jid, '❌ فقط مالک ربات اجازه تغییر عکس پروفایل ربات را دارد.', '❌ Only the bot owner can change the bot profile photo.', language);
      return true;
    }
    const imageMessage = getImageSourceMessage(message);
    if (!imageMessage) {
      await sendText(socket, jid, '⚠️ روی عکس ریپلای کنید یا عکس را با متن .setbotpic بفرستید.', '⚠️ Reply to an image or send the image with the caption .setbotpic.', language);
      return true;
    }
    let tempImage;
    try {
      if (typeof socket.updateProfilePicture !== 'function') throw new Error('Bot profile update is unavailable');
      const downloaded = await downloadMediaMessage(imageMessage, 'buffer', {}, {
        logger: require('pino')({ level: 'silent' }),
        reuploadRequest: socket.updateMediaMessage
      });
      if (!Buffer.isBuffer(downloaded) || downloaded.length === 0 || downloaded.length > 8 * 1024 * 1024) throw new Error('Quoted image missing or too large');
      const metadata = await sharp(downloaded).metadata();
      if (!metadata.format || !['jpeg', 'png', 'webp', 'gif', 'tiff', 'avif'].includes(metadata.format)) throw new Error('Unsupported image format');
      tempImage = await sharp(downloaded).rotate().resize(640, 640, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
      const botJid = socket.user && (socket.user.id || socket.user.lid);
      if (!botJid) throw new Error('Bot account JID unavailable');
      await socket.updateProfilePicture(botJid, tempImage);
      await sendText(socket, jid, '✅ عکس پروفایل RAHMAN-XMD تغییر کرد.', '✅ RAHMAN-XMD profile photo updated.', language);
    } catch (error) {
      console.error('Bot profile picture update failed:', error && error.stack || error);
      await sendText(socket, jid, '❌ تغییر عکس ربات انجام نشد. عکس واضح JPG/PNG را امتحان کنید و گزارش خطای سرور بررسی شود.', '❌ Bot profile photo update failed. Try a clear JPG/PNG image; the server error log has details.', language);
    }
    return true;
  }
  if (command === 'setgrouppic') {
    const imageMessage = getImageSourceMessage(message);
    if (!imageMessage) {
      await sendText(socket, jid, '⚠️ روی عکس ریپلای کنید یا عکس را با متن .setgrouppic بفرستید.', '⚠️ Reply to an image or send the image with the caption .setgrouppic.', language);
      return true;
    }
    let tempImage;
    try {
      if (!isGroup) throw new Error('Group profile can only be changed inside a group.');
      const groupMetadata = await socket.groupMetadata(jid);
      if (!(await isAdminForSocket(socket, groupMetadata, socket.user))) throw new Error('RAHMAN-XMD is not an admin in this group.');
      if (typeof socket.updateProfilePicture !== 'function') throw new Error('Group profile update is unavailable in this Baileys build.');
      const downloaded = await downloadMediaMessage(imageMessage, 'buffer', {}, {
        logger: require('pino')({ level: 'silent' }),
        reuploadRequest: socket.updateMediaMessage
      });
      if (!Buffer.isBuffer(downloaded) || downloaded.length === 0 || downloaded.length > 8 * 1024 * 1024) {
        throw new Error('Quoted image is missing or exceeds the 8 MB limit.');
      }
      const metadata = await sharp(downloaded).metadata();
      if (!metadata.format || !['jpeg', 'png', 'webp', 'gif', 'tiff', 'avif'].includes(metadata.format)) {
        throw new Error('Quoted media is not a supported image.');
      }
      tempImage = await sharp(downloaded).rotate().resize(640, 640, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
      await socket.updateProfilePicture(jid, tempImage);
      await sendText(socket, jid, '✅ عکس پروفایل گروه با موفقیت تغییر کرد.', '✅ Group profile photo updated successfully.', language);
    } catch (error) {
      console.error('Group profile picture update failed:', error && error.stack || error);
      await sendText(socket, jid, '❌ تغییر عکس گروه انجام نشد. مدیر بودن ربات، دسترسی عکس و گزارش خطای سرور را بررسی کنید.', '❌ Group photo update failed. Check the bot admin role, image access, and server error log.', language);
    }
    return true;
  }
  if (command === 'grouppp') {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط داخل گروه کار می‌کند.', '❌ This command only works in a group.', language);
      return true;
    }
    try {
      if (typeof socket.profilePictureUrl !== 'function') throw new Error('Group profile lookup unavailable');
      const url = await socket.profilePictureUrl(jid, 'image');
      await socket.sendMessage(jid, { image: { url }, caption: '🖼️ عکس پروفایل گروه | Group profile photo' });
    } catch {
      await sendText(socket, jid, '❌ عکس پروفایل گروه در دسترس نیست.', '❌ Group profile photo is unavailable.', language);
    }
    return true;
  }
  if (command === 'qr') {
    const value = args.join(' ').trim();
    const qrUrl = 'https://quickchart.io/qr?size=500&margin=2&text=' + encodeURIComponent(value);
    try {
      await socket.sendMessage(jid, { image: { url: qrUrl }, caption: '🔳 کد QR | QR code\n' + value });
    } catch (error) {
      console.error('QR generation failed:', error.message);
      await sendText(socket, jid, '❌ ساخت کد QR ناموفق شد.', '❌ QR code generation failed.', language);
    }
    return true;
  }
  if (command === 'weather') {
    const place = args.join(' ').trim();
    try {
      const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
      geoUrl.search = new URLSearchParams({ name: place, count: '1', language: 'fa', format: 'json' }).toString();
      const geoResponse = await fetch(geoUrl, { signal: AbortSignal.timeout(12000) });
      if (!geoResponse.ok) throw new Error('Geocoding service failed');
      const geo = await geoResponse.json();
      const location = geo.results && geo.results[0];
      if (!location) throw new Error('WEATHER_LOCATION_NOT_FOUND');
      const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
      forecastUrl.search = new URLSearchParams({
        latitude: String(location.latitude), longitude: String(location.longitude),
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
        timezone: 'auto'
      }).toString();
      const weatherResponse = await fetch(forecastUrl, { signal: AbortSignal.timeout(12000) });
      if (!weatherResponse.ok) throw new Error('Weather service failed');
      const weather = await weatherResponse.json();
      const current = weather.current || {};
      const description = ({0:'آسمان صاف',1:'عمدتاً صاف',2:'نیمه‌ابری',3:'ابری',45:'مه‌آلود',48:'مه یخ‌زده',51:'نم‌نم باران',61:'باران',63:'باران متوسط',65:'باران شدید',71:'برف',80:'رگبار باران',95:'رعدوبرق'})[current.weather_code] || 'وضعیت متغیر';
      await sendText(socket, jid,
        '🌤️ آب‌وهوای ' + location.name + '\n🌡️ دما: ' + current.temperature_2m + '°C\n🤗 احساس‌مانند: ' + current.apparent_temperature + '°C\n💧 رطوبت: ' + current.relative_humidity_2m + '%\n💨 باد: ' + current.wind_speed_10m + ' km/h\n' + description,
        '🌤️ Weather in ' + location.name + '\n🌡️ Temperature: ' + current.temperature_2m + '°C\n🤗 Feels like: ' + current.apparent_temperature + '°C\n💧 Humidity: ' + current.relative_humidity_2m + '%\n💨 Wind: ' + current.wind_speed_10m + ' km/h\n' + description, language);
    } catch (error) {
      console.error('Weather lookup failed:', error.message);
      await sendText(socket, jid,
        error.message === 'WEATHER_LOCATION_NOT_FOUND' ? '❌ شهر پیدا نشد. نام شهر را واضح بنویسید.' : '❌ دریافت آب‌وهوا فعلاً ناموفق شد.',
        error.message === 'WEATHER_LOCATION_NOT_FOUND' ? '❌ City not found. Enter a clearer city name.' : '❌ Weather lookup failed temporarily.', language);
    }
    return true;
  }
  if (command === 'fullpp') {
    const target = getMentions(message)[0] || sender;
    try {
      if (typeof socket.profilePictureUrl !== 'function') throw new Error('Profile picture lookup unavailable');
      const url = await socket.profilePictureUrl(target, 'image');
      await socket.sendMessage(jid, { image: { url }, caption: '🖼️ RAHMAN-XMD | عکس پروفایل\\n🖼️ Profile photo\\n\\n📢 کانال رسمی | Official channel:\\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m' });
    } catch {
      await sendText(socket, jid, '❌ عکس پروفایل در دسترس نیست یا کاربر عکس عمومی ندارد.', '❌ Profile photo is unavailable or not public.', language);
    }
    return true;
  }
  if (command === 'delete') {
    const body = message.message || {};
    const context = body.extendedTextMessage && body.extendedTextMessage.contextInfo ||
      body.imageMessage && body.imageMessage.contextInfo ||
      body.videoMessage && body.videoMessage.contextInfo;
    if (!context || !context.stanzaId) {
      await sendText(socket, jid, 'برای حذف، روی پیام موردنظر پاسخ بدهید و .del را بفرستید.', 'Reply to the message you want to delete, then send .del.', language);
      return true;
    }
    const target = {
      remoteJid: jid,
      id: context.stanzaId,
      fromMe: normalizeJid(context.participant || '') === normalizeJid(socket.user && socket.user.id),
      ...(isGroup && context.participant ? { participant: context.participant } : {})
    };
    await socket.sendMessage(jid, { delete: target });
    await sendText(socket, jid, '✅ پیام حذف شد.', '✅ Message deleted.', language);
    return true;
  }
  if (['menu', 'help'].includes(command)) {
    const total = Math.floor(process.uptime());
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const duration = [days + 'd', hours + 'h', minutes + 'm', seconds + 's'].join(' ');
    const mode = await store.getBotMode(ownerId);
    const bilingualMenu = [
      '╭━━━『 ⚡ RAHMAN-XMD ⚡ 』━━━╮',
      '┃                              ┃',
      '┃       𓆩 𝐑𝐀𝐇𝐌𝐀𝐍 𝐗𝐌𝐃 𓆪       ┃',
      '┃     𝐍𝐄𝐗𝐓 𝐆𝐄𝐍𝐄𝐑𝐀𝐓𝐈𝐎𝐍 𝐁𝐎𝐓     ┃',
      '┃                              ┃',
      '┃   👑 𝐂𝐑𝐄𝐀𝐓𝐎𝐑: 𝐑𝐀𝐈𝐒 𝐑𝐀𝐇𝐌𝐀𝐍   ┃',
      '┃   🌐 𝐏𝐄𝐑𝐒𝐈𝐀𝐍 × 𝐄𝐍𝐆𝐋𝐈𝐒𝐇     ┃',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯',
      '',
      '╭━━━〔 🤖 𝐀𝐈 𝐒𝐘𝐒𝐓𝐄𝐌 〕━━━╮',
      '┃ .ai       ⟡ .هوش',
      '┃ .gpt      ⟡ .جی‌پی‌تی',
      '┃ .gpt4     ⟡ .جی‌پی‌تی‌چهار',
      '┃ .gemini   ⟡ .جمینای',
      '┃ .translate ⟡ .ترجمه',
      '┃ .summarize ⟡ .خلاصه',
      '┃ .joke     ⟡ .جوک',
      '┃ .fact     ⟡ .دانستنی',
      '┃ .font     ⟡ .فونت',
      '┃ .qr       ⟡ .کیوآرکد',
      '┃ .weather  ⟡ .آب‌وهوا',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━╯',
      '',
      '╭━━━〔 🎬 𝐌𝐄𝐃𝐈𝐀 〕━━━╮',
      '┃ .play      ⟡ .پخش',
      '┃ .video     ⟡ .ویدیو',
      '┃ .yt        ⟡ .یوتیوب',
      '┃ .tiktok    ⟡ .تیک‌تاک',
      '┃ .instagram ⟡ .اینستاگرام',
      '┃ .sticker   ⟡ .استیکر',
      '┃ .fullpp    ⟡ .عکس‌پروفایل',
      '┃ .grouppp   ⟡ .عکس‌گروه',
      '┃ .delete    ⟡ .حذف',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━╯',
      '',
      '╭━━━〔 👥 𝐆𝐑𝐎𝐔𝐏 𝐌𝐀𝐍𝐀𝐆𝐄𝐌𝐄𝐍𝐓 〕━━━╮',
      '┃ .kick      ⟡ .اخراج',
      '┃ .add       ⟡ .افزودن',
      '┃ .promote   ⟡ .ارتقا',
      '┃ .demote    ⟡ .عزل',
      '┃ .tagall    ⟡ .منشن‌همه',
      '┃ .hidetag   ⟡ .تگ‌مخفی',
      '┃ .groupinfo ⟡ .اطلاعات‌گروه',
      '┃ .admins    ⟡ .مدیران',
      '┃ .groupname ⟡ .نام‌گروه',
      '┃ .groupdesc ⟡ .توضیحات‌گروه',
      '┃ .linkgroup ⟡ .لینک‌گروه',
      '┃ .revoke    ⟡ .لغولینک',
      '┃ .mute      ⟡ .سکوت',
      '┃ .unmute    ⟡ .رفع‌سکوت',
      '┃ .leave     ⟡ .ترک',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━╯',
      '',
      '╭━━━〔 🛡️ 𝐒𝐄𝐂𝐔𝐑𝐈𝐓𝐘 〕━━━╮',
      '┃ .antilink      ⟡ .ضدلینک',
      '┃ .antibot       ⟡ .ضدربات',
      '┃ .antispam      ⟡ .ضداسپم',
      '┃ .antisticker   ⟡ .ضداستیکر',
      '┃ .antibadsticker ⟡ .ضداستیکرخراب',
      '┃ .antibadvideo  ⟡ .ضدویدیوی‌خراب',
      '┃ .antiinsult    ⟡ .ضدتوهین',
      '┃ .badword       ⟡ .کلمه‌ممنوع',
      '┃ .linkallow     ⟡ .اجازه‌لینک',
      '┃ .warn          ⟡ .هشدار',
      '┃ .warnings      ⟡ .هشدارها',
      '┃ .resetwarn     ⟡ .پاک‌کردن‌هشدار',
      '┃ .welcome       ⟡ .خوشامد',
      '┃ .goodbye       ⟡ .خداحافظی',
      '┃ .settings      ⟡ .تنظیمات',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━╯',
      '',
      '╭━━━〔 ⚙️ 𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒 〕━━━╮',
      '┃ .lang          ⟡ .زبان',
      '┃ .mode          ⟡ .حالت',
      '┃ .botname       ⟡ .نام‌ربات',
      '┃ .setbotpic     ⟡ .تغییر‌پروفایل‌ربات',
      '┃ .setgrouppic   ⟡ .تغییر‌پروفایل‌گروه',
      '┃ .setonline     ⟡ .آنلاین',
      '┃ .ping          ⟡ .پینگ',
      '┃ .alive         ⟡ .زنده',
      '┃ .uptime        ⟡ .فعالیت',
      '┃ .jid           ⟡ .شناسه',
      '┃ .repo          ⟡ .مخزن',
      '┃ .updatebio     ⟡ .تغییر‌بیو',
      '┃ .getprivacy    ⟡ .حریم‌خصوصی',
      '┃ .groupsprivacy ⟡ .حریم‌گروه',
      '┃ .channelmenu   ⟡ .منوی‌کانال',
      '┃ .channelpost   ⟡ .اطلاعیه‌کانال',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━╯',
      '',
      '╭━━━━━━━━━━━━━━━━━━━━━━━━━━━━╮',
      '┃ 👑 𝐑𝐀𝐈𝐒 𝐑𝐀𝐇𝐌𝐀𝐍             ┃',
      '┃ ⚡ 𝐏𝐎𝐖𝐄𝐑𝐄𝐃 𝐁𝐘 𝐑𝐀𝐇𝐌𝐀𝐍-𝐗𝐌𝐃   ┃',
      '┃ 📢 مشاهده کانال رسمی | View Channel ┃',
      '┃ https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m ┃',
      '╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯'
    ].join('\n');
    const menuText = bilingualMenu;
    // Preserve the original RAHMAN-XMD menu layout and logo preview.
    // The only requested addition is a direct official-channel button.
    try {
      const menuLogo = await sharp(fs.readFileSync(path.join(__dirname, '..', 'gift', 'rahman-logo.webp')))
        .resize({ width: 320, height: 320, fit: 'contain' })
        .jpeg({ quality: 82 })
        .toBuffer();
      await socket.sendMessage(jid, {
        text: menuText,
        templateButtons: [{
          index: 1,
          urlButton: {
            displayText: '📢 مشاهده کانال | View Channel',
            url: 'https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'
          }
        }],
        contextInfo: {
          externalAdReply: {
            title: '✦ RAHMAN-XMD ✦',
            body: 'دستیار هوشمند واتساپ | Powerful WhatsApp Assistant',
            mediaType: 1,
            renderLargerThumbnail: true,
            thumbnail: menuLogo,
            sourceUrl: 'https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'
          }
        }
      });
    } catch (error) {
      console.error('Menu text with logo preview could not be sent:', error.message);
      await sendText(socket, jid, menuText, menuText, language);
    }
    return true;
  }
  if (command === 'creator') {
    await sendText(socket, jid, '👑 سازندهٔ RAHMAN-XMD: RAIS RAHMAN', '👑 RAHMAN-XMD creator: RAIS RAHMAN', language);
    return true;
  }
  if (command === 'status') {
    const mode = await store.getBotMode(ownerId);
    const duration = Math.floor(process.uptime());
    await sendText(socket, jid,
      '🟢 وضعیت: فعال\\n🔐 حالت: ' + (mode === 'private' ? 'خصوصی' : 'عمومی') + '\\n⏱ زمان فعالیت: ' + duration + ' ثانیه',
      '🟢 Status: Online\\n🔐 Mode: ' + (mode === 'private' ? 'Private' : 'Public') + '\\n⏱ Uptime: ' + duration + ' seconds', language);
    return true;
  }
  if (command === 'time') {
    const now = new Date();
    const faTime = new Intl.DateTimeFormat('fa-AF', { timeZone: 'Asia/Kabul', dateStyle: 'full', timeStyle: 'medium' }).format(now);
    const enTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kabul', dateStyle: 'full', timeStyle: 'medium' }).format(now);
    await sendText(socket, jid, '🕒 زمان افغانستان: ' + faTime, '🕒 Afghanistan time: ' + enTime, language);
    return true;
  }
  if (command === 'alive' || command === 'uptime') {
    const total = Math.floor(process.uptime());
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const duration = [days + 'd', hours + 'h', minutes + 'm', seconds + 's'].join(' ');
    await sendText(socket, jid, '🟢 RAHMAN-XMD فعال است.\n⏱ زمان فعالیت: ' + duration,
      '🟢 RAHMAN-XMD is online.\n⏱ Uptime: ' + duration, language);
    return true;
  }
  if (command === 'repo' || command === 'script') {
    await sendText(socket, jid, '📦 مخزن اصلی ربات:\nhttps://github.com/rahmantek578-lgtm/RAHMAN-XMD',
      '📦 Bot source repository:\nhttps://github.com/rahmantek578-lgtm/RAHMAN-XMD', language);
    return true;
  }
  if (command === 'jid') {
    await sendText(socket, jid, '🆔 شناسهٔ این گفتگو: ' + jid, '🆔 This chat JID: ' + jid, language);
    return true;
  }
  if (command === 'ping') {
    await sendText(socket, jid, '✅ ربات فعال است.', '✅ Bot is online.', language);
    return true;
  }
  if (command === 'rps') {
    const choices = ['rock', 'paper', 'scissors'];
    const labels = { rock: ['سنگ', 'Rock'], paper: ['کاغذ', 'Paper'], scissors: ['قیچی', 'Scissors'] };
    const player = args[0].toLowerCase();
    const bot = choices[Math.floor(Math.random() * choices.length)];
    const playerWins = (player === 'rock' && bot === 'scissors') ||
      (player === 'paper' && bot === 'rock') || (player === 'scissors' && bot === 'paper');
    const outcome = player === bot ? ['مساوی شدید!', 'It is a draw!'] :
      playerWins ? ['تو برنده شدی! 🏆', 'You win! 🏆'] : ['ربات برنده شد! 🤖', 'The bot wins! 🤖'];
    await sendText(socket, jid,
      '🎮 سنگ، کاغذ، قیچی | انتخاب تو: ' + labels[player][0] + ' | انتخاب ربات: ' + labels[bot][0] + '\n' + outcome[0],
      '🎮 Rock, Paper, Scissors | Your choice: ' + labels[player][1] + ' | Bot choice: ' + labels[bot][1] + '\n' + outcome[1], language);
    return true;
  }
  if (command === 'coin') {
    const heads = Math.random() < 0.5;
    await sendText(socket, jid, '🪙 سکه RAHMAN-XMD: ' + (heads ? 'شیر' : 'خط'), '🪙 RAHMAN-XMD coin: ' + (heads ? 'Heads' : 'Tails'), language);
    return true;
  }  if (command === 'dice') {
    const roll = Math.floor(Math.random() * 6) + 1;
    const faces = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
    await sendText(socket, jid,      '🎲 تاس RAHMAN-XMD: ' + faces[roll - 1] + '  عدد: ' + roll,
      '🎲 RAHMAN-XMD dice: ' + faces[roll - 1] + '  Result: ' + roll,
      language);
    return true;
  }
  if (['tagall', 'hidetag'].includes(command)) {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط در گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیر گروه می‌تواند همه را تگ کند.', '❌ Only group admins can tag members.', language);
      return true;
    }
    const botJid = normalizeJid(socket.user && socket.user.id);
    const members = [...new Set((metadata.participants || [])
      .map(item => item.id || item.jid || item.lid)
      .filter(Boolean)
      .map(member => String(member).trim())
      .filter(member => normalizeJid(member) !== botJid))];
    const note = args.join(' ').trim();
    if (!members.length) {
      await sendText(socket, jid, 'اعضای گروه پیدا نشدند.', 'No group members were found.', language);
      return true;
    }
    if (command === 'tagall') {
      // WhatsApp needs literal @mentions in the message body as well as the
      // mentionedJid metadata. Previously only metadata was sent, so members
      // were not visibly tagged in the announcement.
      const mentionLines = members.map(member => '@' + normalizeJid(member).split('@')[0]);
      const header = '📢 اطلاعیه برای همه اعضا | Announcement for all members';
      const body = note ? '\n' + note : '';
      const footer = '\n\n📢 کانال رسمی | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m';
      await socket.sendMessage(jid, { text: header + body + '\n\n' + mentionLines.join('\n') + footer, mentions: members });
    } else {
      await socket.sendMessage(jid, { text: (note || '📢') + '\n\n📢 کانال رسمی | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m', mentions: members });
    }
    return true;
  }
  if (['promote', 'demote', 'kick', 'add'].includes(command)) {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط در گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیر گروه می‌تواند این کار را انجام دهد.', '❌ Only group admins can do this.', language);
      return true;
    }
    const botJid = socket.user && socket.user.id;
    if (!botJid || !(await isAdminForSocket(socket, metadata, socket.user))) {
      await sendText(socket, jid, '❌ ابتدا ربات را مدیر گروه کنید.', '❌ Make the bot a group admin first.', language);
      return true;
    }
    let targets = ['kick', 'promote', 'demote'].includes(command)
      ? [getQuotedParticipant(message) || getMentions(message)[0]].filter(Boolean)
      : getMentions(message);
    if (!targets.length && command === 'add') {
      const number = (args[0] || '').replace(/\D/g, '');
      if (/^\d{8,15}$/.test(number)) targets = [number + '@s.whatsapp.net'];
    }
    if (!targets.length) {
      await sendText(socket, jid, 'روی پیام عضو ریپلای کنید و .k را بفرستید. برای افزودن، شماره با کد کشور را بنویسید.', 'Reply to a member\'s message and send .k. For add, provide a phone number with country code.', language);
      return true;
    }
    if (['promote', 'demote', 'kick'].includes(command)) {
      const target = targets[0];
      if (command === 'kick' && await isAdminForSocket(socket, metadata, target)) {
        await sendText(socket, jid, '❌ این دستور فقط برای اخراج اعضای عادی است؛ ادمین‌های گروه قابل اخراج نیستند.', '❌ This command only removes regular members. Group admins cannot be removed with .k.', language);
        return true;
      }
      if (command === 'promote' && await isAdminForSocket(socket, metadata, target)) {
        await sendText(socket, jid, 'ℹ️ این عضو از قبل مدیر است.', 'ℹ️ This member is already an admin.', language);
        return true;
      }
      if (command === 'demote' && !(await isAdminForSocket(socket, metadata, target))) {
        await sendText(socket, jid, 'ℹ️ این عضو مدیر گروه نیست.', 'ℹ️ This member is not a group admin.', language);
        return true;
      }
      const exists = (metadata.participants || []).some(participant =>
        [...jidAliases(participant)].some(alias => jidAliases(target).has(alias))
      );
      if (!exists) {
        await sendText(socket, jid, '❌ عضو موردنظر در این گروه پیدا نشد.', '❌ The replied member was not found in this group.', language);
        return true;
      }
    }
    const action = command === 'kick' ? 'remove' : command;
    await socket.groupParticipantsUpdate(jid, targets, action);
    await sendText(socket, jid, '✅ درخواست انجام شد.', '✅ Action completed.', language);
    return true;
  }
  if (['groupname', 'groupdesc'].includes(command)) {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط در گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیر گروه می‌تواند مشخصات گروه را تغییر دهد.', '❌ Only group admins can edit group details.', language);
      return true;
    }
    const value = args.join(' ').trim();
    if (!value || value.length > (command === 'groupname' ? 100 : 500)) {
      await sendText(socket, jid, command === 'groupname' ? 'نام گروه را بنویسید.' : 'توضیح گروه را بنویسید.', command === 'groupname' ? 'Provide a group name.' : 'Provide a group description.', language);
      return true;
    }
    if (command === 'groupname') await socket.groupUpdateSubject(jid, value);
    else await socket.groupUpdateDescription(jid, value);
    await sendText(socket, jid, '✅ مشخصات گروه به‌روز شد.', '✅ Group details updated.', language);
    return true;
  }
  if (command === 'admins') {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط در گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    metadata = metadata || await socket.groupMetadata(jid);
    const admins = (metadata.participants || []).filter(item => item.admin === 'admin' || item.admin === 'superadmin');
    const mentions = admins.map(item => item.id || item.jid).filter(Boolean);
    await socket.sendMessage(jid, { text: '👮 مدیران گروه | Group admins: ' + mentions.map(value => '@' + value.split('@')[0].split(':')[0]).join(' ') + '\n\n📢 کانال رسمی | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m', mentions });
    return true;
  }
  if (['mute', 'unmute', 'revoke'].includes(command)) {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط در گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیر گروه می‌تواند این کار را انجام دهد.', '❌ Only group admins can do this.', language);
      return true;
    }
    if (!(await isAdminForSocket(socket, metadata, socket.user))) {
      await sendText(socket, jid, '❌ ابتدا ربات را مدیر گروه کنید.', '❌ Make the bot a group admin first.', language);
      return true;
    }
    if (command === 'mute' || command === 'unmute') {
      try {
        await socket.groupSettingUpdate(jid, command === 'mute' ? 'announcement' : 'not_announcement');
        await sendText(socket, jid,
          command === 'mute' ? '🔇 ارسال پیام فقط برای مدیران فعال شد.' : '🔊 سکوت گروه برداشته شد؛ همه اعضا می‌توانند پیام بفرستند.',
          command === 'mute' ? '🔇 Only admins can send messages now.' : '🔊 Group mute lifted; all members can send messages.',
          language);
      } catch (error) {
        console.error('Group mute/unmute failed:', error.message);
        await sendText(socket, jid, '❌ تغییر سکوت گروه انجام نشد. دسترسی مدیر ربات و وضعیت گروه را بررسی کنید.', '❌ Could not change group mute settings. Check the bot admin role and group state.', language);
      }
    } else {
      await socket.groupRevokeInvite(jid);
      await sendText(socket, jid, '✅ لینک دعوت قبلی باطل شد.', '✅ The previous invite link was revoked.', language);
    }
    return true;
  }
  if (command === 'leave') {
    if (!isGroup || !isOwner) {
      await sendText(socket, jid, '❌ این فرمان فقط برای مالک و داخل گروه است.', '❌ Only the owner can make the bot leave a group.', language);
      return true;
    }
    await socket.groupLeave(jid);
    return true;
  }
  if (command === 'linkgroup') {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط در گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin()) || !(await isAdminForSocket(socket, metadata, socket.user))) {
      await sendText(socket, jid, '❌ برای دریافت لینک، ربات و شما باید مدیر گروه باشید.', '❌ Both you and the bot must be group admins to get the invite link.', language);
      return true;
    }
    const code = await socket.groupInviteCode(jid);
    await sendText(socket, jid, '🔗 لینک گروه: https://chat.whatsapp.com/' + code, '🔗 Group link: https://chat.whatsapp.com/' + code, language);
    return true;
  }
  if (command === 'groupinfo') {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط داخل گروه کار می‌کند.', '❌ This command only works in groups.', language);
      return true;
    }
    metadata = await socket.groupMetadata(jid);
    await sendText(socket, jid,
      '👥 نام گروه: ' + metadata.subject + '\n👤 اعضا: ' + metadata.participants.length,
      '👥 Group: ' + metadata.subject + '\n👤 Members: ' + metadata.participants.length, language);
    return true;
  }
  if (['warn', 'warnings', 'resetwarn'].includes(command)) {
    if (!isGroup) {
      await sendText(socket, jid, '❌ این فرمان فقط داخل گروه قابل استفاده است.', '❌ This command only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران گروه می‌توانند اخطار اعضا را مدیریت کنند.', '❌ Only group admins can manage member warnings.', language);
      return true;
    }
    const target = normalizeJid(getMentions(message)[0]);
    metadata = metadata || await socket.groupMetadata(jid);
    const member = (metadata.participants || []).find(p => [...jidAliases(p)].includes(target));
    if (!member || await isAdminForSocket(socket, metadata, target)) {
      await sendText(socket, jid, '❌ عضو عادی گروه را تگ کنید؛ اخطار برای مدیران ثبت نمی‌شود.', '❌ Mention a regular group member. Admins cannot receive bot warnings.', language);
      return true;
    }
    const warningCounts = settings.warningCounts && typeof settings.warningCounts === 'object' ? settings.warningCounts : {};
    const key = target;
    const current = Math.max(0, Math.min(3, Number(warningCounts[key]) || 0));
    if (command === 'warnings') {
      await sendText(socket, jid, '⚠️ تعداد اخطارهای عضو: ' + current + ' از ۳', '⚠️ Member warning count: ' + current + ' of 3.', language);
      return true;
    }
    if (command === 'resetwarn') {
      delete warningCounts[key];
      settings.warningCounts = warningCounts;
      await saveSettings(jid, settings);
      await sendText(socket, jid, '✅ شمارنده اخطار عضو پاک شد.', '✅ Member warning count was reset.', language);
      return true;
    }
    const reason = args.slice(1).join(' ').trim() || 'عدم رعایت قوانین گروه | Group rules violation';
    const next = current + 1;
    warningCounts[key] = next;
    settings.warningCounts = warningCounts;
    await saveSettings(jid, settings);
    if (next >= 3) {
      const botIds = socket.user ? [socket.user.id, socket.user.lid, socket.user.phoneNumber] : [];
      if (botIds.some(Boolean) && await isAdminForSocket(socket, metadata, botIds)) {
        await socket.groupParticipantsUpdate(jid, [target], 'remove');
        await sendText(socket, jid, '⛔ عضو پس از دریافت ۳ اخطار از گروه حذف شد. دلیل: ' + reason, '⛔ The member was removed after 3 warnings. Reason: ' + reason, language);
      } else {
        await sendText(socket, jid, '⚠️ اخطار سوم ثبت شد، اما ربات مدیر گروه نیست و نمی‌تواند عضو را حذف کند. دلیل: ' + reason, '⚠️ The third warning was recorded, but the bot is not a group admin and cannot remove the member. Reason: ' + reason, language);
      }
    } else {
      await sendText(socket, jid, '⚠️ اخطار ' + next + ' از ۳ ثبت شد. دلیل: ' + reason, '⚠️ Warning ' + next + ' of 3 recorded. Reason: ' + reason, language);
    }
    return true;
  }
  if (command === 'antibot') {
    if (!isGroup) {
      await sendText(socket, jid, '❌ ضدربات فقط در گروه کار می‌کند.', '❌ Anti-Bot only works in groups.', language);
      return true;
    }
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیر گروه می‌تواند ضدربات را تنظیم کند.', '❌ Only a group admin can configure Anti-Bot.', language);
      return true;
    }
    const action = (args[0] || '').toLowerCase();
    if (action === 'on' || action === 'off') {
      settings.antibot = action === 'on';
      await saveSettings(jid, settings);
      await sendText(socket, jid, action === 'on' ? '✅ ضدربات فعال شد. فقط حساب‌هایی که مدیر مشخص کند بررسی می‌شوند.' : '✅ ضدربات غیرفعال شد.', action === 'on' ? '✅ Anti-Bot enabled. Only accounts explicitly identified by an admin will be checked.' : '✅ Anti-Bot disabled.', language);
      return true;
    }
    const targets = getMentions(message).map(normalizeJid).filter(Boolean);
    if (!targets.length) {
      await sendText(socket, jid, 'روش استفاده: .antibot on/off یا .antibot add/remove @عضو', 'Usage: .antibot on/off or .antibot add/remove @member', language);
      return true;
    }
    const target = targets[0];
    metadata = metadata || await socket.groupMetadata(jid);
    const targetIsMember = (metadata.participants || []).some(p => [...jidAliases(p)].some(alias => alias === target));
    if (!targetIsMember) {
      await sendText(socket, jid, '❌ عضو انتخاب‌شده در این گروه پیدا نشد.', '❌ The selected account is not a member of this group.', language);
      return true;
    }
    if (await isAdminForSocket(socket, metadata, target)) {
      await sendText(socket, jid, '❌ حساب مدیر گروه در فهرست ضدربات ثبت نمی‌شود.', '❌ Group admins cannot be added to the Anti-Bot list.', language);
      return true;
    }
    const botIds = socket.user ? [socket.user.id, socket.user.lid, socket.user.phoneNumber] : [];
    if (jidAliases(botIds).has(target)) {
      await sendText(socket, jid, '❌ خود RAHMAN-XMD را نمی‌توان در فهرست ضدربات ثبت کرد.', '❌ RAHMAN-XMD cannot be added to its own Anti-Bot list.', language);
      return true;
    }
    const listed = new Set((settings.antiBotUsers || []).map(normalizeJid));
    if (action === 'add') listed.add(target);
    else if (action === 'remove') listed.delete(target);
    else {
      await sendText(socket, jid, 'روش استفاده: .antibot add/remove @عضو', 'Usage: .antibot add/remove @member', language);
      return true;
    }
    settings.antiBotUsers = [...listed].slice(0, 50);
    await saveSettings(jid, settings);
    await sendText(socket, jid, action === 'add' ? '⚠️ حساب انتخاب‌شده به فهرست بررسی ضدربات اضافه شد. اگر پیام بفرستد، هشدار می‌گیرد و پس از ۳۰ ثانیه در صورت باقی‌ماندن در گروه اخراج می‌شود.' : '✅ حساب انتخاب‌شده از فهرست ضدربات حذف شد.', action === 'add' ? '⚠️ The selected account was added to the Anti-Bot review list. If it sends a message, it will be warned and removed after 30 seconds if it remains in the group.' : '✅ The selected account was removed from the Anti-Bot list.', language);
    return true;
  }
  if (command === 'settings') {
    if (!isGroup) {
      await sendText(socket, jid, '❌ تنظیمات گروه را داخل خود گروه ببینید.', '❌ View group settings inside the group chat.', language);
      return true;
    }
    await sendText(socket, jid,
      'تنظیمات گروه:\nضد لینک: ' + (settings.antilink ? 'روشن' : 'خاموش') + '\nحالت ضد لینک: ' + ((settings.antiLinkMode || 'warn') === 'kick' ? 'اخراج' : 'هشدار') +
      '\nضدربات: ' + (settings.antibot ? 'روشن' : 'خاموش') + '\nحساب‌های ثبت‌شده ضدربات: ' + (settings.antiBotUsers || []).length +
      '\nضد اسپم: ' + (settings.antispam ? 'روشن' : 'خاموش') +
      '\nضد استیکر: ' + (settings.antisticker ? 'روشن' : 'خاموش') +
      '\nضد استیکر خراب: ' + (settings.antibadsticker ? 'روشن' : 'خاموش') +
      '\nضد ویدیوی خراب: ' + (settings.antibadvideo ? 'روشن' : 'خاموش') +
      '\nاعضای مجاز لینک: ' + (settings.linkAllowedUsers || []).length +
      '\nضد توهین: ' + (settings.antiinsult ? 'روشن' : 'خاموش') +
      '\nواژه‌های ممنوع: ' + (settings.blockedWords || []).length +
      '\nخوش‌آمد: ' + (settings.welcome ? 'روشن' : 'خاموش') +
      '\nزبان پاسخ: ' + (settings.language === 'fa' ? 'فارسی' : settings.language === 'en' ? 'انگلیسی' : 'فارسی و انگلیسی') + '\nخداحافظی: ' + (settings.goodbye ? 'روشن' : 'خاموش'),
      'Group settings:\nAnti-link: ' + (settings.antilink ? 'ON' : 'OFF') + '\nAnti-link mode: ' + ((settings.antiLinkMode || 'warn') === 'kick' ? 'Kick' : 'Warn') +
      '\nAnti-Bot: ' + (settings.antibot ? 'ON' : 'OFF') + '\nRegistered Anti-Bot accounts: ' + (settings.antiBotUsers || []).length +
      '\nAnti-spam: ' + (settings.antispam ? 'ON' : 'OFF') +
      '\nAnti-sticker: ' + (settings.antisticker ? 'ON' : 'OFF') +
      '\nBroken stickers: ' + (settings.antibadsticker ? 'ON' : 'OFF') +
      '\nBroken videos: ' + (settings.antibadvideo ? 'ON' : 'OFF') +
      '\nLink-allowed members: ' + (settings.linkAllowedUsers || []).length +
      '\nAnti-insult: ' + (settings.antiinsult ? 'ON' : 'OFF') +
      '\nBlocked words: ' + (settings.blockedWords || []).length +
      '\nWelcome: ' + (settings.welcome ? 'ON' : 'OFF') +
      '\nReply language: ' + (settings.language === 'fa' ? 'Persian' : settings.language === 'en' ? 'English' : 'Persian and English') + '\nGoodbye: ' + (settings.goodbye ? 'ON' : 'OFF'), language);
    return true;
  }
  if (command === 'lang') {
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران گروه می‌توانند زبان پاسخ‌های این گروه را تغییر دهند.', '❌ Only group admins can change this group\'s reply language.', language);
      return true;
    }
    const selected = normalizeCommandToken(args[0]);
    settings.language = selected;
    await saveSettings(jid, settings);
    const labels = { fa: ['🇦🇫 زبان فارسی فعال شد.', '🇦🇫 Persian replies enabled.'], en: ['🇬🇧 زبان انگلیسی فعال شد.', '🇬🇧 English replies enabled.'], bilingual: ['🌐 پاسخ‌های فارسی و انگلیسی فعال شد.', '🌐 Persian and English replies enabled.'], ps: ['🇦🇫 فرمان‌های پشتو فعال شد؛ پاسخ‌ها فعلاً فارسی و انگلیسی هستند.', '🇦🇫 Pashto command aliases enabled; replies are currently Persian and English.'] };
    await sendText(socket, jid, labels[selected][0], labels[selected][1], selected === 'ps' ? 'bilingual' : selected);
    return true;
  }
  if (command === 'badword') {
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران گروه می‌توانند واژه‌ها را مدیریت کنند.', '❌ Only group admins can manage blocked words.', language);
      return true;
    }
    const action = (args[0] || '').toLowerCase();
    const words = Array.isArray(settings.blockedWords) ? settings.blockedWords : [];
    if (action === 'list') {
      const listFa = words.length ? words.map((word, index) => (index + 1) + '. ' + word).join('\\n') : 'فهرست واژه‌های ممنوع خالی است.';
      const listEn = words.length ? words.map((word, index) => (index + 1) + '. ' + word).join('\\n') : 'The blocked-word list is empty.';
      await sendText(socket, jid, '📋 واژه‌های ممنوع:\\n' + listFa, '📋 Blocked words:\\n' + listEn, language);
      return true;
    }
    if (action === 'clear') {
      settings.blockedWords = [];
      await saveSettings(jid, settings);
      await sendText(socket, jid, '✅ تمام واژه‌های ممنوع پاک شدند.', '✅ All blocked words were cleared.', language);
      return true;
    }
    const word = args.slice(1).join(' ').trim().toLowerCase();
    if (!['add', 'remove'].includes(action) || word.length < 2 || word.length > 40) {
      await sendText(socket, jid, 'روش استفاده: .badword add واژه | .badword remove واژه | .badword list | .badword clear', 'Usage: .badword add word | .badword remove word | .badword list | .badword clear', language);
      return true;
    }
    if (action === 'add' && !words.includes(word)) {
      if (words.length >= 50) {
        await sendText(socket, jid, '❌ فهرست حداکثر ۵۰ واژه دارد.', '❌ The list is limited to 50 words.', language);
        return true;
      }
      words.push(word);
    }
    settings.blockedWords = action === 'remove' ? words.filter(item => item !== word) : words;
    await saveSettings(jid, settings);
    await sendText(socket, jid, '✅ فهرست واژه‌ها به‌روز شد.', '✅ Blocked-word list updated.', language);
    return true;
  }
  if (command === 'linkallow') {
    if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران گروه می‌توانند فهرست اجازه لینک را تغییر دهند.', '❌ Only group admins can manage the link allowlist.', language);
      return true;
    }
    const action = args[0].toLowerCase();
    const targets = getMentions(message).map(normalizeJid).filter(Boolean);
    if (!targets.length) {
      await sendText(socket, jid, 'کاربر را با @ تگ کنید. نمونه: .linkallow add @کاربر', 'Mention a member. Example: .linkallow add @member', language);
      return true;
    }
    const allowed = new Set((settings.linkAllowedUsers || []).map(normalizeJid));
    for (const target of targets) action === 'add' ? allowed.add(target) : allowed.delete(target);
    settings.linkAllowedUsers = [...allowed].slice(0, 100);
    await saveSettings(jid, settings);
    await sendText(socket, jid, action === 'add' ? '✅ اجازه ارسال لینک برای عضو انتخاب‌شده فعال شد.' : '✅ اجازه ارسال لینک برای عضو انتخاب‌شده برداشته شد.', action === 'add' ? '✅ Link permission granted to the selected member.' : '✅ Link permission removed from the selected member.', language);
    return true;
  }
  const settingNames = {
    antilink: 'antilink', antispam: 'antispam', antisticker: 'antisticker', antibadsticker: 'antibadsticker', antibadvideo: 'antibadvideo', antiinsult: 'antiinsult', welcome: 'welcome', goodbye: 'goodbye'
  };
  if (Object.hasOwn(settingNames, command)) {
    if (['welcome', 'goodbye'].includes(command)) {
      if (!(await ensureAdmin())) {
        await sendText(socket, jid, '❌ فقط مدیران همین گروه می‌توانند خوش‌آمدگویی و خداحافظی را فعال یا غیرفعال کنند.', '❌ Only admins of this group can enable or disable welcome and goodbye messages.', language);
        return true;
      }
    } else if (!(await ensureAdmin())) {
      await sendText(socket, jid, '❌ فقط مدیران گروه می‌توانند این تنظیم را تغییر دهند.', '❌ Only group admins can change this setting.', language);
      return true;
    }
    const selected = (args[0] || '').toLowerCase();
    const allowedValues = ['antilink', 'antisticker'].includes(command) ? ['on', 'off', 'warn', 'kick'] : ['on', 'off'];
    if (!allowedValues.includes(selected)) {
      await sendText(socket, jid, 'روش استفاده: .antilink on/off یا .antilink warn یا .antilink kick', 'Usage: .antilink on/off, .antilink warn, or .antilink kick', language);
      return true;
    }
    if (['antilink', 'antisticker'].includes(command) && ['warn', 'kick'].includes(selected)) {
      settings[settingNames[command]] = true;
      settings[command === 'antilink' ? 'antiLinkMode' : 'antiStickerMode'] = selected;
    } else {
      settings[settingNames[command]] = selected === 'on';
      if (selected === 'off' && command === 'antisticker') settings.antiStickerMode = 'warn';
    }
    await saveSettings(jid, settings);
    const labels = {
      antilink: selected === 'off' ? ['حالت ضدلینک غیرفعال شد.', 'Anti-link mode disabled.'] : selected === 'warn' || selected === 'kick' ? [selected === 'warn' ? 'حالت هشدار ضدلینک فعال شد.' : 'حالت ضدلینک سخت‌گیرانه فعال شد.', selected === 'warn' ? 'Anti-link warning mode enabled.' : 'Strict anti-link mode enabled.'] : ['حالت ضدلینک فعال شد.', 'Anti-link mode enabled.'],
      antispam: ['حالت ضداسپم ' + (selected === 'on' ? 'فعال' : 'غیرفعال') + ' شد.', 'Anti-spam mode ' + (selected === 'on' ? 'enabled.' : 'disabled.')],
      antisticker: selected === 'off' ? ['حالت ضد استیکر غیرفعال شد.', 'Anti-sticker mode disabled.'] : ['warn', 'kick'].includes(selected) ? [selected === 'warn' ? 'حالت هشدار ضد استیکر فعال شد؛ استیکر حذف می‌شود و کاربر اخراج نمی‌شود.' : 'حالت اخراج ضد استیکر فعال شد؛ با ارسال استیکر، کاربر از گروه اخراج می‌شود.', selected === 'warn' ? 'Anti-sticker warning mode enabled; stickers are deleted without removing the sender.' : 'Anti-sticker kick mode enabled; the sender will be removed for posting a sticker.'] : ['حالت ضد استیکر فعال شد.', 'Anti-sticker mode enabled.'],
      antibadsticker: selected === 'off' ? ['فیلتر استیکر خراب غیرفعال شد.', 'Broken-sticker filter disabled.'] : process.env.OPENAI_API_KEY ? ['فیلتر استیکر خراب و بررسی محتوای هوش مصنوعی فعال شد.', 'Broken-sticker filtering and AI content review enabled.'] : ['فیلتر اطلاعات استیکر خراب فعال شد؛ بررسی محتوای توهین‌آمیز به کلید هوش مصنوعی نیاز دارد.', 'Broken-sticker metadata checks enabled; AI content review requires an API key.'],
      antibadvideo: ['حالت ضد ویدیوی خراب ' + (selected === 'on' ? 'فعال' : 'غیرفعال') + ' شد.', 'Broken-video filter ' + (selected === 'on' ? 'enabled.' : 'disabled.')],
      antiinsult: ['حالت ضد دشنام ' + (selected === 'on' ? 'فعال' : 'غیرفعال') + ' شد.', 'Anti-insult mode ' + (selected === 'on' ? 'enabled.' : 'disabled.')],
      welcome: ['حالت خوش‌آمدگویی ' + (selected === 'on' ? 'فعال' : 'غیرفعال') + ' شد.', 'Welcome-message mode ' + (selected === 'on' ? 'enabled.' : 'disabled.')],
      goodbye: ['حالت پیام خروج ' + (selected === 'on' ? 'فعال' : 'غیرفعال') + ' شد.', 'Goodbye-message mode ' + (selected === 'on' ? 'enabled.' : 'disabled.')]
    };
    await sendText(socket, jid, '✅ ' + labels[command][0], '✅ ' + labels[command][1], language);
    return true;
  }
  await sendText(socket, jid, '❓ این دستور هنوز فعال نشده است. برای دیدن فرمان‌های موجود .menu را بفرستید.', '❓ This command is not enabled yet. Send .menu to see available commands.', language);
  return true;
}

async function handleMessage(socket, message, store, ownerId) {
  if (!message || !message.message || !message.key.remoteJid) return;
  const jid = message.key.remoteJid;
  const isGroup = jid.endsWith('@g.us');
  const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
  if (!isGroup && !isPrivate) return;
  const settings = isGroup
    ? await store.getGroupSettings(ownerId, jid)
    : { language: 'bilingual', antilink: false, antispam: false, antisticker: false, antiinsult: false, blockedWords: [], welcome: false, goodbye: false };
  const sender = message.key.participant || message.key.remoteJid;
  try {
    const mode = await store.getBotMode(ownerId);
    // Each paired WhatsApp session is controlled only by its own account.
    // Do not grant owner access through a global OWNER_NUMBER or hard-coded numbers.
    const isOwner = Boolean(message.key.fromMe);
    // Private mode: owner has full access; group admins retain admin commands;
    // ordinary users and non-admin private-chat contacts cannot run commands.
    if (mode === 'private' && !isOwner) {
      // Private mode restricts command execution, not passive group moderation.
      // Let ordinary group messages continue to anti-link / anti-spam checks.
      const commandMatch = getText(message).trim().match(/^\.(\S+)/);
      if (commandMatch) {
        if (isPrivate) return;
        let rawRequestedCommand = commandMatch[1].toLowerCase();
        const privateCommandText = getText(message).trim();
        if (/^\.ضد\s+لینک(?=\s|$)/u.test(privateCommandText)) rawRequestedCommand = 'ضدلینک';
        else if (/^\.ضد\s+اسپم(?=\s|$)/u.test(privateCommandText)) rawRequestedCommand = 'ضداسپم';
        else if (/^\.ضد\s+استیکر(?=\s|$)/u.test(privateCommandText)) rawRequestedCommand = 'ضداستیکر';
        else if (/^\.ضد\s+ربات(?=\s|$)/u.test(privateCommandText)) rawRequestedCommand = 'ضدربات';
        const requestedCommand = lookupAlias(PERSIAN_COMMAND_ALIASES, rawRequestedCommand) || rawRequestedCommand;
        if (!PRIVATE_MODE_ADMIN_COMMANDS.has(requestedCommand)) return;
        const groupMetadata = await socket.groupMetadata(jid);
        if (!(await isAdminForSocket(socket, groupMetadata, sender))) return;
      }
    }
    if (await handleCommand(socket, message, settings, (groupJid, next) => store.setGroupSettings(ownerId, groupJid, next), store, ownerId, isOwner)) return;
    // Do not moderate messages sent by this bot account.
    if (message.key.fromMe) return;
    if (!isGroup) return;
    if (!settings.antibot && !settings.antilink && !settings.antispam && !settings.antisticker && !settings.antibadsticker && !settings.antibadvideo && !settings.antiinsult) return;
    const botIdentities = socket.user
      ? [socket.user.id, socket.user.lid, socket.user.phoneNumber]
      : [];
    const metadata = await socket.groupMetadata(jid);
    const botIsAdmin = botIdentities.some(Boolean) && await isAdminForSocket(socket, metadata, socket.user);
    if (!botIsAdmin) {
      console.warn('Group moderation skipped: bot admin identity did not match group participant metadata.');
      if (settings.antibot && (settings.antiBotUsers || []).map(normalizeJid).includes(normalizeJid(sender)) && !(await isAdminForSocket(socket, metadata, sender))) {
        const warning = '⚠️ هشدار ضدربات: این حساب توسط مدیر گروه برای بررسی مشخص شده است. ربات مدیر گروه نیست و فعلاً نمی‌تواند آن را حذف کند.\n⚠️ Anti-Bot warning: This account was flagged by a group admin. RAHMAN-XMD is not a group admin and cannot remove it yet.';
        await socket.sendMessage(jid, { text: warning + '\n\n@' + String(sender).split('@')[0].split(':')[0], mentions: [sender] });
      }
      return;
    }

    // Never moderate group admins: their links and messages are exempt.
    if (await isAdminForSocket(socket, metadata, sender)) return;

    const language = settings && ['fa', 'en', 'bilingual'].includes(settings.language) ? settings.language : 'bilingual';
    const localized = (fa, en) => language === 'fa' ? fa : language === 'en' ? en : fa + '\n' + en;
    const channelFooter = language === 'fa'
      ? '📢 کانال رسمی RAHMAN-XMD:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'
      : language === 'en'
        ? '📢 Official RAHMAN-XMD channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m'
        : '📢 کانال رسمی RAHMAN-XMD | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m';
    const antiBotUsers = new Set((settings.antiBotUsers || []).map(normalizeJid));
    if (settings.antibot && antiBotUsers.has(normalizeJid(sender))) {
      const timerKey = jid + ':' + normalizeJid(sender);
      if (!antiBotTimers.has(timerKey)) {
        await socket.sendMessage(jid, { text: '⚠️ هشدار ضدربات: این حساب برای بررسی توسط مدیر گروه مشخص شده است. اگر پس از ۳۰ ثانیه هنوز در گروه باشد، حذف می‌شود.\n⚠️ Anti-Bot warning: This account was flagged by a group admin. It will be removed in 30 seconds if it remains in the group.\n\n@' + String(sender).split('@')[0].split(':')[0], mentions: [sender] });
        const timer = setTimeout(async () => {
          antiBotTimers.delete(timerKey);
          try {
            const latestSettings = await store.getGroupSettings(ownerId, jid);
            if (!latestSettings.antibot || !(latestSettings.antiBotUsers || []).map(normalizeJid).includes(normalizeJid(sender))) return;
            const fresh = await socket.groupMetadata(jid);
            const botNowAdmin = await isAdminForSocket(socket, fresh, socket.user);
            const targetStillPresent = (fresh.participants || []).some(p => [...jidAliases(p)].some(alias => alias === normalizeJid(sender)));
            if (!targetStillPresent || !botNowAdmin || await isAdminForSocket(socket, fresh, sender)) return;
            await socket.groupParticipantsUpdate(jid, [sender], 'remove');
            await socket.sendMessage(jid, { text: '⛔ حساب مشخص‌شده توسط مدیر پس از هشدار از گروه حذف شد.\n⛔ The account flagged by the group admin was removed after the warning.' });
          } catch (error) {
            console.error('Anti-Bot removal failed:', error.message);
          }
        }, 30 * 1000);
        antiBotTimers.set(timerKey, timer);
      }
      return;
    }

    const body = getText(message);
    const sticker = getStickerMessage(message);
    const mediaBody = getUnwrappedMessageBody(message);
    const video = mediaBody && mediaBody.videoMessage;
    const warnAndDelete = async (fa, en) => {
      await socket.sendMessage(jid, { delete: message.key });
      await socket.sendMessage(jid, { text: localized(fa, en) + '\n\n' + channelFooter, mentions: [sender] });
    };
    const senderHasLinkPermission = isLinkAllowed(metadata, sender, settings.linkAllowedUsers);
    if (settings.antibadsticker && sticker && isMediaMetadataBroken(sticker, 'image/webp')) {
      await warnAndDelete('⚠️ هشدار ضد استیکر خراب: اطلاعات فایل استیکر ناقص یا نامعتبر بود؛ پیام حذف شد.', '⚠️ Broken-sticker warning: Sticker media metadata was incomplete or invalid; the message was deleted.');
      return;
    }
    if (settings.antibadvideo && video && isMediaMetadataBroken(video, 'video/')) {
      await warnAndDelete('⚠️ هشدار ضد ویدیوی خراب: اطلاعات فایل ویدیو ناقص یا نامعتبر بود؛ پیام حذف شد.', '⚠️ Broken-video warning: Video media metadata was incomplete or invalid; the message was deleted.');
      return;
    }
    if (settings.antibadsticker && sticker && process.env.OPENAI_API_KEY) {
      try {
        const review = await inspectStickerWithAI(socket, message);
        if (review.available && review.abusive) {
          await warnAndDelete('⚠️ هشدار استیکر نامناسب: محتوای توهین‌آمیز شناسایی شد؛ استیکر حذف شد.', '⚠️ Abusive-sticker warning: Targeted abusive content was detected; the sticker was deleted.');
          return;
        }
      } catch (reviewError) {
        console.warn('AI sticker review failed; sticker was not removed by AI:', reviewError.message);
      }
    }
    if (settings.antisticker && sticker) {
      await socket.sendMessage(jid, { delete: message.key });
      if ((settings.antiStickerMode || 'warn') === 'kick') {
        await socket.groupParticipantsUpdate(jid, [sender], 'remove');
        await socket.sendMessage(jid, { text: localized('⛔ ارسال استیکر در این گروه ممنوع است؛ استیکر حذف شد و شما از گروه اخراج شدید.', '⛔ Stickers are not allowed in this group. The sticker was deleted and you were removed.') + '\\n\\n' + channelFooter, mentions: [sender] });
      } else {
        await socket.sendMessage(jid, { text: localized('⚠️ هشدار ضد استیکر: ارسال استیکر در این گروه مجاز نیست؛ استیکر حذف شد. در حالت هشدار، اخراج انجام نمی‌شود.', '⚠️ Anti-sticker warning: Stickers are not allowed in this group. The sticker was deleted; warning mode does not remove you.') + '\\n\\n' + channelFooter, mentions: [sender] });
      }
      return;
    }
    const blockedWords = Array.isArray(settings.blockedWords) ? settings.blockedWords : [];
    if (settings.antiinsult && body && containsBlockedWord(body, blockedWords)) {
      await warnAndDelete('⚠️ هشدار ضد دشنام: لطفاً از واژه‌های توهین‌آمیز استفاده نکنید. پیام حذف شد.', '⚠️ Anti-insult warning: Please avoid abusive words. The message was deleted.');
      return;
    }
    if (settings.antilink && LINK_PATTERN.test(body) && !senderHasLinkPermission) {
      await socket.sendMessage(jid, { delete: message.key });
      const mode = settings.antiLinkMode || 'warn';
      if (mode === 'kick') {
        await socket.groupParticipantsUpdate(jid, [sender], 'remove');
        await socket.sendMessage(jid, { text: localized('⛔ ارسال لینک بدون اجازه مدیران ممنوع است؛ شما توسط RAHMAN-XMD از گروه حذف شدید.', '⛔ Posting links without admin permission is not allowed. You have been removed by RAHMAN-XMD.') + '\n\n' + channelFooter, mentions: [sender] });
      } else {
        await socket.sendMessage(jid, { text: localized('⚠️ هشدار @' + String(sender).split('@')[0].split(':')[0] + ': ارسال لینک بدون اجازه مدیران ممنوع است. پیام شما حذف شد؛ در حالت هشدار از گروه اخراج نمی‌شوید.', '⚠️ Warning @' + String(sender).split('@')[0].split(':')[0] + ': Posting links without admin permission is not allowed. Your message was deleted; warning mode does not remove you.') + '\n\n' + channelFooter, mentions: [sender] });
      }
      return;
    }
    if (settings.antispam && hasUserMessageContent(message) && sender) {
      const now = Date.now();
      // Count all messages from the same sender, not only identical text.
      const key = String(ownerId) + ':' + jid + ':' + normalizeJid(sender);
      const previous = recentMessages.get(key) || [];
      const recent = previous.filter(time => now - time < 8000);
      recent.push(now);
      recentMessages.set(key, recent);
      if (recent.length >= 6) {
        await warnAndDelete('⚠️ هشدار ضد اسپم: پیام‌های پی‌درپی شما حذف شد. کمی آهسته‌تر پیام بفرستید.', '⚠️ Anti-spam warning: Your rapid message was deleted. Please slow down.');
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

const AUTO_AD_INTERVAL_MS = 20 * 60 * 1000;
const AUTO_AD_TEXT = [
  '👑 『 RAHMAN-XMD 』',
  '🤖 دستیار هوشمند مدیریت و امنیت گروه‌های واتساپ | Smart WhatsApp Group Assistant',
  '',
  '🛡️ ضد لینک و ضد اسپم | Anti-Link & Anti-Spam',
  '🚫 ضد ربات و ضد دشنام | Anti-Bot & Anti-Insult',
  '👥 مدیریت اعضا و گروه | Member & Group Management',
  '🧠 ابزارهای هوشمند | Smart AI Tools',
  '',
  '📢 کانال رسمی | Official Channel:',
  'https://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m',
  '',
  '👑 سازنده | Creator: RAIS RAHMAN',
  '',
  '✨ POWERFUL • SMART • SECURE'
].join('\n');

async function sendScheduledAds(socket, store, ownerId) {
  try {
    if (!(await store.getAutoAdsEnabled())) return;
    const groups = await store.listAdEnabledGroups(ownerId);
    for (const groupJid of groups) {
      if (!String(groupJid).endsWith('@g.us')) continue;
      try { await socket.sendMessage(groupJid, { text: AUTO_AD_TEXT }); }
      catch (error) { console.warn('Scheduled RAHMAN-XMD ad failed for a group:', error.message); }
    }
  } catch (error) { console.error('Scheduled RAHMAN-XMD ads failed:', error.message); }
}

function attach(socket, store, ownerId) {
  let adsInFlight = false;
  const autoAdTimer = setInterval(async () => {
    if (adsInFlight) return;
    adsInFlight = true;
    try { await sendScheduledAds(socket, store, ownerId); }
    finally { adsInFlight = false; }
  }, AUTO_AD_INTERVAL_MS);
  if (typeof autoAdTimer.unref === 'function') autoAdTimer.unref();
  socket.ev.on('connection.update', update => {
    if (update && update.connection === 'close') clearInterval(autoAdTimer);
  });
  socket.ev.on('messages.upsert', async event => {
    for (const message of event.messages || []) {
      await handleMessage(socket, message, store, ownerId);
    }
  });
  socket.ev.on('group-participants.update', async event => {
    try {
      if (!event || !event.id || !String(event.id).endsWith('@g.us')) return;
      const settings = await store.getGroupSettings(ownerId, event.id);
      const action = event.action;
      if (action !== 'add' && action !== 'remove') return;
      const enabled = action === 'add' ? settings.welcome : settings.goodbye;
      if (!enabled) return;
      for (const participantValue of event.participants || []) {
        const participant = typeof participantValue === 'string'
          ? participantValue
          : participantValue && (participantValue.id || participantValue.jid || participantValue.phoneNumber);
        if (!participant) continue;
        const number = String(participant).split('@')[0].split(':')[0].replace(/\D/g, '');
        const mention = number ? '@' + number : 'عضو گروه | group member';
        const customText = action === 'add' ? settings.welcomeText : settings.goodbyeText;
        const language = ['fa', 'en', 'bilingual'].includes(settings.language) ? settings.language : 'bilingual';
        const fallback = action === 'add'
          ? language === 'fa' ? '🌟 خوش آمدی ' + mention + ' به گروه!' : language === 'en' ? '🌟 Welcome ' + mention + ' to the group!' : '🌟 خوش آمدی ' + mention + ' به گروه! | Welcome ' + mention + ' to the group!'
          : language === 'fa' ? '👋 خداحافظ ' + mention + '!' : language === 'en' ? '👋 Goodbye ' + mention + '!' : '👋 خداحافظ ' + mention + '! | Goodbye ' + mention + '!';
        const messageText = (customText || fallback)
          .replace(/\{user\}|\{name\}|\{mention\}/gi, mention);
        const footer = language === 'fa' ? '📢 کانال رسمی RAHMAN-XMD:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m' : language === 'en' ? '📢 Official RAHMAN-XMD channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m' : '📢 کانال رسمی RAHMAN-XMD | Official channel:\nhttps://whatsapp.com/channel/0029VbDJAKEA89MgRfGBVb3m';
        await socket.sendMessage(event.id, {
          text: messageText + '\n\n' + footer,
          mentions: number ? [participant] : []
        });
      }
    } catch (error) {
      console.error('Group participant event error:', error.message);
    }
  });
}
module.exports = { attach, getText, validCommandInvocation, searchCommonsMedia };