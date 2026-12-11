# RAHMAN-XMD — Multi-user WhatsApp Core

Bilingual Persian | English connection panel and isolated WhatsApp sessions.

## Runtime requirements

- Node.js 22
- PostgreSQL
- `DATABASE_URL`: PostgreSQL connection string
- `SESSION_ENCRYPTION_KEY`: base64-encoded 32-byte key
- Optional: `PORT` (defaults to 10000), `MAX_ACTIVE_SESSIONS` (defaults to 5), `COOKIE_SECURE` (defaults to true)
- For an external PostgreSQL connection only, set `PGSSL=require`. Render internal database connections do not need this option.

Never commit environment files, database credentials, pairing codes, or WhatsApp session data.

## Start

```sh
npm install
npm run check:multiuser
npm test
npm start
```

The service serves the bilingual pairing panel at `/`, the owner-only dashboard at `/admin`, a health endpoint at `/health`, and the session API under `/api`. The owner dashboard is available only when the browser has a connected WhatsApp session whose verified account number matches `OWNER_NUMBER`. It shows aggregate account/session counts and controls public/private command mode. In private mode, group commands are restricted to the configured owner number while group moderation remains active. PostgreSQL tables are created during startup. Group settings are isolated per connected account, so one account cannot overwrite another account's moderation configuration. WhatsApp credentials and Signal keys are encrypted with AES-256-GCM before being stored. A random HttpOnly, Secure, SameSite cookie isolates each browser's session.

## Group commands

Commands use the dot prefix and can be sent in groups:

- `.menu` or `.help`
- `.ping`
- `.groupinfo`
- `.settings`
- `.antilink on/off`
- `.antispam on/off`
- `.antisticker on/off` (deletes all stickers while enabled)
- `.antiinsult on/off` and `.badword add/remove <word>` (admin-managed exact substring list)
- `.lang fa/en`
- `.welcome on/off`
- `.goodbye on/off`

Only group admins can change group protection settings. Link and repeated-message removal only run when the bot account is a group admin. Anti-spam is a basic repeated-message filter, not a complete moderation classifier. Anti-sticker removes every sticker while enabled. Anti-insult only checks the exact custom words entered by group admins; it does not detect spelling variants or context.

## Not yet included

The previous obfuscated legacy command bundle has not been copied into this clean core. AI integrations, media downloaders, advanced command plugins, and intelligent insult/sticker classifiers are not implemented. Anti-insult currently uses only the exact custom blocked-word list, and anti-sticker removes all stickers when enabled. The owner dashboard and public/private command mode are implemented, but still require a real connected-owner test before public launch.

## Verification status

GitHub Actions checks syntax and runs the unit tests. A successful CI run does not prove that WhatsApp pairing or a real PostgreSQL connection works. The pairing lifecycle still needs a controlled runtime test before public launch.

Baileys is an unofficial WhatsApp Web library and is not an official WhatsApp API. Use only an account you own, and review WhatsApp's terms before connecting it.
