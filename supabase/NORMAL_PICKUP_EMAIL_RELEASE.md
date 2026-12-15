# Normal Pickup Ticket Email Release

This is a local deployment plan only. No Supabase migrations, secrets, function deployments, canteen settings, or Vercel deployments were changed while preparing it.

## Scope

Apply only these email migrations, in order:

1. `202612140001_pickup_ticket_email_normal_delivery.sql`
   - Adds private queue error codes and an owner/order-scoped claim function.
   - Records an email dispatch cutoff so pre-release queue rows cannot be batch-sent.
   - Preserves the existing verified-payment, confirmed-email, active-shop, active-QR, three-attempt, two-minute retry, and Resend idempotency controls.
2. `202612140002_pickup_ticket_email_dispatch.sql`
   - Schedules the email-only worker once per minute using the hosted `pg_cron`, `pg_net`, and Vault extensions.
   - Uses a dedicated dispatch secret; it does not use or store a service-role key.

The existing paid-order trigger queues only a transition to `PAID` after the server-side payment handler verifies it, when a shop has pickup email enabled. These migrations do not enqueue or backfill old orders. The cutoff prevents the worker from draining queue records that existed before migration 1.

The last confirmed remote test setup had `202612080009`, `202612120002`, and `202612130001` applied. I could not freshly read the remote ledger in this session, so confirm those versions and the extension preflight below before applying anything. No Cashfree function or payment recovery migration is part of this release.

Before applying migration 2, run a read-only preflight and stop if any required dependency is absent:

```sql
SELECT extname
FROM pg_extension
WHERE extname IN ('pg_cron', 'pg_net', 'supabase_vault')
ORDER BY extname;

SELECT to_regclass('vault.decrypted_secrets') AS vault_secrets_view;
```

## Authentication and sending safeguards

- `PICKUP_EMAIL_ENABLED` is the server-side master switch. Leave it `false` until the controlled test is ready.
- `PICKUP_EMAIL_TEST_MODE` defaults to `false`. Normal delivery uses the order owner's confirmed `auth.users.email` returned by the database claim. The request body cannot supply a recipient.
- Optional test mode requires the existing test recipient plus the exact test order/student pair. It is separate from normal delivery.
- The shop must also have `pickup_email_enabled = true`. Enable it only for the selected test canteen during the controlled test, then enable other canteens deliberately.
- Keep `PICKUP_EMAIL_RESEND_KEY`, `PICKUP_EMAIL_FROM`, `APP_PUBLIC_URL`, and `QR_SIGNING_SECRET` unchanged. Normal mode fails closed if `PICKUP_EMAIL_FROM` is missing; it will not silently use the Resend testing sender. The existing verified sender is preserved.
- Store a random dispatch secret of at least 32 characters as the Edge Function secret `PICKUP_EMAIL_DISPATCH_SECRET` and store the same value in Supabase Vault as `smriti_pickup_ticket_email_dispatch_secret`. Store the project URL and the project's public anon key in Vault as `smriti_pickup_ticket_email_url` and `smriti_pickup_ticket_email_api_key`; the cron request uses that public key for routing and the separate high-entropy dispatch secret for authorization. No service-role key is stored or sent. Do not put secret values in source control or migration SQL. Email delivery fails closed unless this dispatcher secret is present.
- Only `pickup-ticket-email` is deployed. Its gateway JWT check is disabled for the scheduled route, but browser requests still validate the user's bearer token in the handler; the scheduled route requires the independent high-entropy dispatch secret.

## Isolated deployment sequence after approval

1. Confirm the migration ledger and the preflight above. Do not use `db push`: unrelated payment recovery and student migrations are pending in this workspace.
2. Create the three Vault entries and set Edge Function secrets, keeping `PICKUP_EMAIL_ENABLED=false` and `PICKUP_EMAIL_TEST_MODE=false`.
   - Edge Function secrets: `PICKUP_EMAIL_ENABLED=false`, `PICKUP_EMAIL_TEST_MODE=false`, and a fresh random `PICKUP_EMAIL_DISPATCH_SECRET` (at least 32 characters).
   - Supabase Vault names: `smriti_pickup_ticket_email_url` (project URL), `smriti_pickup_ticket_email_api_key` (public anon/publishable key used only for gateway routing), and `smriti_pickup_ticket_email_dispatch_secret` (the same random dispatch secret). Do not store a service-role key. Use the Dashboard Vault UI so secret values do not enter this repository or shell history.
   - To apply only those three Edge secrets after approval, put their values in a temporary file outside the repository, then run:

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
$EmailSecretFile = Join-Path $env:TEMP 'smriti-email-edge-secrets.env'
npx --yes supabase@latest secrets set --project-ref $ProjectRef --env-file $EmailSecretFile
Remove-Item -LiteralPath $EmailSecretFile
```

   The temporary file must contain only those three keys; do not include or replace the existing Resend key, sender, QR signing secret, or app URL. Save and remove it only after the Vault entry has received the matching dispatch secret.
3. Apply only the two reviewed SQL files with PostgreSQL's single-transaction option:

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
$DbHost = "db.$ProjectRef.supabase.co"
$env:PGSSLMODE = 'require'
psql -h $DbHost -p 5432 -U postgres -d postgres -W -X -v ON_ERROR_STOP=1 --single-transaction `
  -f 'supabase/migrations/202612140001_pickup_ticket_email_normal_delivery.sql' `
  -f 'supabase/migrations/202612140002_pickup_ticket_email_dispatch.sql'
Remove-Item Env:PGSSLMODE
```

4. After the SQL succeeds, record only those two already-applied migration versions in Supabase's migration history:

```powershell
npx --yes supabase@latest migration repair 202612140001 202612140002 `
  --status applied --remote=$ProjectRef --yes
```

5. Deploy only the email function through the Supabase API (no Docker and no Cashfree function deployment):

```powershell
npx --yes supabase@latest functions deploy pickup-ticket-email `
  --project-ref $ProjectRef --use-api
```

6. Verify unauthenticated browser requests receive `401`, non-student roles receive `403`, and a student cannot enqueue another student's order. Confirm the cron job is running while the master switch is still off.
7. For the controlled sandbox test, use a newly created order from a student account with a confirmed inbox, verify Cashfree is in sandbox, enable the master switch and only that canteen's email flag, then complete one verified sandbox payment. Confirm one queue row becomes `SENT`, one Resend message is delivered, the inline image and PNG attachment render, and the QR scans against the existing one-time pickup flow.
8. Leave test mode off. Turn the master switch back off after verification unless you separately authorize normal production activation. No old queue rows are automatically sent because of the cutoff.

The small `PickupTicketEmail` UI change sends an explicit `resend: true` only when a student presses Resend. If that UI change is wanted immediately, include it in the next reviewed Vercel frontend release; scheduled and automatic email delivery do not depend on that release.

## Queue processing

The database trigger queues the ticket after verified payment. The student page also makes an immediate owner-scoped request after the server verifier reports `PAID`; the scheduled email worker is the durable path for webhook-only payments and retries. It claims up to five rows per run with `FOR UPDATE SKIP LOCKED`; transient Resend failures keep the row retryable after two minutes, permanent provider errors fail the row, and the same queue-row idempotency key is reused for retries.

The local Cashfree function files in this workspace contain queue-drain calls, but they have not been deployed as part of this plan. The schedule avoids deploying them. The current remote Cashfree worker versions were not re-fetched in this session: npm registry DNS failed (`ENOTFOUND`) and the standalone Supabase CLI is unavailable. Their behavior is therefore not claimed as freshly verified.

## Rollback boundary

- Keep the master switch off until the controlled test is authorized. If a verification fails, leave the canteen flag off as well.
- If the worker must be stopped after setup, disable the master switch first, then unschedule only `smriti-pickup-ticket-email-dispatch-v1`. Keep the additive schema and queue rows for diagnosis.
- Do not roll back by deleting queue records or changing the migration ledger. These additive migrations do not alter payments, inventory, pickup QR validation, or order state.

Migration history note (14 Dec 2026): the hosted project was previously reported to have recorded the email column grant as version `202612130001`. The current GitHub history also contains `202612130001_manual_order_readiness.sql`. To avoid duplicate source migration versions, the unchanged, idempotent grant is stored as `202612130004_pickup_email_order_items_read.sql`. This rename does not change the remote ledger. Do not run `db push` until the remote ledger and deployed definitions are reconciled.
