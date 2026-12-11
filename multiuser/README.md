# RAHMAN-XMD Multi-user connection service

This isolated service is a pairing and session foundation. It does not replace the existing bot entry point until reviewed and tested.

## Required environment variables

- DATABASE_URL: PostgreSQL connection string.
- SESSION_ENCRYPTION_KEY: base64-encoded 32-byte random key. Keep it private and never commit it.
- PORT: supplied by the hosting platform (defaults to 10000).
- COOKIE_SECURE: keep unset or set to true behind HTTPS. Use false only for local HTTP testing.

Generate an encryption key locally with:

    node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

## Start separately for testing

    npm run start:multiuser

The service creates PostgreSQL tables automatically. WhatsApp credentials and Signal keys are encrypted with AES-256-GCM before storage. Browser ownership uses a random HttpOnly, Secure, SameSite cookie; a phone number alone never grants access to a session.

## Important limitations

- Each browser profile owns one isolated WhatsApp connection.
- This is the pairing/session foundation. Existing obfuscated command plugins and owner dashboard are not yet ported.
- Use only an account you own and respect WhatsApp terms. Baileys is an unofficial WhatsApp Web library; account availability is not guaranteed.
- A public service needs operational limits, monitoring, backups, and abuse controls before public launch.
