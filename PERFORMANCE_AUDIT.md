# Smriti Performance and Reliability Audit

Date: 2026-12-09

## Summary

The public page previously included student and shopkeeper page code in its eagerly loaded application entry. QuickBreak also treated an unavailable live queue estimate as a reason to hide every item, even when an item had a configured preparation time. Budget Mode mixed single-item and pair suggestions into one short ranked list, which could hide affordable items and did not explain the effect of the existing cart total.

Those frontend issues are fixed. The configured public workload RPC and its anonymous execution grant are present in the local migration, and the frontend calls the matching no-argument RPC. The remote Supabase host could not be resolved from this environment, so the remote migration state and live RPC response could not be verified. No remote migration or deployment was performed.

## Findings and fixes

### Initial JavaScript loading

**Finding:** `App.jsx` statically imported page exports from the large student and shopkeeper page modules. This put portal code in the shared entry even when a visitor opened `/`. The Cashfree SDK was also a static import from the order service.

**Fix:** Student, shopkeeper, and admin route components now load through `React.lazy`. The QR scanner remains isolated to its route, and Cashfree is imported only when checkout initializes it. A translated error boundary allows a failed route chunk to be retried.

**Measured production entry asset:**

| Build | Entry JavaScript | Gzip | Change |
|---|---:|---:|---:|
| Before | 849,385 B | 241,830 B | — |
| After integrating the newer `origin/main` commits | 721,190 B | 208,770 B | −128,195 B (−15.1%) / −33,060 B gzip (−13.7%) |

These figures describe the shared `index` asset, not all JavaScript needed by a route. The student page chunk is 92,430 B / 25,130 B gzip and the shopkeeper QR scanner is 346,400 B / 103,370 B gzip; both are route-loaded. The build still warns that the shared entry is over Vite's 500 kB uncompressed chunk threshold. The after value includes the nine newer upstream commits fetched during the push, so the before/after comparison is not an isolated benchmark of this change alone.

### Food images

**Finding:** The 20 local JPEG food images are already compact: 21,872–74,292 B each, 1,045,077 B total. The shopkeeper upload path accepted files up to 2 MiB and uploaded original dimensions without an explicit immutable cache policy, so large future menu uploads could be much heavier than the bundled fallbacks.

**Fix:** Large or oversized shopkeeper uploads are now resized to a maximum 960 px edge and encoded as WebP when supported and when the result is smaller. Uploads use a one-year cache policy; object paths are UUID-based. Menu images retain lazy loading, asynchronous decoding, fixed dimensions and graceful fallbacks. The small above-the-fold welcome image is prioritized.

**Image size before/after:** The existing local JPEG assets were not converted, so their measured aggregate remains 1,045,077 B. No live Supabase Storage images could be fetched in this environment to measure their current size or compare upload results. No image quality or transfer reduction is claimed for those existing remote assets. `frontend/public/images/menu/IMAGE-CREDITS.md` remains the credit record.

### Menu and public data requests

**Finding:** Public menu, workload, surplus offer and food poll fetches were made independently and had no shared in-flight protection or suitable public-data cache. A background menu refresh could also replace a previously rendered menu with an error/blank state.

**Fix:** Public menu, workload, and surplus offer reads now deduplicate in-flight calls and use short in-memory caches (15 s, 10 s, and 15 s respectively). Public food-poll reads deduplicate concurrent calls without caching user-specific vote fields. Failures can retain last-good public results and show a stale-data state. Initial resources continue to load independently; menu polling is 120 s, workload polling 45 s, and polls/offers poll every 90 s. These are source-level intervals, not observed Network-panel counts.

The public menu continues to call `get_public_menu`; it does not fall back to direct anonymous table reads. The first render starts menu, workload, food-poll, and surplus-offer reads independently. Exact requests, bytes, duplicate counts, and response times were not captured in DevTools.

### Live workload

**Local verification:** `supabase/migrations/202612080002_campus_intelligence_basics.sql` defines `public.get_public_shop_workload()` as a read-only `SECURITY DEFINER` function with a fixed search path, revokes the default public grant, and grants execution only to `anon` and `authenticated`. It returns active-shop aggregates, not order IDs or customer fields. The SQL treats zero active preparation orders as a valid result with a zero-minute estimate. Paid orders are included only in the eligible active states.

**Remote verification:** The frontend environment has a Supabase URL and publishable anon key configured, and it calls the RPC with no arguments, matching the SQL signature. A read-only RPC check failed before reaching Supabase with `HttpRequestException: No such host is known` for the configured Supabase host. DNS/network access is unavailable from this environment; therefore this does not prove that the function is absent or that the migration is pending. Remote grants, response shape, and actual workload data remain unverified.

The SQL can legitimately mark an estimate unavailable when paid preparation orders exist but the shop has no configured capacity estimate and insufficient completed preparation history, or when an active order contains an item without prep data. QuickBreak no longer hides configured dish estimates in that case; it labels them as dish-preparation-only and states that live waiting time is unavailable. Items without a valid configured estimate remain excluded from time-filtered suggestions rather than receiving invented estimates.

### QuickBreak and Budget Mode

**QuickBreak root cause:** `getPreparationEstimate()` returned `null` unless the optional live workload reported `estimate_available: true`. That made every time-filtered recommendation fail when the workload request failed or the shop had no live estimate, even if the food item had a preparation-time value.

**Fix:** Configured food preparation time is now a clearly labelled fallback when live workload data is unavailable. Live queue time is only added when valid. Missing preparation data still produces an honest unavailable state. Recommendations use already-loaded menu data and memoized local calculations.

**Budget root cause:** Single-item suggestions and pairs were combined, ranked together, then truncated to eight. A popular set of pairs could crowd out affordable individual items. The calculation also used the remaining cart budget for singles, which could leave no choices when the cart had already reached the selected budget.

**Fix:** Every available item at or below the selected item budget is listed separately, including an item priced exactly at the budget. Up to eight useful two-item combinations are shown separately and are constrained by the remaining cart budget. Combined time and budget filters continue to apply together, and the UI states the distinction. Pair generation remains bounded to at most 80 candidates (3,160 pairs before ranking).

### Buttons and interaction responsiveness

Source inspection found local menu filters and recommendation calculations are synchronous/local, and the primary button handlers use explicit button types. No specific broken click handler or permanent disabled-state cause could be established from source. A real browser interaction pass was not possible, so the reported repeated-click issue is not marked resolved by observation. Existing loading/duplicate-submission guards were retained.

## Performance measurements

| Metric | Before | After | Evidence |
|---|---:|---:|---|
| Shared entry JavaScript, uncompressed | 849,385 B | 706,090 B | Production Vite builds |
| Shared entry JavaScript, gzip | 241,830 B | 205,530 B | Production Vite builds |
| Local food image files | 1,045,077 B | 1,045,077 B | Existing 20 JPEG files; not rewritten |
| LCP / INP / CLS | Not captured | Not captured | Browser performance tooling unavailable |
| JavaScript execution time | Not captured | Not captured | No browser profiler trace |
| Network request count / waterfall | Not captured | Not captured | No usable DevTools Network export |
| Supabase API latency | Not captured | Not captured | Configured host did not resolve |
| Image download duration / remote image bytes | Not captured | Not captured | No live remote image access |
| Tested screen widths (320–1440 px) | Not captured | Not captured | Browser viewport testing unavailable |

No claim is made that Core Web Vitals targets or mobile throttling targets have been met. DevTools, Lighthouse, CPU/network throttling, and an interactable browser session were unavailable. The production build completed; HTTP route smoke testing was also blocked by local socket access restrictions.

## Routes and security

- `/`: public menu loads without waiting for profile resolution; protected return-path handling remains in place.
- `/shopkeeper` and child routes: shopkeeper modules are lazy-loaded and existing authorization guards remain unchanged.
- `/admin` and child routes: admin modules are lazy-loaded and existing Super Admin authorization remains unchanged.
- No database schema, RLS policy, Edge Function, payment, inventory, order, or QR implementation was changed.
- `SECURITY_AUDIT.md` was not modified.

## Required migrations and deployments

No new migration or Edge Function deployment is required by these frontend changes. Whether the existing workload migration is applied remotely is unknown. If Supabase becomes reachable, first compare the linked project's migration history:

```powershell
supabase link --project-ref <project-ref-from-VITE_SUPABASE_URL>
supabase migration list --linked
```

The relevant local migration is `supabase/migrations/202612080002_campus_intelligence_basics.sql`. If it is pending, review every pending migration before running `supabase db push --linked`; that command applies all pending local migrations, not only this one. No command above was run against the remote project.

After review, build and deploy the frontend using the existing Vercel project workflow:

```powershell
npm ci --prefix frontend
npm run build
npx vercel --prod
```

No deployment was performed.

## Files changed

- `frontend/index.html` — non-blocking font stylesheet loading.
- `frontend/src/App.jsx` — lazy route chunks and chunk-load recovery UI.
- `frontend/src/i18n/locales/en/common.json`, `frontend/src/i18n/locales/hi/common.json` — lazy-route recovery translations.
- `frontend/src/i18n/locales/en/student.json`, `frontend/src/i18n/locales/hi/student.json` — workload, menu refresh, recommendation and concise Orders labels.
- `frontend/src/lib/studentRecommendations.js`, `frontend/src/lib/studentRecommendations.test.mjs` — resilient QuickBreak and separated budget suggestions with tests.
- `frontend/src/lib/foodImageOptimizer.js`, `frontend/src/lib/foodImageOptimizer.test.mjs` — upload image optimization and tests.
- `frontend/src/pages/student/StudentPages.jsx` — independent loading, stale menu state, polling intervals, labels and image sizing/priority.
- `frontend/src/services/menuService.js` — public read deduplication/cache and optimized cached image uploads.
- `frontend/src/services/orderService.js` — defer Cashfree SDK loading until checkout.
- `frontend/vercel.json` — static menu image caching headers.
- `PERFORMANCE_AUDIT.md` — this audit.

## Verification

- `npm run build`: passed after integrating current `origin/main` (Vite 6.4.6, 213 modules); still reports the shared entry over 500 kB.
- `npm run lint`: passed.
- `npm test`: passed, 84/84 tests, including payment, QR, role, security audit, order, and new recommendation tests.
- `npm run test:frontend`: passed, 77/77 tests, including EN/HI translation parity and new image/recommendation tests.
- `git diff --check`: passed (Git only reports the repository's LF-to-CRLF normalization notices).
- Public workload RPC: attempted with configured anon credentials; blocked by DNS resolution before the request reached Supabase. No credentials were printed or logged.
- Visual/responsive/browser interaction checks: not verified in this environment.

## 2026-12-11 verification addendum

The following replaces the older test counts above for the current worktree. `npm test` passed **91/91** and `npm run test:frontend` passed **78/78**. Both suites still cover the current QuickBreak and Budget Mode behavior, food poll access, student recommendation logic, language parity, payment return/order handling, staff role separation, and shopkeeper operations. `npm run lint` passed. The current production build passed with Vite 6.4.6 and 213 modules; its shared JavaScript entry is **721.99 kB (208.95 kB gzip)** and continues to exceed Vite’s 500 kB warning threshold. The QR scanner remains its own route chunk.

The current security/recovery patch does not alter the existing menu image optimization, QuickBreak, Budget Mode, food poll, low-stock UI, or pickup-email sender. Static tests continue to cover campus intelligence and paid-order handling. No live email send or real-time browser/responsive check was run. `npm run test:rls` completed with all **4 live integration tests skipped** because isolated Supabase credentials and explicit target acknowledgement were not configured.

The payment recovery migration and provider behavior still need an isolated PostgreSQL/Supabase rehearsal and Cashfree sandbox verification. The local environment could not run `psql`, Supabase CLI or Deno; no new migration was applied. See [SECURITY_AUDIT.md](SECURITY_AUDIT.md) and [DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md) for the release hold and reviewed PowerShell commands. No deployment or push was performed.
