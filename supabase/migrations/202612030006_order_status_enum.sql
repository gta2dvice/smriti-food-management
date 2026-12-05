-- Module 5 Migration 0006: Add ACCEPTED state to order_status enum
-- Must commit separately before functions/policies in 0007 reference 'ACCEPTED'.

ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'ACCEPTED' AFTER 'NEW';
