# Smriti Security Audit

**Review date:** 2026-12-08

**Review type:** Local source, migration, configuration, and automated-test review. This is not a live penetration test.

## 1. Executive summary

Deployment readiness is **HOLD**. The final review found a checkout expiry and payment fulfillment gap, plus a public SaveFood data exposure and write side effect. See section 6 for the release gates.

This audit fixed two confirmed resource-abuse weaknesses locally: the public Cashfree webhook could write a privileged audit row for every bad signature, and concurrent checkout requests from one student could create more than one pending order. It also adds explicit `EXECUTE` revocations for trigger-only security-definer functions. These changes have not been deployed.

Production Supabase, Cashfree, and Vercel settings were unverified. The Supabase CLI, Deno, and `psql` are unavailable here; no live migration, account, payment, refund, or QR operation was performed. Treat production configuration and database state as unverified until the manual checklist is completed.

## 2. Scope and limitations

Reviewed React/Vite routes and authentication context; all source migrations and their table policies, grants, and RPCs; Edge Function authentication and role checks; staff provisioning; Cashfree initiate, verify, webhook, retry, reconciliation, and refund paths; QR issuance, verification, and pickup; Realtime publication setup; Storage upload validation and policies; Vercel/Vite/Supabase configuration; environment variable names; Git history patterns; dependency manifests; and available automated tests.

The active Supabase project’s applied migration list, effective database grants, RLS state, Auth settings, Edge Function settings, secrets, Realtime publication, Storage configuration, Cashfree webhook setup, and live Vercel headers were not accessible. Source configuration cannot prove what is deployed. No aggressive scan or production test was run.

The review used the [OWASP Top 10](https://owasp.org/Top10/2025/), [OWASP API Security Top 10](https://owasp.org/API-Security/), and current [Supabase database function](https://supabase.com/docs/guides/database/functions), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Edge Function authorization](https://supabase.com/docs/guides/functions/auth), and [Cashfree webhook verification](https://www.cashfree.com/devstudio/preview/pg/tools/webhookVerification) guidance.

## 3. Severity-based findings

### SEC-01 — Invalid public webhook requests caused privileged database writes

**Severity:** Medium

**Status:** Fixed locally; Edge Function deployment not verified

`cashfree-webhook` is intentionally configured without gateway JWT validation because Cashfree authenticates requests with an HMAC signature. Before this fix, the handler created a service-role client and wrote an `audit_logs` row whenever a signature was invalid. An unauthenticated caller could therefore generate privileged database writes repeatedly. The handler also read an unbounded request body before parsing it.

The handler now enforces a 1 MiB UTF-8 body limit, verifies the timestamp and HMAC over the raw request body before creating the service client, returns a generic signature error, and does not write a database row for unauthenticated requests. Valid signed events still flow through the existing idempotent payment/refund RPCs. This follows Cashfree’s requirement to verify the signature over the unmodified request body and timestamp.

**Affected files:** `supabase/functions/cashfree-webhook/index.ts`, `supabase/functions/_shared/http.mjs`.

### SEC-02 — Parallel checkout calls could create multiple pending orders for one student

**Severity:** Medium

**Status:** Fixed in local source; database migration not applied

`cashfree-initiate` checked for an existing pending order before calling the database. Two simultaneous requests could both pass that check; the order RPC had no database-level one-pending-checkout constraint. Multiple unpaid orders could hold separate inventory reservations for up to their reservation expiry.

Migration `202612080006_one_active_checkout_per_student.sql` adds a partial unique index for one active pending-payment order per student. It first aborts safely if existing duplicate rows are found. The Edge Function now recognizes a uniqueness conflict and returns the already-pending order to the student. A staging integration case covers concurrent requests from the same student, in addition to the existing different-student stock race test.

**Deployment blocker:** The migration preflight may find pre-existing duplicate pending orders. Review those rows before applying the migration; the migration does not delete or alter them.

**Affected files:** `supabase/functions/cashfree-initiate/index.ts`, `supabase/migrations/202612080006_one_active_checkout_per_student.sql`, `tests/module5-orders-integration.test.mjs`.

### SEC-03 — Trigger-only security-definer functions retained default execute grants

**Severity:** Low

**Status:** Fixed in local source; migration not applied

PostgreSQL grants `EXECUTE` to `PUBLIC` by default for newly created functions. Three trigger-only `SECURITY DEFINER` functions created after the original grant reset did not have explicit revocations. They return `trigger` and cannot be invoked as ordinary PostgREST RPCs, so no direct exploit path was confirmed. Explicit least-privilege revocations are now included in `202612080005_revoke_trigger_function_execute.sql`; the SaveFood migration also carries the revocations beside its trigger definitions.

**Affected files:** `supabase/migrations/202612080004_savefood_surplus_offers.sql`, `supabase/migrations/202612080005_revoke_trigger_function_execute.sql`.

### SEC-04 — Public signup does not verify email ownership in the local Auth configuration

**Severity:** Medium for production; deployed setting unverified

**Status:** Configuration decision required before production

The repository’s local Supabase configuration enables public signup and disables email confirmation. Public signup’s database trigger assigns `STUDENT` regardless of user metadata, so this does not grant shopkeeper or Super Admin access. It does mean a new account can use an address it has not demonstrated ownership of, which weakens account recovery and contact accuracy. CAPTCHA configuration is commented out. Supabase Auth rate limits are defined locally, but remote settings were not inspected.

For production, enable email confirmation and configure a supported CAPTCHA provider for public signup. Keep the app’s student-only signup trigger and Super Admin staff provisioning boundary. If immediate registration is retained for a demo, document that email ownership is unverified and use an isolated project. Do not weaken privileged-account controls to preserve the demo flow.

### SEC-05 — Content Security Policy is not configured

**Severity:** Low

**Status:** Open recommendation; no confirmed XSS sink found

Vercel source configuration includes `X-Content-Type-Options`, HSTS, `X-Frame-Options: DENY`, `Referrer-Policy`, and a camera-limited `Permissions-Policy`. No `Content-Security-Policy` is present, and a source scan found no `dangerouslySetInnerHTML` or `innerHTML` use. An enforcement CSP was not added because the production origins for Supabase Realtime, Cashfree checkout, public food images, and camera QR scanning were not verified. Validate a report-only CSP against a deployed preview before enforcing it.

### SEC-06 — Super Admin MFA enforcement is not visible in repository authorization

**Severity:** Informational recommendation; deployed Auth configuration unverified

**Status:** Open

The application verifies the Super Admin role from `public.users`, not user-editable metadata. The repository does not enforce a higher Supabase assurance level for Super Admin actions. Enable MFA for Super Admin accounts in Supabase Auth and, if required for production, enforce the resulting assurance level in administrative database/Edge Function checks. This audit did not enable MFA or change any Auth setting.

### SEC-07 — Additional Edge Function throttling and production limits need deployment review

**Severity:** Medium (unverified deployment control)

**Status:** Open verification

The local Auth configuration specifies sign-in/sign-up and token-verification limits. No app-specific per-user throttling was found for authenticated order verification, QR verification, and other Edge Function calls. The checkout uniqueness fix prevents one student from holding multiple active unpaid orders, but it does not rate-limit repeated requests. Confirm Supabase gateway/project limits and any WAF rules; add proportionate limits for expensive endpoints if production traffic or abuse risk warrants them. CORS is `*` for the Edge Function helpers, but it is not used as authorization: authenticated handlers verify bearer tokens and the payment webhook verifies its signature.

## 4. Verified protections in source

- **Authentication and roles:** Auth sessions are handled by Supabase Auth. Frontend routes use the database-loaded profile role and active status. Edge Functions verify bearer tokens with Supabase Auth, then load the active role from `public.users`; they do not trust JWT user metadata for privileged roles. Student self-signup creates only a `STUDENT` profile. Staff provisioning requires `SUPER_ADMIN` and only accepts `SHOPKEEPER` or `KITCHEN_STAFF` assignments.
- **Authorization and RLS:** Base application tables have RLS enabled. Profile, order, shop, inventory, staff, notification, payment, refund, and pickup reads are role/ownership/shop scoped in migrations. Direct browser writes to orders and payment ledgers are not the order-processing path; protected state changes use RPCs or Edge Functions that validate role, shop assignment, payment state, and transition.
- **Public menu:** Anonymous menu access uses `get_public_menu()` and returns approved display information with availability, not internal inventory rows or stock counts. Public workload and poll RPCs return aggregate information. Public surplus offers expose orderable offer metadata and exact remaining quantities. Section 6 records the required data minimization.
- **Menu Storage:** Food images are intentionally public-read. The bucket migration limits uploads to JPEG, PNG, or WebP and 2 MiB; upload validation checks type and size, while Storage write policies scope paths to an authorized shopkeeper’s assigned shop or Super Admin.
- **Cashfree:** Student-only payment initiation uses server-side menu prices and inventory reservation. Payment verification calls Cashfree server-to-server and payment processing checks the mapped provider order, amount, and currency in database logic. Webhook HMAC validation uses the raw body and timestamp; event processing uses idempotency keys. Browser roles cannot directly write payment/refund records in the reviewed migrations. Returning from Cashfree does not itself mark an order paid.
- **QR pickup:** QR signing secrets remain in Edge Function environment variables. Tokens use cryptographic randomness, are bound to their order, have an expiry, and are redeemed through an atomic locked database operation with paid/ready, shop, and staff checks. The short daily customer token is display-only and is not the pickup credential.
- **Realtime and privacy:** Realtime publication additions use tables with scoped RLS policies. User profiles are owner/admin scoped; payment and webhook ledgers are restricted. The source did not reveal a cross-student order query or direct payment-status update path.
- **Frontend:** A scan found no unsafe HTML rendering call. The auth return path accepts only known same-site routes. Cashfree return origin resolution requires configured HTTPS for hosted deployments and rejects arbitrary caller-supplied hosted origins. Vite production source maps are not enabled by the current config/default.
- **CORS:** Edge Function responses use wildcard origin, but the app uses bearer-token authorization rather than cross-origin cookies. This is not an authorization check; handlers still validate the user or webhook signature.

## 5. Secrets and Git history

`frontend/.env.local` is ignored by Git and contains only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` variable names. No service-role, Cashfree-secret, or QR-signing-secret variable was present in that file. The key values were not printed. A bounded Git-history pattern scan matched fake secret-like strings in test fixtures only; no likely private-key block or secret assignment was found. This is heuristic and does not replace Git-host or provider secret scanning. Rotate credentials only if provider-side scanning identifies an exposed live secret.

The production bundle scan found the configured frontend Supabase key is publishable, no service-role key or Cashfree/QR secret assignment, and zero source maps.

The browser may contain the Supabase anon/publishable key by design. Supabase service-role, database, Cashfree secret/webhook, and QR signing credentials must remain server-side in Supabase Edge Function secrets. Do not add these values to `VITE_*` variables.

## 6. Final deployment readiness — HOLD

The candidate contains eight December 8 migrations. The applied versions, effective grants, production payment state, and provider configuration are unknown. The existing webhook hardening and checkout index are verified in source and covered by local tests. Release is blocked by the reservation/payment lifecycle and the public SaveFood contract below, and by the outstanding target preflight and isolated staging run. This review updates the audit only. Email QR delivery and intelligent kitchen batching have no implementation in the reviewed checkout and require their own release acceptance.

### Pending migration review

Compare the target ledger to the complete local migration directory. Any unexpected missing predecessor or remote-only version stops the rollout. December 3–7 prerequisites include the base types, orders, stock/reservation/payment state machines, staff and payment access controls, public menu, paid-QR trigger, atomic pickup RPCs, daily tokens, and confirmed Auth email synchronization.

| Version | Review and dependencies |
| --- | --- |
| 202612080001 | Adds service-role-only failure, pending, and retry RPCs on the existing order/payment/event/reservation tables. Failure preserves the original reservation, pending prevents duplicate attempts, and retry locks the payment and order and checks held stock for tracked items. Finalized payments are guarded. Deploy before the current initiate, verify, webhook and reconciler callers. Test out-of-order provider results across attempts. |
| 202612080002 | Adds bounded prep and capacity fields, replaces the pre-existing public menu RPC, and adds workload plus staff-scoped setters. Workload reads the prior paid-order and status-history schema. No customer, order, or inventory rows are returned; exact counts, report timestamps and historical sample counts can reveal activity by differencing and should be retained only where required by the UI. Test query cost and polling at expected load. |
| 202612080003 | Creates RLS-enabled polls, options and votes with private base tables, shop-scoped management and one vote per student per poll via the primary key. Public results contain option aggregates plus the caller’s own selection for students. Low counts can reveal voting changes. Vote eligibility is checked separately from insertion, so vote/close races and inactive-shop voting by known ID need staging coverage and an eligibility fix if the product requires strict closure or active-shop enforcement. No dependency on 080002. |
| 202612080004 | Builds on standard transactional checkout, inventory reservations and the order payment transition. Offer creation, edit and end are staff/shop scoped. Checkout validates eligibility, stock, deadline and server-side pricing; its allocation/decrement, reservation and sale writes share a transaction. Reservation release restores allocation and payment marks sales paid via triggers. The anonymous list invokes privileged expiry writes and exposes full remaining quantity. Both are release blockers. Test offer expiry vs checkout/release/payment, lock ordering and retry behavior, as well as refunds and allocation totals. |
| 202612080005 | Revokes browser-role and PUBLIC execute on the paid QR issuance trigger function and the two trigger functions from 080004. Depends on 202612040001 and 080004. Check effective ACLs and that all three attached triggers still fire. |
| 202612080006 | Adds a unique partial index over student ID for pending-payment orders in four payment states. It aborts on existing duplicates and applies across shops, regular orders, SaveFood orders and direct student RPC calls. Verify index validity and predicate even if a same-name index already exists. Its release behavior depends on explicit order-state transitions in the base checkout lifecycle and 080001. |
| 202612080007 | Adds service-role-only, read-only QR inspection. Depends on earlier QR storage, order items, verified payments and daily customer tokens. The Edge Function checks staff authorization and signed token before invoking it. Inspection accepts paid in-progress orders and changes no redemption state. |
| 202612080008 | Replaces the same inspection function signature, preserving the service-only ACL and adding customer-name snapshot and latest verified payment time. Confirm these fields are operationally necessary and stay inside authorized shop responses. Test wrong-shop, unverified payment, expired/used/refunded QR, and inspection followed by confirmation. Deploy current qr-verify after both inspection migrations. |

### Checkout uniqueness and reservation lifecycle

| Scenario | Source finding and acceptance condition |
| --- | --- |
| Failed payment retry | FAILED remains in the index. Retry reuses the same order and existing provider session, checks Cashfree attempts for pending or success, and updates the same row to INITIATED under locks. Verify simultaneous retries, stale failure events and expired provider sessions. |
| Pending payment recovery | PENDING remains in the index. Verification and reconciliation can advance the mapped payment. Verify a pending attempt that becomes paid, fails after expiry, or remains pending across reconciliation runs. Reconciler currently ignores RPC errors and can increment its success count without a successful write. Require observable failures and a defined stuck-payment path. |
| Expired reservations | The index and initiate’s early lookup use statuses, with no time predicate. The expiry RPC releases elapsed HELD reservations, but only moves UNPAID, INITIATED and FAILED orders out of PENDING_PAYMENT, and only if that run released a reservation. PENDING orders with released stock, non-tracked-only orders, and orders whose reservations were already released can retain the slot. A PENDING order moved to FAILED after release can also remain stuck. The initiate early return can prevent that request from reaching the checkout RPC’s cleanup. |
| Successful payment | Verified success checks the mapped payment amount/currency, commits HELD reservations, updates the order to NEW/PAID, and frees the slot. A terminal cancelled order receiving late success follows the refund-eligible path. A still-PENDING_PAYMENT order with previously released reservations can instead advance to NEW/PAID without committing the required tracked stock; the success path iterates HELD rows without requiring a complete reservation set. This can also desynchronize SaveFood sales. Resolve before rollout. |
| Concurrent checkout | Database uniqueness is the authority. A losing transaction rolls back its reservations and offer changes. The initiate handler looks up the winner on 23505, but the winner may still be provisioning a session or may have already transitioned. Verify same-user cross-shop, standard/SaveFood races, resumed checkout and bounded handling of provider timeouts or orphaned sessions. The index limits concurrent holds per account; it does not throttle repeated direct order RPC calls. |
| Existing Cashfree sessions | 080006 does not rewrite provider IDs, session IDs, or payment history. Sessions follow Cashfree’s independent expiry and status. Keep webhook, verification and reconciliation active during the maintenance window. Verify success or recovery for a session created before rollout, including late success, without recreating or invalidating provider mappings. |

Before release, require an explicit, tested terminal transition for elapsed and reservation-free checkouts based on verified provider state. Keep unresolved provider attempts recoverable, prevent fulfillment with missing tracked reservations, and route late verified money through the existing auditable refund process when stock cannot safely be committed. Exercise scheduler failures, lock contention, provider timeouts and the cutoff between expiry and success. Preserve existing controls and treat financial transitions as transactional changes.

### Cashfree webhook compatibility

The handler caps streamed bytes at **1,048,576** with or without Content-Length and returns 413 above the limit. It verifies Base64 HMAC-SHA256 over timestamp plus the exact text before parsing JSON or creating the service client. Ordinary UTF-8 JSON preserves decimal formatting, whitespace, and non-ASCII text through decoding and re-encoding. Fatal UTF-8 decoding rejects malformed data, and the default decoder strips a leading BOM. Byte-for-byte preservation for a BOM-bearing signed payload therefore remains unverified. The configured replay window is ±5 minutes and accepts seconds or milliseconds. Cashfree documents the timestamp and raw-body signing flow. The reviewed material does not establish a delivery-size guarantee or whether every delayed retry/resend receives a fresh timestamp. [Cashfree webhook signature verification](https://www.cashfree.com/devstudio/preview/pg/tools/webhookVerification)

Capture real sandbox success, failure, user-dropped and refund deliveries for the configured webhook versions. Verify actual body sizes and acceptance through the gateway, including delayed provider retries/resends, UTF-8 and repeated deliveries. Confirm rejected requests produce no database writes and that valid events process once. Monitor 401, 413, processing errors and reconciliation lag. Keep the signature and size controls in place while resolving any compatibility gap.

### Feature and data exposure review

| Feature | Source finding and release condition |
| --- | --- |
| QuickBreak | Client ranking uses menu prep estimates and aggregate wait estimates. Treat missing/stale estimates as advisory and exercise no-estimate and overloaded-shop paths. Staff setters retain shop authorization. |
| Budget Mode | Client recommendations use displayed prices and cart totals. The checkout RPC recalculates price and eligibility server-side. Verify stale carts and changed pricing, including discounted items. |
| Live workload | Public per-shop aggregate response includes active prep/pickup counts, workload level, historical sample count and wait estimates. Confirm every returned field has a consumer, gate detailed metrics by need, and check time-differencing and query load. No order lines, customer details or payment references belong in this payload. |
| SaveFood | Public RPC returns commercial offer metadata plus exact positive remaining quantity, including 10 and above. It also invokes expiry cleanup under SECURITY DEFINER. Make public listing read-only and move expiry writes to trusted scheduling or authorized operations. Keep discount, shop and deadline validation and full staff inventory tools. Review late success, refund and restore accounting. |
| Email QR tickets | No sender, delivery endpoint, provider credentials, notification ledger or resend mechanism found. In-app QR issuance and atomic pickup are implemented. Email release remains gated by the controls below. |
| Low-stock indicators | Anonymous regular menu exposes availability only. Signed-in students currently read exact stock and reserved quantities through RLS and menuService. If the low-stock limit applies to student-visible reads, revise the RPC/UI and effective inventory/Realtime permissions together. UI hiding alone leaves the data readable. |
| Intelligent kitchen batching | Existing staff queue and capacity estimates were reviewed. No dedicated batching implementation was found. Any later grouping must use verified paid orders scoped to the assigned shop, exclude customer data when only dish counts are needed, and preserve per-order state, refund and pickup checks. |
| Bilingual voice | Staff-side browser speech uses per-user preferences, an order-ID queue and English/Hindi selection. Per-tab deduplication does not deduplicate across devices or user replays. Verify language fallback, shop switch/sign-out, shared speaker privacy, and which voices run on-device. Keep credentials, QR strings, contact details and special instructions out of speech. |
| Student polls and reorder | Polls keep raw votes private and protect one vote per account. Verify close races and shop boundaries. Reorder rebuilds a cart from current menu data using the student's order history, requiring the normal checkout for a new payment. Test removed items, changed prices, quantities and ownership. |

For student-facing low-stock fields, the release contract is an exact available value only for **1–9** units, an availability flag for zero or higher stock, and no raw stock, reserved quantity, or configurable threshold. Availability must still permit ordinary ordering when the quantity is omitted. Test 0, 1, 9, 10 and above as anonymous and as a student, including direct REST/RPC and Realtime. Authorized staff and Super Admin retain their scoped inventory views.

### Transactional email and atomic pickup

If email QR delivery is added, derive the recipient server-side from the order owner’s currently confirmed Supabase Auth email. Reject caller-supplied recipients and check confirmation again on resend or after an address change. Use a verified sending domain and least-privilege transactional email credential in backend secrets or a dedicated worker. Auth SMTP settings and Auth rate limits do not establish controls for a separate ticket service.

Enqueue only after verified payment and QR issuance, with a durable unique key for automatic delivery per order and ticket version. Use worker claims, bounded backoff and provider idempotency to handle retries after an uncertain send. Explicit resend requires an authenticated owner, an eligible unredeemed ticket, durable per-user and per-order cooldowns/quotas, and auditing without recording the signed QR, recipient details or provider credentials. Test parallel send and resend, provider timeout, verified email change, and expired/refunded/collected tickets.

Email would carry the same existing signed ticket or a link requiring authenticated owner access. Treat raw QR material as a pickup credential. Keep it out of URLs, telemetry and third-party QR image generators. Inspection must remain read-only. Confirmation must pass through qr-confirm and its atomic database RPC, with signature, order binding, verified payment, readiness, staff/shop scope, expiry and one-time redemption checks. Two concurrent confirmations using an in-app and email copy must produce one completion. Ticket delivery or resend must never mark an order collected.

## 7. Read-only target preflight and duplicate resolution

First confirm target and history. Use a restricted connection and handle output as internal operational data. Read-only SQL for the migration ledger and index state:

```sql
SELECT version
FROM supabase_migrations.schema_migrations
ORDER BY version;

SELECT i.indisunique, i.indisready, i.indisvalid,
       pg_get_indexdef(i.indexrelid) AS definition
FROM pg_index i
WHERE i.indexrelid = to_regclass('public.orders_one_active_checkout_per_student');
```

Run the exact index-predicate preflight below. Any row blocks applying 080006. Include rows whose reservation timestamps have already elapsed because the index matches their order and payment statuses.

```sql
SELECT student_id, COUNT(*) AS pending_order_count
FROM public.orders
WHERE status = 'PENDING_PAYMENT'::public.order_status
  AND payment_status IN (
    'UNPAID'::public.payment_status,
    'INITIATED'::public.payment_status,
    'PENDING'::public.payment_status,
    'FAILED'::public.payment_status
  )
GROUP BY student_id
HAVING COUNT(*) > 1
ORDER BY student_id;
```

Use this additional read-only query to review both duplicate groups and pending orders lacking a live hold. Orders with only untracked items are expected to have no stock hold and still need a checkout expiry policy.

```sql
WITH candidates AS (
  SELECT o.*, COUNT(*) OVER (PARTITION BY student_id) AS pending_order_count
  FROM public.orders o
  WHERE status = 'PENDING_PAYMENT'::public.order_status
    AND payment_status IN ('UNPAID', 'INITIATED', 'PENDING', 'FAILED')
)
SELECT o.student_id, o.id AS order_id, o.order_number, o.shop_id, o.placed_at,
       o.payment_status, o.pending_order_count,
       p.provider_order_id, p.provider_payment_id, p.status AS ledger_status,
       p.amount_paise, p.currency, p.verified_at,
       r.id AS reservation_id, r.food_item_id, r.quantity,
       r.status AS reservation_status, r.expires_at
FROM candidates o
LEFT JOIN public.payments p ON p.order_id = o.id
LEFT JOIN public.inventory_reservations r ON r.order_id = o.id
WHERE o.pending_order_count > 1
   OR NOT EXISTS (
     SELECT 1
     FROM public.inventory_reservations live
     WHERE live.order_id = o.id AND live.status = 'HELD' AND live.expires_at > NOW()
   )
ORDER BY o.student_id, o.placed_at, o.id, r.id;
```

1. If duplicates exist, pause the rollout and review every candidate with payment operations. Compare Cashfree order and all attempt statuses, amounts and currency, local payment/refund/events, item snapshots, and all reservations. Check SaveFood allocations if the relevant tables exist. Avoid selecting a survivor solely by age or status.
2. Process confirmed money through the normal verified payment workflow. Preserve separate payments and use the existing refund review for a duplicate charge or an order that cannot be fulfilled. Leave unresolved Cashfree sessions and their records intact pending reconciliation or documented provider finality.
3. Once payment operations confirm a redundant order is terminal and unpaid, obtain approval for a supported, auditable expiry/cancellation transition. Preserve order and item history, payment/provider mappings and reservation rows. Release only that order’s eligible holds exactly once, including SaveFood allocation restoration. Preserve the continuing order’s valid holds. Use a reviewed transactional repair if the supported workflow cannot safely handle the state. Direct status edits, reservation transfers and ledger deletions can break payment and inventory invariants.
4. Audit the approvals and outcomes and rerun the exact preflight in the checkout cutover window. Use the migration guard and actual index build as the final authority. Keep reconciliation and signed webhook delivery available so pending provider events can settle.

## 8. Ordered deployment checklist

1. **Confirm the release candidate and target.** Compare the target migration ledger and effective RLS/grants, Realtime publication, QR/checkout RPCs and cron configuration with source. Run all read-only SQL above and record counts internally. Confirm target, versioned artifacts, recovery owner, backups and restore point.
2. **Clear the source release gates.** Review and test the checkout expiry/payment corrections and public SaveFood read-only/minimized response. Verify limited stock reads across all student access paths. Leave email QR and batching outside the rollout until their implementations and tests exist. Resolve duplicate cases under the approved workflow.
3. **Dry-run and stage.** From the repository root use a pinned Supabase CLI version supporting config.jsonc. Confirm the linked target, run `supabase migration list --remote` and `supabase db push --dry-run --remote`, and compare the output to the approved manifest in ascending order. Dry-run lists changes; execute migrations on an isolated production-like staging database to validate SQL, locks and data state. Run Edge type checks, sandbox payments and `npm run test:rls` with explicit isolated-target acknowledgement there.
4. **Verify backend secrets and settings.** In Supabase, check runtime-provided `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and configured `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` where applicable, `CASHFREE_ENV`, `APP_PUBLIC_URL`, `QR_SIGNING_SECRET`, and `RECONCILE_CRON_SECRET` if scheduled. Verify the actual Cashfree signing key and webhook events, the scheduler's authenticated access, HTTPS callback origin, Auth confirmation/redirects, rate limits and intended staff controls. Preserve the QR signing secret so outstanding tickets remain valid.
5. **Apply approved database changes.** During the agreed checkout cutover, keep webhook and settlement running. Re-run read-only preflight immediately before `supabase db push --remote`. Apply approved migrations in order. Verify the ledger, index predicate and validity, grants, triggers and schema cache. Stop on unexpected output or lock timeouts. [Supabase CLI workflow](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)
6. **Deploy Edge Functions before the frontend.** Deploy the reviewed `cashfree-webhook`, `cashfree-initiate`, `cashfree-verify`, `reconcile-payments` and `qr-verify` after their SQL dependencies. Deploy `cashfree-refund`, `qr-get-token`, `qr-confirm` and `admin-manage-staff` if their deployed code or shared imports differ from the approved release. Verify the two JWT gateway exceptions, `cashfree-webhook` and `reconcile-payments`, retain their respective handler signature or cron-secret/Super Admin checks. Verify user-invoked endpoints still authenticate and scope access.
7. **Configure and promote Vercel.** Use `frontend` project root, Vite build, `dist` output, SPA rewrites and repository headers. Check `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_ENV` if set and `VITE_CASHFREE_ENV` for each environment. Keep private credentials in Supabase. Preview with isolated staging and sandbox Cashfree. Verify deep links, Auth redirects, headers and camera and Web Speech, then promote the reviewed frontend build.
8. **Smoke test and monitor.** Confirm anonymous catalog/workload/poll/offer payloads and access boundaries. Exercise student checkout/recovery/retry, a pre-cutover session, verified success/refund and stock accounting, and an authorized shopkeeper’s queue, voice, QR inspection and one-time pickup. Verify wrong-shop isolation, kitchen-role scope and Super Admin staff/analytics access. Use synthetic staging cases for contention and payment fault scenarios. Monitor database locks, reservation age, webhook 401/413/5xx, retries, settlement lag, failed reconciliation and refund backlog.
9. **Recover safely if a check fails.** Pause new checkout or disable the affected release entry point, keep signed payment intake and reconciliation working, and restore the last compatible frontend/Edge build where feasible. Preserve the stronger webhook validation and database uniqueness unless a reviewed recovery specifically requires a schema change. Prefer a forward migration for SQL issues, preserve payment/event history and replay or reconcile outstanding provider events through existing idempotent flows. Use point-in-time recovery only for approved disaster recovery with a settlement reconciliation plan, because restoring a snapshot can omit later payments and redemptions.

## 9. Verification results and limitations

- Root automated tests: **79 passed**. Frontend automated tests: **70 passed**. Frontend lint and production build passed. Build retains the existing large-chunk warning.
- Supabase integration suite: **4 skipped** because isolated target credentials/acknowledgement were unavailable. No PostgreSQL migration was applied or trialed, and no live grants, Edge Function runtime, webhook delivery, email, role boundaries or pickup race were verified.
- Root and frontend npm audits reported **0 vulnerabilities** in their lockfile scopes after registry access was available. The root has a lockfile with no package dependencies. The frontend audit includes development and production dependencies. A separate npm registry lookup for the exact Edge import @supabase/supabase-js@2.49.1 returned no direct advisories. The resolved esm.sh transitive graph and deployed Deno runtime remain unaudited. Capture and scan the deployment graph in staging.
- No deployment, remote data modification, cancellation, deletion, or credential change was performed.

## 10. Checkout recovery implementation addendum — 2026-12-11

This section supersedes the earlier checkout/SaveFood implementation status above. The prior nine-migration rehearsal was reported in the previous session; it was not independently repeated here. The newly added `202612110002_checkout_payment_fulfillment_recovery.sql` has **not** been applied or rehearsed, so release remains **HOLD** until the staging checks below pass.

### Local remediation

- Expired local reservation time alone no longer cancels a pending-payment order. The cleanup RPC skips `PENDING_PAYMENT`; only the Cashfree recovery path can cancel after validating the exact provider order ID, amount, currency, terminal order status, and that every returned attempt is failed/user-dropped or absent. A pending, successful, unknown, mismatched, or termination-requested result keeps the unique active checkout slot.
- Payment creation stores the local payment mapping before calling Cashfree and requests the matching provider expiry. An uncertain create response leaves a recoverable mapping/slot instead of freeing inventory while a provider order may exist.
- Verified payment success checks the provider payment ID, order mapping, exact integer amount, INR currency, and complete allocation before marking the order paid. Regular and SaveFood stock reacquisition is transactional; insufficient, partial, expired, or inconsistent allocation does not enter the kitchen queue and creates one durable refund-eligible record.
- Refund claims are serialized with a lease and provider-attempt history. A timed-out call looks up the same provider idempotency key before any POST; only a verified failure can create a later retry key. Refund status updates are monotonic and reconciled counters now require successful RPC results.
- `get_public_surplus_offers()` is now stable/read-only and returns an availability flag instead of raw offer quantity. Existing checkout remains the stock authority.
- Correction to the earlier audit summary: pickup ticket email delivery has since been implemented. Reconciliation still invokes the existing queued ticket-email worker; this work made no live delivery test and sent no email.
- Added a read-only SQL preflight. It conditionally checks attempt history so it can be run before or after the recovery migration.

### Current local verification

- `npm test`: **91 passed, 0 failed, 0 skipped**.
- `npm run test:frontend`: **78 passed, 0 failed, 0 skipped**.
- `npm run lint`: **passed**.
- `npm run build`: **passed** (Vite `v6.4.6`, `213 modules transformed`; `dist/assets/index-BUC0M-Ao.js` `721.99 kB` still triggers the 500 kB chunk warning).
- `npm audit` (root) and `npm --prefix frontend audit`: **found 0 vulnerabilities** (exit 0 on both).
- `deno check` (`deno 2.9.9` / `typescript 6.0.3`) across all 10 Edge Function `index.ts` entrypoints (`admin-manage-staff`, `cashfree-initiate`, `cashfree-refund`, `cashfree-verify`, `cashfree-webhook`, `pickup-ticket-email`, `qr-confirm`, `qr-get-token`, `qr-verify`, `reconcile-payments`): **10 passed, 0 failed** after tightening client/RPC/JSDoc typing in `_shared/auth.ts`, `_shared/http.mjs`, `_shared/qr.mjs`, `_shared/cashfree.mjs`, `_shared/cashfreeRecovery.mjs`, `admin-manage-staff/validation.mjs`, `cashfree-refund/index.ts`, and `qr-get-token/index.ts`. Static type checking only; Edge runtime behavior against live Supabase/Cashfree remains unverified locally.
- `npm run test:rls`: **4 skipped, 0 passed, 0 failed** (`tests/rls-integration.test.mjs`, `module4-menu-integration.test.mjs`, `module5-orders-integration.test.mjs`, `module6-qr-integration.test.mjs`), because no isolated local or staging Supabase credentials/environment are running.
- Local isolated Supabase / PostgreSQL rehearsal **did not run**: while `Docker 29.10.1` CLI and `Supabase CLI 3.6.0` (`npx supabase`) are accessible, `com.docker.service` is stopped and `wsl --status` reports WSL2 cannot start because hardware virtualization is disabled in firmware (`VirtualizationFirmwareEnabled: False` / `SecondLevelAddressTranslationExtensions: False`), with no local PostgreSQL installation available. Consequently, the pending migration sequence (including `202612110002_checkout_payment_fulfillment_recovery.sql`), `payment_release_readiness.sql`, remote ledger/grant checks, and live DB tests for expired checkout recovery, late payments, SaveFood/inventory allocation, refund idempotency, and concurrent QR redemption remain **untested**.
- No payment, refund, email, production/linked-dev mutation (`mhschrwrpeoagvllmkot`), deploy, or push was performed.

### Remaining release blockers

1. Start an isolated PostgreSQL / Supabase environment (either enable firmware virtualization `VT-x` + Windows Virtual Machine Platform/WSL2 + Docker Desktop for `npx supabase start`, or provision an isolated staging Supabase project) and rehearse the complete pending migration sequence, including `202612110002_checkout_payment_fulfillment_recovery.sql`, from the confirmed baseline.
2. Run `supabase/preflight/payment_release_readiness.sql` (`READ ONLY`) against the actual target, resolve any duplicate or inconsistent ledger/allocation rows through the approved operational workflow, and verify the remote migration ledger and grants.
3. Run `npm run test:rls` and live database/Edge Function verification for expired checkout recovery, late-payment reconciliation, SaveFood/inventory allocation, refund idempotency, and concurrent QR redemption against the isolated local or staging environment using Cashfree sandbox or deterministic provider mocks.
4. Verify provider refund lookup behavior, secrets, webhook configuration, scheduler authentication, and email settings in the intended staging project. No production promotion is authorized until blockers 1–4 pass.

## 11. Payment recovery hold and remote migration review — 2026-12-13

Normal payment checkout is reported operational by the project owner. This does not establish that the newer recovery behavior is deployed or that retry, expiry recovery, refunds, and concurrent checkout handling are ready for real-money launch. Payment recovery work is paused by request; no migrations were applied and no Cashfree functions were redeployed.

### Confirmed remote state

- The shared Supabase project is `mhschrwrpeoagvllmkot`.
- The remote `supabase_migrations.schema_migrations` row for version `202612120001` contains the original `automated_order_preparation` SQL statements. Those recorded statements were restored verbatim to `supabase/migrations/202612120001_automated_order_preparation.sql`; the remote migration ledger was not modified.
- A fresh migration list reports local and remote `202612120001` as matching.
- The remote schema contains `food_items.estimated_prep_minutes` and `orders.preparation_due_at`. Existing order triggers include inventory availability synchronization, paid-order QR issuance, pickup-ticket email queueing, and updated-at maintenance.
- A read-only query found no duplicate rows meeting the active-checkout predicate at review time. This is a point-in-time result, not a substitute for the migration's own index-build guard.
- The following migrations remain pending: `202612080004_savefood_surplus_offers.sql`, `202612080006_one_active_checkout_per_student.sql`, and `202612110002_checkout_payment_fulfillment_recovery.sql`. The normal ordered CLI migration workflow also has earlier pending versions (`202612080002`, `202612080003`, and `202612080005`), so an unreviewed `db push` may apply more than the payment target set.
- The currently deployed functions were reported as `cashfree-initiate` v23, `cashfree-verify` v19, `cashfree-webhook` v20, `cashfree-refund` v18, and `reconcile-payments` v19. Local recovery sources depend on schema and RPCs not present in the remote ledger; do not deploy them separately from a reviewed schema release.

### Limitations to close before real-money launch

1. The deployed `cashfree-initiate` does not implement the local existing-order retry request, so Retry Payment is not remotely verified and may fail until the compatible backend code and its RPC/schema prerequisites are deployed.
2. Checkout expiry, terminal-provider-state finalization, late successful payment handling, inventory and SaveFood reacquisition, and safe refund recovery from `202612110002` have not been applied or verified against the live database.
3. The unique one-active-checkout index from `202612080006` is absent remotely. The point-in-time duplicate check was empty, but cross-request concurrency protection is not established by that query.
4. The complete Cashfree sandbox lifecycle has not been verified: successful payment, cancelled attempt, retry, provider status verification, confirmed order, preparation timer, pickup QR, inventory accounting, and duplicate prevention remain test gates.
5. No real-money test is authorized by this addendum. Before launch, rehearse the pending SQL and coordinated function release in an isolated PostgreSQL/Supabase environment, then run the complete sandbox lifecycle and an approved read-only preflight on the intended target.

Preserve existing automated preparation, inventory, QR pickup, and Resend queue behavior during any future release. In particular, the recovered `202612120001` migration must remain unchanged and must not be rerun or manually restamped remotely.

### Student feature continuation

The current worktree already contains the previously planned student-facing Live Canteen workload, QuickBreak, Budget Mode, food polls, menu image fallbacks, and responsive/loading improvements. This payment hold made no changes to those features or the student UI. Their presence in source does not by itself confirm that every backend prerequisite is deployed or that the production rendering has been independently reverified.
