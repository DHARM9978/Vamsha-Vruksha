
# Vamsha Vruksha Backend

Node.js and Express REST API for the Vamsha Vruksha family-tree management application. The backend uses MySQL 8, cookie-based JWT authentication (with Bearer-token compatibility for non-browser clients), role authorization, family-level access checks, audit logging and SQL migrations.

## Requirements

- Node.js and npm
- MySQL 8
- SMTP credentials for account verification and OTP email delivery

## Project layout

- `src/server.js` — validates runtime configuration, checks database connectivity and starts the API.
- `src/app.js` — Express middleware, security configuration, health endpoint and route mounts.
- `src/routes/`, `src/controllers/`, `src/services/` — HTTP routes, request handling and application logic.
- `src/middleware/` — authentication, role, family-access, validation and error middleware.
- `src/config/db.js` — MySQL connection pool.
- `sql/migrations/` — ordered, checksum-verified SQL migrations.
- `scripts/dbMigrate.js` — migration status, baseline, adoption and apply operations.
- `test/` — Node.js built-in test-runner tests. Tests that use database fixtures use mocked connections unless a test explicitly says otherwise.

## Local setup

Run commands from the `Backend` directory.

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Copy `.env.example` to `.env` and set the local MySQL, authentication-secret, SMTP and frontend-origin values. Keep `.env` private and out of source-control exports.

3. Generate two different random secrets of at least 32 bytes. For example, run this command twice and use each output for a different secret:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Confirm that MySQL is running and that `DB_NAME` identifies the intended local database. Check migration status:

   ```powershell
   npm run db:migrate:status
   ```

5. Apply already-reviewed pending migrations only after confirming the target database name:

   ```powershell
   npm run db:migrate:up -- --confirm-database YOUR_DATABASE_NAME
   ```

6. Start the API:

   ```powershell
   npm run dev
   ```

The default backend port is `5000`. The API health endpoint is `/api/health`.

## Environment variables

Copy `.env.example` to `.env`. The server requires `JWT_SECRET`, `OTP_SECRET`, `DB_HOST`, `DB_USER`, `DB_NAME`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASS`. Both authentication secrets must be at least 32 UTF-8 bytes. `DB_PASSWORD` is used by the MySQL connection pool.

Other settings include:

- `PORT` — HTTP port; defaults to `5000`.
- `DB_PORT` — MySQL port; defaults to `3306`.
- `CLIENT_URL` — canonical allowed frontend origin (or comma-separated origins) for credentialed CORS. Set it to the exact origin used by the frontend, including its port. `FRONTEND_URL` is retained as a deprecated fallback.
- `JWT_EXPIRES_IN` — JWT expiry; defaults to `1d`.
- `OTP_EXPIRY_MINUTES` — OTP expiry; defaults to `5`.
- `SMTP_SECURE` — `true` or `false`, according to the SMTP provider configuration.
- `SMTP_FROM` — optional sender address; defaults to `SMTP_USER`.
- `LOG_LEVEL` — logging level; defaults to `debug` outside production and `info` in production.
- `TRUST_PROXY_HOPS` — production reverse-proxy hop count; defaults to `1` and must be between `1` and `10`.
- `NODE_ENV` — use `development` locally and `production` in the production environment.

Never put backend credentials or secrets in frontend environment variables.

## Database migrations

Migration files are read from `sql/migrations/` and are verified against the `schema_migrations` ledger and file checksums. The server does not silently apply migrations at startup.

- `npm run db:migrate:status` — inspect migration state.
- `npm run db:migrate:up -- --confirm-database YOUR_DATABASE_NAME` — apply pending migrations after explicit database confirmation.
- `npm run db:migrate:baseline -- --confirm-database YOUR_DATABASE_NAME` — baseline the specifically supported, already-existing Phase 3E audit tables. This is not a general initialization shortcut.
- `npm run db:migrate:adopt -- --migration-id MIGRATION_ID --confirm-database YOUR_DATABASE_NAME` — record an explicitly reviewed existing schema for one supported migration after its schema verifier accepts it.

Baseline, adoption and apply commands can write to the database. Verify the exact database name and have a restorable backup before running them. Do not manually execute migration SQL or use these commands against production without a separately approved deployment procedure.

## Tests and checks

Run these commands from `Backend`:

```powershell
npm run test:all
npm run test:auth-lifecycle
npm run test:db-migrations
npm run test:password-change
```

`npm run test:all` is the complete registered backend regression suite. The password-change tests use mocked database connections and do not change live account passwords or connect to MySQL.

## Operational notes

- Browser authentication uses an HttpOnly cookie. Do not expose JWTs to browser JavaScript or store them in localStorage.
- Backend authentication and authorization are the security boundary; frontend route guards are only a user-interface aid.
- Keep request logs free of passwords, OTP values, tokens and other secrets.
- Backups, restore operations and production deployment are separate operational procedures; they are not performed by the test commands above.
