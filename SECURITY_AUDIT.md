# Smriti Security Audit

**Review date:** 2026-12-08

**Review type:** Local source, migration, configuration, and automated-test review. This is not a live penetration test.

## 1. Executive summary

No confirmed critical or high-severity role escalation, payment bypass, cross-student order access, or QR pickup bypass was found in the reviewed source. Database-backed roles, shop assignments, verified Cashfree payment processing, and signed atomic QR pickup are present.

This audit fixed two confirmed resource-abuse weaknesses locally: the public Cashfree webhook could write a privileged audit row for every bad signature, and concurrent checkout requests from one student could create more than one pending order. It also adds explicit `EXECUTE` revocations for trigger-only security-definer functions. These changes have not been deployed.

Production Supabase, Cashfree, and Vercel settings could not be queried. The Supabase CLI, Deno, and `psql` are unavailable here; no live migration, account, payment, refund, or QR operation was performed. Treat production configuration and database state as unverified until the manual checklist is completed.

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
- **Public menu:** Anonymous menu access uses `get_public_menu()` and returns approved display information with availability, not internal inventory rows or stock counts. Public workload and poll RPCs return aggregate information. Public surplus offers expose offer details needed for ordering, not customer or payment records.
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

## 6. Dependency and build review

The frontend lockfile is present. `npm audit --prefix frontend --audit-level=low` could not reach `registry.npmjs.org` because DNS resolution failed, so advisory status is **unverified**. The root manifest has no separate dependency lockfile. No automatic dependency upgrades were run. Production Vite build succeeded; it reports an existing main JavaScript chunk above 500 kB and a QR scanner chunk above 300 kB. This is a performance warning, not a confirmed security issue.

## 7. Implemented fixes

1. Bounded Cashfree webhook body reading and moved service-role database access after signature validation.
2. Added an atomic database uniqueness constraint for one active pending checkout per student, safe duplicate-race recovery in the Edge Function, and a guarded staging integration scenario.
3. Added explicit `EXECUTE` revocations for three trigger-only security-definer functions.
4. Added security regression tests for webhook handling, function grants/search paths, the checkout uniqueness rule, and integration-target gating.
5. Added a target safety gate to mutating Supabase integration tests. They now require a local URL with explicit opt-in or a Supabase staging URL with an explicit isolated-staging acknowledgement.

## 8. Test and verification results

- Production build: **passed**; large-chunk warning remains.
- Frontend lint: **passed**.
- Root automated tests: **76 passed, 0 failed**.
- Frontend automated tests: **69 passed, 0 failed**.
- Supabase integration tests: **4 skipped** because no test URL/keys and no isolated-target acknowledgement are configured. The tests create and delete synthetic users, shops, orders, and menu data; they were not pointed at the live project.
- Webhook signature and request-size unit tests: **passed**.
- Source-level SQL grant/search-path and authorization regression checks: **passed**.
- Generated bundle secret-pattern and source-map scan: **passed**; publishable Supabase key only, no private key assignment, zero source maps.
- `npm audit`: **blocked by DNS/network resolution**; no advisory result obtained.
- SQL migration execution, Deno Edge Function type-check, `supabase db status`, live RLS checks, and deployed headers: **not run** because `psql`, Deno, and Supabase CLI are unavailable and no isolated Supabase test credentials are configured.
- No live database, account, payment, refund, QR pickup, production configuration, or deployment action was performed.

## 9. Local migrations and deployment requirements

The repository currently contains local migrations `202612080001` through `202612080006`. Remote application status is unknown. Migrations `080001`–`080004` are existing local feature work and must be reviewed together with this audit’s `080005` and `080006` before pushing. In particular, review the payment-recovery, public workload/poll, and SaveFood changes; this audit did not apply them.

Before applying `080006`, check for duplicate active pending orders with this read-only query:

```sql
SELECT student_id, COUNT(*) AS pending_order_count
FROM public.orders
WHERE status = 'PENDING_PAYMENT'
  AND payment_status IN ('UNPAID', 'INITIATED', 'PENDING', 'FAILED')
GROUP BY student_id
HAVING COUNT(*) > 1;
```

If the query returns rows, review the orders and reservations manually. Do not delete or cancel them automatically. The migration contains the same guard and will stop rather than silently alter data.

After review and approval, use PowerShell to preview before applying. The following commands are instructions only; they were not run:

```powershell
Set-Location 'C:\Users\karti\OneDrive\Desktop\wagon1\web dev\smriti'
npx supabase link --project-ref <STAGING_OR_PRODUCTION_PROJECT_REF>
npx supabase db push --dry-run --remote
# Review every listed migration and confirm the linked target before any write.
npx supabase db push --remote
npx supabase functions deploy cashfree-webhook
npx supabase functions deploy cashfree-initiate
npx supabase functions deploy reconcile-payments
```

Do not run the apply/deploy lines until the target, migration list, duplicate-order preflight, and pending feature migrations are reviewed. Supabase documents the database dry-run and function deployment commands in its [CLI reference](https://supabase.com/docs/reference/cli/introduction).

## 10. Required provider settings

### Supabase Auth and API

- Set **Site URL** to the exact deployed Smriti HTTPS origin and allow only required exact redirect URLs, including `/student/profile` and `/auth/update-password`. The local config currently lists localhost development URLs; remote values were not inspected.
- For public production signup, enable email confirmation and configure an Auth CAPTCHA provider. If immediate unconfirmed student registration is kept for an isolated demo, record the email-ownership risk. Keep the database signup trigger student-only and staff creation Super Admin-only.
- Set minimum password length to at least eight characters, matching local config; verify remote setting. Preserve Auth rate limits and secure password change/recovery.
- Enable MFA for Super Admin accounts and decide whether administrative operations must require the stronger assurance level. No student MFA setting was changed.
- Keep Edge Function JWT verification disabled only for the Cashfree webhook and scheduled payment reconciler, which have their own handler-level signature/secret or Super Admin checks. Confirm deployed settings match reviewed `supabase/config.jsonc`.
- Configure least-privilege API exposure and confirm the `public` schema’s effective `CREATE` grants, RLS enablement, function ACLs, Storage policies, and Realtime publication on the remote project.

### Cashfree

- Configure the production webhook URL at `https://<supabase-project-ref>.supabase.co/functions/v1/cashfree-webhook` with the required payment success/failure/user-dropped and refund events.
- Store `CASHFREE_SECRET_KEY` and `CASHFREE_WEBHOOK_SECRET` only as Supabase Edge Function secrets. Prefer the dedicated webhook secret. Do not put them in Vercel frontend variables.
- Confirm production API mode, webhook signing secret, callback origin, amount/currency settings, and retry behavior in Cashfree Dashboard. No live webhook or payment was sent.

### Vercel

- The repository config sets `X-Content-Type-Options`, HSTS, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy: camera=(self)`. Confirm live response headers after a reviewed deployment.
- Configure only the public Supabase URL/anon key and Cashfree environment selector as frontend variables. Keep all secrets in Supabase Edge Function secrets.
- Test a report-only CSP against preview checkout, Supabase Auth/Realtime, public images, and QR camera use before considering enforcement.

## 11. Remaining risks and manual verification checklist

1. Confirm remote migration status and effective grants/RLS without applying changes. Review all local `202612080001`–`006` migrations before a database push.
2. Run the migration duplicate-pending-order preflight and resolve any returned rows manually.
3. On an isolated local or staging Supabase project, run `npm run test:rls` with synthetic accounts. It now requires explicit local/staging environment settings and mutation acknowledgement; do not point it at production.
4. Verify separate Student, Shopkeeper, Kitchen Staff, and Super Admin accounts against direct table/RPC/Edge Function requests, including cross-shop access, role change attempts, payment mutation attempts, and account deactivation.
5. Verify a student cannot create two concurrent pending orders and that a rejected duplicate request returns the existing order without reserving more stock.
6. Verify invalid/tampered/expired webhook signatures, duplicate signed events, mismatched amount/currency, and oversized body behavior on staging.
7. Verify QR expiry, wrong-shop, reused token, and simultaneous pickup behavior on staging.
8. Verify Supabase Auth confirmation, CAPTCHA, exact redirects, rate limits, Admin MFA, Vercel headers, and Cashfree webhook configuration in their dashboards.
9. Re-run dependency advisory scans from a network-enabled environment and monitor the advisory output before upgrading packages.

## 12. Changed files for this audit

- `SECURITY_AUDIT.md`
- `supabase/functions/_shared/http.mjs`
- `supabase/functions/cashfree-webhook/index.ts`
- `supabase/functions/cashfree-initiate/index.ts`
- `supabase/migrations/202612080004_savefood_surplus_offers.sql`
- `supabase/migrations/202612080005_revoke_trigger_function_execute.sql`
- `supabase/migrations/202612080006_one_active_checkout_per_student.sql`
- `tests/module5-orders-cashfree-unit.test.mjs`
- `tests/module5-orders-integration.test.mjs`
- `tests/module4-menu-integration.test.mjs`
- `tests/module6-qr-integration.test.mjs`
- `tests/rls-integration.test.mjs`
- `tests/module11-security-audit.test.mjs`
- `tests/support/supabaseMutationTarget.mjs`
- `package.json`
