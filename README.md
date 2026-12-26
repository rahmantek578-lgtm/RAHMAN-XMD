# RAHMAN-XMD

**Bilingual WhatsApp multi-user bot and group-management service**  
**ربات چندکاربره واتساپ و ابزار مدیریت گروه**

Created by **RAIS RAHMAN**.

## What is included | امکانات موجود

- Independent browser identity and isolated WhatsApp session per user.
- Encrypted session records stored in PostgreSQL using AES-256-GCM.
- Pairing-code request through the live WhatsApp connection service.
- Persian and English bot replies.
- Public/private command mode.
- Group commands: `.menu`, `.ping`, `.groupinfo`, `.settings`, `.lang fa|en`.
- Group protections: anti-link, anti-spam, anti-sticker, and custom blocked words.
- Welcome and goodbye messages.
- Owner panel for public/private mode and service/session statistics.

## Current limits | محدودیت‌های فعلی

- The configured deployment currently exposes one server, not a fabricated list of servers.
- The free Render service may sleep when idle; continuous 24/7 availability is not guaranteed.
- Pairing, moderation actions, and media delivery still require real WhatsApp testing.
- `.antiinsult` checks only words added by group admins with `.badword add`; use `.badword list` to review and `.badword clear` to clear them.
- `.antibadsticker` checks broken sticker metadata without an API key; AI review of sticker content requires `OPENAI_API_KEY`. `.antibadvideo` currently checks media metadata, not video meaning/content.
- `.ai` and `.gpt` require `OPENAI_API_KEY`; `.gemini` requires `GEMINI_API_KEY`; `.removebg` requires `REMOVE_BG_API_KEY` from remove.bg. These keys are not included in the repository.
- Media downloading supports public YouTube, TikTok, and Instagram links through `.video`, `.download`, `.yt`, `.tiktok`, and `.instagram`. `.play <song name>` searches YouTube for one audio result; `.play <public URL>` accepts a supported public media link. Use only content you own or have permission to save. Files are limited to 45 MB; availability depends on the source platform and server runtime.

## Deployment | راه‌اندازی

The production start command is:

```bash
npm start
```

The service listens on `0.0.0.0` and uses Render's `PORT` environment variable (default 10000).

### Required environment variables | متغیرهای ضروری

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_ENCRYPTION_KEY` | Secret used to encrypt WhatsApp session records |
| `OWNER_NUMBER` | Owner's WhatsApp number, digits only |
| `MAX_ACTIVE_SESSIONS` | Optional concurrent session limit (default 5) |
| `OPENAI_API_KEY` | Optional: powers `.ai`, `.gpt`, and AI sticker-content review |
| `GEMINI_API_KEY` | Optional: powers `.gemini` |
| `REMOVE_BG_API_KEY` | Optional: powers `.removebg` image background removal |

Never publish database URLs, encryption keys, or pairing codes.

## Pairing API

- `GET /health` — service health and active session capacity.
- `GET /api/session` — current browser session status.
- `POST /api/pair` — request a pairing code using JSON `{"phone":"countrycode+number"}`.
- `POST /api/disconnect` — disconnect the current browser's WhatsApp session.
- `GET /admin` — owner panel; requires the owner's WhatsApp account to be connected in that browser.

## Group commands | فرمان‌های گروه

```text
.menu
.ping
.groupinfo
.ginfo
.link
.settings
.lang fa
.lang en
.antilink on|off
.antispam on|off
.antisticker on|off
.antiinsult on|off
.welcome on|off
.goodbye on|off
.badword add <word>
.badword remove <word>
.badword list
.badword clear
`.play <song name or public URL> (audio search/download)`
`.ai <question> | .gpt <question> | .gemini <question>`
`.font <text> | .sticker (reply to image) | .removebg (reply to image) | .fullpp`
`.kick (reply/@mention) | .promote @member | .demote @member`
`.mute | .unmute (group-wide admin-only mute/unmute)`
`.tagall [text] | .link | .ginfo | .delete (reply) | .del (reply)`
.video <public URL>
.yt <YouTube URL>
.tiktok <TikTok URL>
.instagram <Instagram URL>
```

The bot must have the required group-admin permissions to remove messages. Group administrators can change group settings. `.mute` and `.unmute` change the whole group's announcement setting; WhatsApp does not provide this bot with a per-member mute operation. A `.vv` command that bypasses WhatsApp view-once privacy is intentionally not provided.

## Security notes

- Each browser receives a random, HTTP-only session cookie.
- WhatsApp authentication records are encrypted before database storage.
- Pairing codes are temporary credentials. Enter them only in the official WhatsApp application and never share them.
- Use the bot only with accounts and groups you are authorized to manage.

---

**RAHMAN-XMD | Powerful, Smart & Secure Bilingual WhatsApp Bot (Persian | English)**  
**Created by RAIS RAHMAN**
