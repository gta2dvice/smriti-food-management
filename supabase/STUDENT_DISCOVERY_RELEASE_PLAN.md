# Student Discovery Feature Release Plan

The local migration `202612140003_student_discovery_features.sql` supports student favourites, Popular on Campus, and historical traffic insights. It depends only on the existing `users`, `food_items`, `orders`, `order_items`, `payments`, `refunds`, `shops`, role helpers, and existing order/payment enums. It does not install extensions or change payment, inventory, QR, authentication, or email behavior.

## Remote release checks

Run from the repository root in PowerShell, after authenticating the Supabase CLI:

```powershell
npx supabase@latest migration list --project-ref mhschrwrpeoagvllmkot
npx supabase@latest db push --project-ref mhschrwrpeoagvllmkot --dry-run
```

Review the complete dry-run output. Stop if there is a remote version conflict, any pending migration besides the reviewed student discovery migration, or any dependency not already applied. Do not use `--include-all` to bypass discrepancies. Apply only after separate approval and only if the dry run confirms the deployment is scoped as reviewed:

```powershell
npx supabase@latest db push --project-ref mhschrwrpeoagvllmkot
```

`db push` applies every pending local migration, so the dry run must show that no unrelated pending migration will be included. No database change has been applied by preparing this plan.

## Data quality before enabling analytics

Popularity counts only paid, server-verified, completed/collected orders in the previous seven days, excludes successful refunds, and requires at least five orders and ten collected units for an item. Historical traffic uses the same payment/refund criteria over 12 weeks; it requires at least 20 eligible orders, three observed weeks, and at least three observed weeks per 30-minute Asia/Kolkata bucket.

Known test or invalid orders are excluded through the Super Admin-only `student_feature_excluded_orders` table. Before exposing either aggregate in a shared environment, the Super Admin must identify and enter known test order IDs with a short reason. The application does not guess which historical orders were tests. Until the migration and exclusions are in place, the UI hides Popular on Campus and reports historical traffic unavailable or insufficient; it does not substitute sample data.

## Reused infrastructure

- Food-ready notices use the existing owner-scoped `notifications` table, RLS, Realtime publication, and authoritative `ORDER_READY` inserts from the existing ready-status database functions.
- Browser alerts use the browser Notification API only after a student explicitly opts in. Without an existing service worker and push subscription service, system alerts require Smriti to remain open; the in-app notification remains available.
- Reorder availability and current price are refreshed from the existing public menu RPC. Exact inventory availability continues to be validated by the existing server-side order/reservation path at checkout; no stock counts are exposed to students.
