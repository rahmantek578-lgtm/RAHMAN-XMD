# RAHMAN-XMD Multi-user connection service

This isolated service is a pairing and session foundation. It does not include the existing command plugins or the full owner dashboard yet.

## Required environment variables

- `DATABASE_URL`: the complete PostgreSQL connection string. On Render, use the Internal Database URL when the web service and database are in the same region.
- `SESSION_ENCRYPTION_KEY`: base64-encoded 32-byte random key. Keep it private and never commit it.
- `PORT`: supplied by the hosting platform (defaults to 10000).
- `COOKIE_SECURE`: keep unset or set to true behind HTTPS. Use false only for local HTTP testing.

## PostgreSQL connection security

- Render internal database URLs use the private network and do not require TLS. Leave `PGSSL` unset.
- If you intentionally use an external PostgreSQL URL, set `PGSSL=require` so the connection uses TLS.
- Do not paste database URLs, passwords, or encryption keys into GitHub or chat.

## Start separately for testing

    npm run start:multiuser

The service creates PostgreSQL tables automatically. WhatsApp credentials and Signal keys are encrypted with AES-256-GCM before storage. Browser ownership uses a random HttpOnly, Secure, SameSite cookie; a phone number alone never grants access to a session.

## Important limitations

- Each browser profile owns one isolated WhatsApp connection.
- This is only the pairing/session foundation. Existing obfuscated command plugins and the complete owner dashboard are not yet ported.
- The pairing flow and database integration still require a real deployment test before public use.
- Use only an account you own and respect WhatsApp terms. Baileys is an unofficial WhatsApp Web library; account availability is not guaranteed.
- A public service needs operational limits, monitoring, backups, and abuse controls before public launch.
