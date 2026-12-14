# Unfinished checkout recovery release plan

Prepared for `mhschrwrpeoagvllmkot`. This document is a plan only; no payment migration or function in this plan has been deployed.

## Confirmed state and scope

- The Coffee ₹25 order `3e20f6a0-a3db-405f-90cc-adfb00536824` is locally `PENDING_PAYMENT`/`UNPAID`, with an `INITIATED` Cashfree payment mapping for INR 25. Its stock hold expired on 14 December 2026 at 12:37 IST. A new provider lookup is required before any cancellation or replacement. This order cannot be assumed to have a valid checkout session merely because the local status says unpaid.
- The existing database allows one active checkout per student after the unique-index migration. A provider-terminal checkout can release that slot only after verified Cashfree evidence; pending, unknown and successful payment attempts cannot be discarded.
- The normal pickup ticket queue and scheduled dispatcher remain in place. Payment verification and webhooks no longer wait for Resend delivery; the paid-order database trigger queues a ticket and the existing dispatcher delivers it.
- The remote ledger includes applied migrations absent from the local folder (`202612130002`, `202612130003`). Fetch remote history into an isolated staging directory. Do not repair, revert or rewrite the ledger.

Only these four migrations are required for the scoped checkout recovery release, in order:

1. `202612080004_savefood_surplus_offers.sql` — dependency for the allocation and surplus paths in the recovery migration.
2. `202612080005_revoke_trigger_function_execute.sql` — removes client execution of privileged trigger functions introduced by the dependency.
3. `202612080006_one_active_checkout_per_student.sql` — enforces the unique active checkout slot and rejects pre-existing duplicates.
4. `202612110002_checkout_payment_fulfillment_recovery.sql` — records checkout expiry, safely resumes or finalizes sessions, reacquires allocations atomically, and handles late successful payments and refunds.

The other five locally pending migrations are outside this release. A scoped dry run using fetched remote history listed exactly the four migrations above. The live database has not been changed by the dry run.

Deploy these five compatible payment functions together after the schema is applied: `cashfree-initiate`, `cashfree-verify`, `cashfree-webhook`, `cashfree-refund`, `reconcile-payments`. Do not deploy `pickup-ticket-email` or alter its secrets, QR signing, payment environment, or Resend configuration.

## Preconditions before executing

1. Confirm a restorable database backup and retain its connection details offline.
2. Confirm `CASHFREE_ENV` is still sandbox using secret metadata or a digest comparison; never print credential values.
3. Recheck the affected order and all active checkouts for paid or unresolved provider attempts. Do not cancel the ₹25 order solely from its local `UNPAID` label.
4. Confirm the pickup email dispatcher is active. The email system must continue to run while checkout initiation is paused.
5. Confirm the scoped dry run still lists exactly the four files below. Stop on any extra file, missing dependency, duplicate active checkout, or permission error.

## PowerShell staging and dry run (read only)

Run from the repository root. Staging keeps remote-only applied migration versions intact without changing the repository or the remote ledger.

```powershell
$checkoutProject = 'mhschrwrpeoagvllmkot'
$checkoutStage = Join-Path $env:TEMP ('smriti-checkout-release-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path (Join-Path $checkoutStage 'supabase\migrations') | Out-Null
Set-Content -LiteralPath (Join-Path $checkoutStage 'supabase\config.toml') -Value 'project_id = "smriti-checkout-release"'
npx --yes supabase@latest migration fetch --remote=$checkoutProject --workdir $checkoutStage --yes
$checkoutFiles = @(
  '202612080004_savefood_surplus_offers.sql',
  '202612080005_revoke_trigger_function_execute.sql',
  '202612080006_one_active_checkout_per_student.sql',
  '202612110002_checkout_payment_fulfillment_recovery.sql'
)
foreach ($checkoutFile in $checkoutFiles) {
  Copy-Item -LiteralPath (Join-Path (Get-Location) "supabase\migrations\$checkoutFile") -Destination (Join-Path $checkoutStage "supabase\migrations\$checkoutFile")
}
npx --yes supabase@latest db push --dry-run --include-all --skip-vault --remote=$checkoutProject --workdir $checkoutStage --yes
```

`--include-all` is necessary because the four release migrations predate later migrations already applied remotely. Stop unless the dry-run output lists exactly the four files in this plan.

## Execution sequence — requires separate final approval

Keep the staging directory from the accepted dry run. First enable the server-side maintenance gate using the isolated copy of the currently deployed initiation code. The old deployed function does not read the gate until this maintenance copy is deployed. Verify with an authenticated test account that new checkout and retry requests return maintenance status, while Cashfree webhooks and verification still run.

```powershell
npx --yes supabase@latest secrets set CASHFREE_CHECKOUT_ENABLED=false --remote=$checkoutProject --yes
npx --yes supabase@latest functions deploy cashfree-initiate --remote=$checkoutProject --use-api --workdir .\supabase\pre-recovery-checkout-maintenance --yes
```

Once the gate is confirmed, apply **only** the isolated staging migrations and deploy the compatible functions through the API bundler. Keep the gate closed through schema and function deployment. Cashfree webhook signature validation stays enabled; the webhook and reconciliation functions have their existing no-JWT gateway setting and enforce their own secrets.

```powershell
npx --yes supabase@latest db push --include-all --skip-vault --remote=$checkoutProject --workdir $checkoutStage --yes
npx --yes supabase@latest functions deploy cashfree-webhook --remote=$checkoutProject --use-api --yes
npx --yes supabase@latest functions deploy cashfree-refund --remote=$checkoutProject --use-api --yes
npx --yes supabase@latest functions deploy reconcile-payments --remote=$checkoutProject --use-api --yes
npx --yes supabase@latest functions deploy cashfree-verify --remote=$checkoutProject --use-api --yes
npx --yes supabase@latest functions deploy cashfree-initiate --remote=$checkoutProject --use-api --yes
```

Verify function versions and that payment status/webhook processing still work. Then reopen checkout:

```powershell
npx --yes supabase@latest secrets set CASHFREE_CHECKOUT_ENABLED=true --remote=$checkoutProject --yes
```

Deploy the reviewed frontend separately after the backend is confirmed compatible. No frontend push or Vercel deployment is included in the commands above.

## Required sandbox verification

1. For the existing ₹25 order, query Cashfree. If paid, process the verified payment and do not create an ₹85 order. If terminal without unresolved attempts, finalize it, release its reservation, and permit an ₹85 cart checkout. If pending/unknown, keep the slot and stock reserved; report the status.
2. Create a fresh ₹25 Coffee checkout, leave Cashfree and immediately use **Continue Payment**. It must reopen the same order, provider order, session and amount without another reservation.
3. With a fresh unpaid ₹25 checkout, add Cold Coffee and use **Cancel Previous & Pay**. Confirm provider termination, one cancelled ₹25 order, one ₹85 order and accurate inventory counters. Never mutate the old provider session's amount or items.
4. Check status responses for unpaid, processing, failed, expired and paid states. Verify bounded timeout/error behavior and no stuck spinner.
5. Complete one sandbox payment, verify the server-side PAID transition, live preparation timer, pickup QR, and one queued pickup email. Verify the existing email dispatcher sends once, including after repeated verification.
6. Test cancelled, retried and late-paid sessions. Any paid but unfulfillable order must enter the existing idempotent refund path; no QR or preparation should start for it.
7. Recount HELD/RELEASED/CONSUMED reservations and inventory for the test orders. Confirm the unique active-checkout index prevents concurrent duplicates.

## Stop and rollback

If schema or function deployment fails, leave `CASHFREE_CHECKOUT_ENABLED=false`. Webhooks and verification must continue. Restore only the affected function version or apply a reviewed forward fix; do not revert the migration ledger or drop the unique checkout index. Restoring the database backup is a last resort because it can discard orders/payments created after backup. Reconcile provider transactions before any data restoration. Preserve all Resend, QR and staff authorization settings.
