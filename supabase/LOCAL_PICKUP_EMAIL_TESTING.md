# Controlled pickup-email deployment

This plan uses the existing shared Supabase project `mhschrwrpeoagvllmkot`. It leaves the deployed Cashfree payment functions, inventory logic, automatic preparation, and QR redemption untouched. Do not run `db push` for this isolated release.

## Deployment status (13 December 2026)

The two email migrations have been applied remotely, and `pickup-ticket-email` version 1 is active with JWT verification enabled. Remote `202612120001 automated_order_preparation` remains applied. One authorized test request was made for order `f1945aa3-e2c1-41f5-a876-fcb694fa85e6`; its queue row `bc2d1184-4219-43c7-8bb2-f4de9e43cccd` remains `SENDING` after one attempt. The email worker never reached Resend: Supabase function logs show `Pickup ticket QR preparation failed`, and the matching Postgres log shows SQLSTATE `42501`, `permission denied for table order_items`, during the worker's order-details query. A read-only privilege check confirms `service_role` has SELECT on `orders` and `shops` but not on `order_items`. The worker's catch leaves the row `SENDING` for a later retry. No retry has been triggered. `PICKUP_EMAIL_TEST_ENABLED=false` and the test shop's `pickup_email_enabled=false` were verified again after the failed attempt.

The owner approved the narrowly scoped SELECT grant, recorded and applied as `202612130001_pickup_email_order_items_read.sql`. The exact order-details API projection now succeeds with the service-role key. A single authorized retry reclaimed the same queue row, retaining its Resend idempotency key, and advanced it to `SENT` with `attempts=2`; the function returned HTTP 200. There is still exactly one email queue row for the order. The order remains `NEW`, paid and uncollected with an active, unexpired QR. Both `PICKUP_EMAIL_TEST_ENABLED` and the test shop's `pickup_email_enabled` are again `false`. Resend API acceptance is confirmed by the worker's `SENT` transition; actual inbox rendering and decoded QR comparison with the website remain to be checked.

## Local changes prepared

- The test-only claim migration is now `202612120002_pickup_ticket_email_test_allowlist.sql`. Remote `202612120001 automated_order_preparation` is preserved.
- The only database prerequisites are `202612080009_pickup_ticket_email.sql` and `202612120002_pickup_ticket_email_test_allowlist.sql`, in that order. The base email migration depends on tables and QR functions already in the remote schema through `202612080007`. `202612080008` (QR inspection details), `202612080010` (menu stock labels), `202612110001` (workload/demo prep), and `202612110002` (payment recovery) are not dependencies of these email migrations.
- `pickup-ticket-email` now checks the exact configured order/student pair before writing to the queue, then processes only that pair through the scoped claim RPC. Its Resend recipient remains the fixed test recipient.
- The existing student payment-return code invokes `pickup-ticket-email` only after `cashfree-verify` returns `payment_status: PAID`. An email failure is ignored by the payment return path. Existing manual ticket resend uses the same function.
- No changes are required to `cashfree-verify`, `cashfree-webhook`, or `reconcile-payments`; do not deploy the local recovery versions of those functions for this email test.

The sender uses the existing QR signing helper, the same active `qr_tokens` row and expiry used by the website, and a locally generated PNG. It attaches the PNG inline with a matching `cid:` and `content_id`; the signed credential is not in visible email text. The queue and worker both require a paid, server-verified, uncollected order and an active, unexpired QR. The test claim function is service-role-only and can claim only one configured order/student pair.

## Remote settings already confirmed

- `PICKUP_EMAIL_TEST_ENABLED` is currently `false`.
- The fixed recipient, Resend key and sender secret names exist, but the Dashboard masks their values. Their values and the API key's validity still need an owner-side check; do not create a new key.
- `PICKUP_EMAIL_TEST_ORDER_ID` and `PICKUP_EMAIL_TEST_STUDENT_ID` are set to the authorized order/account pair for the attempted test. Do not change them without confirming a new pair.
- `QR_SIGNING_SECRET`, Cashfree secrets and `APP_PUBLIC_URL` are present. Preserve them. `APP_PUBLIC_URL` is also used to build Cashfree return URLs.
- The remote email queue table and shop email column are present. The selected shop flag is currently `false`.
- The one attempted test stopped before the Resend call; no ticket email was sent by this attempt.

## Isolated database deployment

Do not run root-workspace `db push`: it sees unrelated pending migrations. Instead, use a temporary CLI workdir containing the already-applied remote migration history plus only the two reviewed, pending email migrations. Supabase CLI 3.6.0 rejects a workdir containing only the pending files with `MigrationMissingLocalError`. `migration fetch` copies the applied history into the temporary workdir without changing the remote ledger. `migration up --include-all` then applies only the two missing email versions and records them normally; it does not need a manual migration-history repair and cannot include the other repository's pending migrations.

Run this only after approving the reviewed SQL. The `migration list` output should show only `202612080009` and `202612120002` as local email migrations in this temporary workdir. The remote `202612120001 automated_order_preparation` entry remains untouched.

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
$DeployRoot = Join-Path $env:TEMP ("smriti-pickup-email-migrations-" + [guid]::NewGuid().ToString('N'))
$MigrationsDir = Join-Path $DeployRoot 'supabase\migrations'
New-Item -ItemType Directory -Force -Path $MigrationsDir | Out-Null
@"
project_id = "smriti-pickup-email-release"
"@ | Set-Content -LiteralPath (Join-Path $DeployRoot 'supabase\config.toml')

npx --yes supabase@latest migration fetch --remote=$ProjectRef --workdir $DeployRoot --yes
Copy-Item 'supabase\migrations\202612080009_pickup_ticket_email.sql' $MigrationsDir
Copy-Item 'supabase\migrations\202612120002_pickup_ticket_email_test_allowlist.sql' $MigrationsDir
npx --yes supabase@latest migration list --remote=$ProjectRef --workdir $DeployRoot
# Review that only 202612080009 and 202612120002 are pending.
npx --yes supabase@latest migration up --include-all --remote=$ProjectRef --workdir $DeployRoot --yes
npx --yes supabase@latest migration list --remote=$ProjectRef --workdir $DeployRoot
```

Do not add other migration files to this temporary workdir. Do not use root-workspace `db push`, `migration repair`, or change the existing `202612120001` history row.

## Isolated function deployment

After both SQL migrations are confirmed and reviewed, deploy only the email endpoint from the repository root. `--use-api` avoids Docker:

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
npx --yes supabase@latest functions deploy pickup-ticket-email --remote=$ProjectRef --use-api --yes
```

Do not deploy `cashfree-verify`, `cashfree-webhook`, `reconcile-payments`, or the payment-recovery migration for this test. The local browser invokes the new email endpoint only after the current deployed verifier reports PAID; the server independently validates the account, order, payment and QR before it sends.

## Prepare and run one controlled test

Use an existing order belonging to the authorized test student that is `PAID`, has a verified payment, remains uncollected (`NEW`, `ACCEPTED`, `PREPARING`, or `READY_FOR_PICKUP`), and has an active, unexpired QR. Do not use the earlier `COMPLETED` order. Do not create another purchase if no such order exists.

Verify an order before using it in the test (replace both UUID placeholders with the authorized values):

```sql
select o.id, o.status, o.payment_status,
  exists (
    select 1 from public.payments p
    where p.order_id = o.id and p.status = 'PAID' and p.verified_at is not null
  ) as payment_verified,
  exists (
    select 1 from public.qr_tokens q
    where q.order_id = o.id and q.status = 'ACTIVE' and q.expires_at > now()
  ) as qr_active
from public.orders o
where o.id = '<TEST_ORDER_UUID>'::uuid
  and o.student_id = '<TEST_STUDENT_UUID>'::uuid
  and o.status in ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP')
  and o.payment_status = 'PAID';
```

Before the test, confirm the masked `PICKUP_EMAIL_RESEND_KEY`, `PICKUP_EMAIL_TEST_RECIPIENT`, and `PICKUP_EMAIL_FROM` values in the Dashboard. The recipient must be an inbox controlled by the test owner and permitted by Resend's `onboarding@resend.dev` testing rules. A verified CampusPrint sender is optional. Keep the recipient fixed; delivery does not use the order owner's email. Keep the existing QR signing secret unchanged and confirm Cashfree remains configured for sandbox.

Set the two currently missing allowlist secrets while keeping the switch off. Use an env file outside the repository containing only these values and the disabled switch; never put the Resend key or QR secret in it:

```dotenv
PICKUP_EMAIL_TEST_ENABLED=false
PICKUP_EMAIL_TEST_ORDER_ID=<TEST_ORDER_UUID>
PICKUP_EMAIL_TEST_STUDENT_ID=<TEST_STUDENT_UUID>
```

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
$SecretFile = Read-Host 'Enter the full path to the temporary pickup-email allowlist env file'
npx --yes supabase@latest secrets set --env-file $SecretFile --remote=$ProjectRef --yes
```

Enable `pickup_email_enabled` only for the verified test canteen, after confirming the intended shop UUID:

```sql
update public.shops
set pickup_email_enabled = true
where id = '<TEST_SHOP_UUID>'::uuid and is_active = true;
```

At test time only, enable the server-side switch:

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
npx --yes supabase@latest secrets set PICKUP_EMAIL_TEST_ENABLED=true --remote=$ProjectRef --yes
```

From localhost, open that order in My Orders and use **Resend ticket email**. For a new sandbox checkout, the same sender is called automatically after the existing verifier returns PAID. Check that only the configured test inbox receives the message; inspect the PNG inline in the email; scan/decode it without confirming pickup; and compare the decoded payload with the website QR for the same order. Both use the same active one-time token and expiry. Do not press pickup confirmation during the test.

Immediately turn email sending off after confirming the message:

```powershell
$ProjectRef = 'mhschrwrpeoagvllmkot'
npx --yes supabase@latest secrets set PICKUP_EMAIL_TEST_ENABLED=false --remote=$ProjectRef --yes
```

Then turn the test shop's `pickup_email_enabled` flag off and remove only the temporary order/student allowlist secrets after the test:

```powershell
npx --yes supabase@latest secrets unset PICKUP_EMAIL_TEST_ORDER_ID PICKUP_EMAIL_TEST_STUDENT_ID --remote=$ProjectRef --yes
```

Keep the prior test recipient, Resend key, sender, QR signing secret, `APP_PUBLIC_URL`, and Cashfree settings unchanged.

## Local verification

```powershell
node --test supabase/functions/_shared/ticketEmailConfig.test.mjs
deno test --node-modules-dir=auto supabase/functions/_shared/ticketEmailQr.test.ts
deno check --node-modules-dir=auto supabase/functions/pickup-ticket-email/index.ts
```

These checks validate local source and QR generation only; they do not send an email or confirm Resend delivery. Remote delivery and actual inbox rendering remain pending the approved deployment and controlled test.

Migration history note (14 Dec 2026): the hosted project was previously reported to have recorded the email column grant as version `202612130001`. The current GitHub history also contains `202612130001_manual_order_readiness.sql`. To avoid duplicate source migration versions, the unchanged, idempotent grant is stored as `202612130004_pickup_email_order_items_read.sql`. This rename does not change the remote ledger. Do not run `db push` until the remote ledger and deployed definitions are reconciled.
