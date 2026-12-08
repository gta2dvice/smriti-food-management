-- Prevent parallel checkout requests from creating multiple active unpaid orders
-- for one student and holding more than one set of inventory reservations.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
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
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one active checkout per student while duplicate pending orders exist; review those orders before retrying this migration.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS orders_one_active_checkout_per_student
  ON public.orders (student_id)
  WHERE status = 'PENDING_PAYMENT'::public.order_status
    AND payment_status IN (
      'UNPAID'::public.payment_status,
      'INITIATED'::public.payment_status,
      'PENDING'::public.payment_status,
      'FAILED'::public.payment_status
    );
