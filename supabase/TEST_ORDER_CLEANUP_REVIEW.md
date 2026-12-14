# Test order cleanup review

This is a preparation document only. No Supabase records were changed, and this repository has no active read-only connection to the shared project's database. The preview query is `scripts/preview-test-order-cleanup.sql`; it returns no rows until explicit, already-reviewed order UUIDs are added to its empty allowlist.

## Classification and preview

Do not infer that an order is a test order from its age, student, canteen, amount, status, or a failed/expired QR. Match each candidate to the Cashfree environment and transaction record first. The local schema does not store a trusted sandbox/production discriminator on `orders` or `payments`; a Cashfree order/payment ID alone is not proof that a charge was a sandbox payment.

Run the preview from the Supabase SQL Editor in a read-only transaction. It reports order items, payment status and amount, whether provider IDs exist, webhook event count, refund rows, inventory reservations, QR state (without the signed credential/hash), pickup records, pickup-email queue rows, ratings, SaveFood sales, order-event counts, notifications, and order audit-log counts. It does not expose raw provider payloads or customer email addresses.

Populate the query's `ARRAY[]::uuid[]` only after candidate IDs are obtained from an authorized order list and individually matched to test provenance. Keep the result for review; do not paste provider payloads, credentials, or customer contact details into chat.

## Schema dependencies and cleanup hazards

- `order_items`, `order_events`, `qr_tokens`, `notifications`, `order_ratings`, and `surplus_offer_sales` cascade from an order in the checked-in migrations.
- `payments.order_id`, `refunds(payment_id, order_id)`, and `pickup_records.order_id` use restrictive foreign keys. These rows prevent deleting their order. Payment/refund ledger rows and any production payment evidence must be retained.
- `pickup_ticket_emails.order_id` also uses the default restrictive delete behavior. Its queue/audit rows need explicit review; do not delete or retry queued email work as part of a generic reset.
- `payment_webhook_events` and `audit_logs` have no order foreign key. Preserve them as financial/security history; a parent order delete will not remove them.
- `inventory_reservations` cascade from orders, but the checked-in migrations do not add a delete trigger that decrements `inventory.reserved_quantity`. A direct order delete with a `HELD` reservation could leave inventory counts inconsistent. Never delete an order with `HELD` reservations; use the existing authorized release/cancellation flow, then verify the reservation state and aggregate inventory before reconsidering it.
- A collected order (`pickup_records` present or QR already used) is not eligible for this cleanup.

## Approval-gated procedure

1. Review the preview rows and verify every candidate against the Cashfree sandbox/production records. Exclude any order with a genuine production payment, an unresolved payment/refund, a pickup record, or unverified provenance.
2. Take an encrypted backup/snapshot using the existing Supabase project's supported backup path. Confirm the backup is restorable before any approved cleanup.
3. After the exact order IDs and plan are approved, re-run the preview and assertions immediately before the transaction. Lock only the approved order rows and reject the transaction if the status or any dependency differs from the reviewed preview.
4. Release any eligible held reservations through the existing trusted workflow, never by deleting reservation rows or editing aggregate inventory directly. Verify all approved orders have no `HELD` reservations and that each affected item's `reserved_quantity` still equals its remaining held reservations.
5. Refuse deletion when payment/refund or pickup records exist. Preserve payment webhook and audit history. Handle any email queue references only according to the separately approved record list and after confirming no worker can claim them.
6. Delete only the exact approved test-only order IDs in one transaction. Let reviewed FK cascades handle dependent operational rows. Assert the target orders are absent and inventory aggregates remain consistent before commit; otherwise roll back.

The final destructive SQL is intentionally not prepared or executed yet: exact records, payment environment, reservation states, and queue states must be reviewed and approved first. This avoids guessing which visible historical orders are disposable.
