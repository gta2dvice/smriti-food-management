# Smriti Controlled Release Checklist

Do not run this against production until the new migration has passed an isolated PostgreSQL rehearsal and the staged payment/reconciliation tests below pass. This workspace has not deployed, changed production data, created a Cashfree payment/refund, or sent an email.

## 1. Review the local change set

From the repository root in PowerShell:

```powershell
git status --short
git diff --check
git diff --stat
git diff -- SECURITY_AUDIT.md PERFORMANCE_AUDIT.md DEPLOYMENT_CHECKLIST.md
git diff -- supabase/functions tests/module5-orders-cashfree-unit.test.mjs
```

Review staged and unstaged work separately. Do not use `git add -A`: this workspace contains pre-existing uncommitted canteen, menu, poll, demo-prep and recommendation changes. Stage only the work that the release owner has approved.

## 2. Confirm the target and migration history

Use the Supabase CLI version pinned/approved for the project. Authenticate interactively if needed, then:

```powershell
$ProjectRef = "<approved-supabase-project-ref>"
npx supabase link --project-ref $ProjectRef
npx supabase migration list --linked
npx supabase db push --dry-run --include-all --linked
```

Compare the remote ledger against every local file in `supabase/migrations`. The expected history includes `202612080007` as already applied; verify this on the actual target. Stop if the CLI proposes an unexpected, missing-predecessor, or remote-only migration. `--include-all` can apply migrations that normal version ordering would omit; inspect the full dry-run output before approval.

## 3. Run the read-only production preflight

The SQL in [payment_release_readiness.sql](supabase/preflight/payment_release_readiness.sql) starts a `READ ONLY` transaction and checks the migration ledger, duplicate checkout slots, stale/missing holds, provider ledger consistency, the unique index, regular and SaveFood reservation totals, refund attempts, execute grants, triggers, RLS and the public SaveFood definition. It can run both before and after the recovery migration; the new refund-attempt query is conditionally skipped before that table exists.

Run it using a restricted read-only database user. `-W` prompts for a password without putting it in the command or shell history:

```powershell
$DbHost = "<approved-db-host>"
$ReadOnlyDbUser = "<read-only-db-user>"
psql -h $DbHost -p 5432 -U $ReadOnlyDbUser -d postgres -W -v ON_ERROR_STOP=1 -f .\supabase\preflight\payment_release_readiness.sql
```

Do not make production edits based on a query result alone. Review each candidate against trusted Cashfree order state and all payment attempts. Do not cancel, delete, release, refund or rewrite production records during preflight. A non-zero duplicate result, missing provider mapping, payment/amount mismatch, missing allocation, SaveFood delta, invalid index, unexpected grant, trigger difference, or RLS difference is a stop condition.

## 4. Rehearse and verify in an isolated database

Use a disposable local PostgreSQL/Supabase stack (`npx supabase start`) or a dedicated staging project with no production data and Cashfree sandbox credentials. Compare against the confirmed target ledger; do not assume any migration version is applied. Rehearse the complete currently pending sequence, including `202612110002_checkout_payment_fulfillment_recovery.sql`, from the correct baseline.

> **Current host verification status (2026-12-11):**
> - **Passed locally:** `deno check` (`2.9.9` / TS `6.0.3`) on all 10 `supabase/functions/*/index.ts` functions (**10 passed, 0 failed**), `npm test` (**91 passed**), `npm run test:frontend` (**78 passed**), `npm run lint` (passed), `npm run build` (passed, 213 modules), `npm audit` and `npm --prefix frontend audit` (**0 vulnerabilities**), `git diff --check` (passed).
> - **Blocked / Untested locally:** `npx supabase start` failed because Docker Desktop (`29.10.1`) / WSL2 cannot start on this machine with firmware hardware virtualization disabled (`VirtualizationFirmwareEnabled: False`) and `com.docker.service` stopped; no local PostgreSQL exists. Therefore `npm run test:rls` (**4 skipped**), full migration rehearsal (including `202612110002_checkout_payment_fulfillment_recovery.sql`), and live DB verification of expired checkout recovery, late payments, SaveFood/inventory allocation, refund idempotency, and concurrent QR redemption remain **required before release approval**.

Required checks before production approval:

- Apply the complete migration sequence, including `202612110002_checkout_payment_fulfillment_recovery.sql`, without migration repair or manual version stamping.
- Verify function signatures, replacement bodies, grants, RLS, triggers, PostgREST schema reload, and the unique partial checkout index.
- Exercise checkout expiry with zero reservations, released reservations, mixed tracked/untracked items, pending/unknown attempts, multiple failed attempts, and an expired or terminating Cashfree order.
- Exercise success with complete holds, successful stock reacquisition, insufficient regular stock, partial allocations, unavailable/expired SaveFood allocation and mixed baskets.
- Race webhook, verification, checkout, retry, finalization, refund claim and QR confirmation transactions. Verify exactly-once state changes and preserved inventory totals.
- Exercise refund POST timeout, provider GET recovery, confirmed failure and retry generation using only sandbox/mocked provider responses.
- Verify QR wrong-shop, refunded/cancelled, concurrent redemption, pickup-email deduplication, and staff scope.
- Run all automated tests, lint, build, Edge Function checks and `npm run test:rls` against the isolated target.

Do not use production credentials, real money, customer email addresses or production order rows in this rehearsal.

## 5. Check backend secret names and provider settings

The affected functions use these server-only secrets:

- Required for Cashfree payment flow: `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`, `APP_PUBLIC_URL`.
- Required for signed webhook validation: `CASHFREE_WEBHOOK_SECRET` (the handler currently supports the existing Cashfree secret fallback; verify the configured webhook signing key separately).
- Required for scheduled reconciliation: `RECONCILE_CRON_SECRET` when the scheduler uses the cron-secret route. Otherwise the handler requires an authenticated Super Admin.
- Existing QR flow: retain `QR_SIGNING_SECRET`. The controlled email test is off unless the server-side `PICKUP_EMAIL_TEST_ENABLED=true` switch, fixed `PICKUP_EMAIL_TEST_RECIPIENT`, `PICKUP_EMAIL_RESEND_KEY`, `QR_SIGNING_SECRET`, `APP_PUBLIC_URL`, and exact `PICKUP_EMAIL_TEST_ORDER_ID` / `PICKUP_EMAIL_TEST_STUDENT_ID` allowlist are configured. `PICKUP_EMAIL_FROM` is optional and defaults to `Smriti <onboarding@resend.dev>`. The scoped test worker claims only that order/account pair. Keep the switch off except during the approved test window. `APP_PUBLIC_URL` also builds Cashfree return URLs, so do not change it for email.

Check secret *names* from an authenticated shell without printing values:

```powershell
npx supabase secrets list --project-ref $ProjectRef
```

Set or rotate secret values through the approved Supabase Dashboard secret form or an approved secret manager; do not paste values into Git, `VITE_*`, command history, build logs or this report. Keep pickup email disabled until the controlled test is approved. The test can use Resend's `onboarding@resend.dev` sender if its recipient restriction permits the configured test inbox; a verified sending domain is optional. Do not run the email worker against unrelated customer orders.

Cashfree settings must match the selected environment. Confirm payment status, order expiry, refund lookup and webhook event versions in the Cashfree dashboard/sandbox. Do not test through production credentials.

## 6. Apply only the approved database migrations

Immediately before applying, rerun the ledger and read-only preflight. Then, after the isolated rehearsal and production data review are approved:

```powershell
npx supabase db push --include-all --linked
npx supabase migration list --linked
```

This applies all pending local migrations, not just the recovery migration. Verify the final ledger, index predicate/validity, function grants, RLS, trigger definitions, and PostgREST availability before deploying callers.

## 7. Deploy affected Edge Functions

Deploy the functions that import the changed shared Cashfree modules or invoke the new RPCs:

```powershell
$Functions = @(
  "cashfree-initiate",
  "cashfree-verify",
  "cashfree-webhook",
  "reconcile-payments",
  "cashfree-refund"
)
foreach ($Function in $Functions) {
  npx supabase functions deploy $Function --project-ref $ProjectRef
}
```

Do not add `--no-verify-jwt`. `cashfree-webhook` and `reconcile-payments` intentionally retain their configured gateway JWT exceptions and enforce Cashfree signature or cron-secret/Super Admin checks in their handlers. User-invoked payment/refund functions retain the normal JWT gate and handler authorization.

Verify function logs show only result codes/counters, never request secrets, payment credentials, signed QR payloads, or full sensitive provider data. Confirm `reconcile-payments` reports successful updates only when its database RPC succeeds.

## 8. Configure transactional email only after separate approval

Keep `PICKUP_EMAIL_TEST_ENABLED=false` except during the approved single-order test. For the isolated email release, apply only `202612080009_pickup_ticket_email.sql` and `202612120002_pickup_ticket_email_test_allowlist.sql` by the procedure in [LOCAL_PICKUP_EMAIL_TESTING.md](supabase/LOCAL_PICKUP_EMAIL_TESTING.md); do not run `db push` or deploy the local payment-recovery functions. Deploy only `pickup-ticket-email`. The sender requires a fixed test recipient and exact order/student UUID pair, and cannot claim another customer's queue row. Anyone with the test inbox can present the QR until it expires or is redeemed.

## 9. Build, commit and push after review

Run the repository checks after the final approved changes:

```powershell
npm test
npm run test:frontend
npm run lint
npm run build
npm run test:rls
git diff --check
```

Stage explicit approved paths only, then review the staged patch before committing:

```powershell
git add SECURITY_AUDIT.md PERFORMANCE_AUDIT.md DEPLOYMENT_CHECKLIST.md `
  supabase/preflight/payment_release_readiness.sql `
  supabase/migrations/202612110001_verified_workload_and_demo_prep.sql `
  supabase/migrations/202612110002_checkout_payment_fulfillment_recovery.sql `
  supabase/functions/_shared/auth.ts `
  supabase/functions/_shared/http.mjs `
  supabase/functions/_shared/qr.mjs `
  supabase/functions/_shared/cashfree.mjs `
  supabase/functions/_shared/cashfreeRecovery.mjs `
  supabase/functions/admin-manage-staff/validation.mjs `
  supabase/functions/cashfree-initiate/index.ts `
  supabase/functions/cashfree-verify/index.ts `
  supabase/functions/cashfree-webhook/index.ts `
  supabase/functions/reconcile-payments/index.ts `
  supabase/functions/cashfree-refund/index.ts `
  supabase/functions/qr-get-token/index.ts `
  tests/module10-campus-intelligence.test.mjs `
  tests/module5-orders-cashfree-unit.test.mjs
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "Harden checkout payment recovery"
$ReviewedBranch = "<reviewed-branch>"
git push origin $ReviewedBranch
```

Add the existing canteen/demo-prep patch or other pre-existing work only if the release owner separately includes it in this reviewed release.

## 10. Promote Vercel and smoke-test

Confirm Vercel points to the reviewed branch and uses `frontend` as the project root, `npm run build` as its build command and `dist` as output. Ensure `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_CASHFREE_ENV` are configured for the selected environment; never place private secrets in Vercel `VITE_*` variables.

Build and deploy only after backend staging succeeds and the owner explicitly approves production promotion:

```powershell
npm ci --prefix frontend
npm run build
npx vercel --prod
```

Run post-deployment smoke checks with approved test accounts: public menu read, student login and order status, shopkeeper queue isolation, Super Admin staff access, successful sandbox-to-production cutover evidence as applicable, reservation recovery, refund status, and QR inspection/redemption. Do not create a real payment, refund or customer email solely for this release smoke test.

## 11. Recovery if deployment fails

- Stop new checkout if provider state or the database migration is uncertain; keep signed webhook intake and reconciliation available.
- Keep unresolved Cashfree attempts and local records. Do not manually free reservations or change payment/order statuses.
- Restore the last reviewed Edge Function/frontend artifacts if compatible with the applied schema. For database changes, prefer a reviewed forward corrective migration; do not drop the active-checkout index or roll back financial ledgers.
- Re-run the read-only preflight and reconcile Cashfree orders, attempts, payments, refunds, reservations and SaveFood allocations before reopening checkout.
- Use point-in-time recovery only under the incident plan, because restoring a snapshot can omit later provider payments, refunds or QR redemptions.
