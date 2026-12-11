// RAHMAN-XMD configuration
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const envFile = path.join(__dirname, 'config.env');
if (fs.existsSync(envFile)) {
  dotenv.config({ path: envFile });
}

// Keep the existing pairing service URL until its replacement is verified.
global.session = process.env.PAIRING_URL || "https://khanxmd-pair.onrender.com";

module.exports = {
  SESSION_ID: process.env.SESSION_ID || "",
  SUDO_NUMBERS: process.env.SUDO_NUMBERS || "",
  ANTI_DELETE: process.env.ANTI_DELETE || "true",
  AUTO_READ_STATUS: process.env.AUTO_READ_STATUS || "true",
  AUTO_LIKE_STATUS: process.env.AUTO_LIKE_STATUS || "true",
  AUTO_LIKE_EMOJIS: process.env.AUTO_LIKE_EMOJIS || "💛,❤️,💜,🤍,💙",
  AUTO_REPLY_STATUS: process.env.AUTO_REPLY_STATUS || "false",
  STATUS_REPLY_MSG: process.env.STATUS_REPLY_MSG || "✅️ Status Viewed By RAHMAN-XMD",
  MODE: process.env.MODE || "public",
  OWNER_NUMBER: process.env.OWNER_NUMBER || "",
  OWNER_NAME: process.env.OWNER_NAME || "RAHMAN",
  PACK_AUTHOR: process.env.PACK_AUTHOR || "RAHMAN",
  PACK_NAME: process.env.PACK_NAME || "RAHMAN-XMD",
  PREFIX: process.env.PREFIX || ".",
  VERSION: process.env.VERSION || "3.0.0",
  ANTILINK: process.env.ANTILINK || "true",
  ANTICALL: process.env.ANTICALL || "false",
  ANTIBAD: process.env.ANTIBAD || "false",
  BAD_WORDS: process.env.BAD_WORDS || "null, pm, dm, idiot",
  ANTICALL_MSG: process.env.ANTICALL_MSG || "*📞 Auto Call Reject Mode Active. No Calls Allowed!*",
  AUTO_REACT: process.env.AUTO_REACT || "false",
  BOT_NAME: process.env.BOT_NAME || "RAHMAN-XMD",
  BOT_PIC: process.env.BOT_PIC || "https://files.catbox.moe/pf270b.jpg",
  AUTO_AUDIO: process.env.AUTO_AUDIO || "false",
  AUTO_BIO: process.env.AUTO_BIO || "false",
  AUTO_BIO_QUOTE: process.env.AUTO_BIO_QUOTE || "I am RAHMAN-XMD",
  CHAT_BOT: process.env.CHAT_BOT || "false",
  WELCOME: process.env.WELCOME || "false",
  GOODBYE: process.env.GOODBYE || "false",
  AUTO_READ_MESSAGES: process.env.AUTO_READ_MESSAGES || "false",
  AUTO_BLOCK: process.env.AUTO_BLOCK || "333,799",
  PRESENCE: process.env.PRESENCE || "online",
  TIME_ZONE: process.env.TIME_ZONE || "Asia/Karachi"
};

const file = require.resolve(__filename);
fs.watchFile(file, () => {
  fs.unwatchFile(file);
  console.log(`Update '${__filename}'`);
  delete require.cache[file];
  require(file);
});
