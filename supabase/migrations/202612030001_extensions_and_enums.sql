-- Module 1 Migration 0001: Extensions and Domain Enums
-- Target: Supabase PostgreSQL 17

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- User roles across the platform
CREATE TYPE public.user_role AS ENUM (
  'SUPER_ADMIN',
  'SHOPKEEPER',
  'KITCHEN_STAFF',
  'STUDENT'
);

-- Supported UI languages
CREATE TYPE public.app_language AS ENUM (
  'en',
  'hi'
);

-- Authoritative order lifecycle statuses
CREATE TYPE public.order_status AS ENUM (
  'PENDING_PAYMENT',
  'NEW',
  'PREPARING',
  'READY_FOR_PICKUP',
  'COMPLETED',
  'REJECTED',
  'CANCELLED'
);

-- Payment statuses kept independent from order fulfillment status
CREATE TYPE public.payment_status AS ENUM (
  'UNPAID',
  'INITIATED',
  'PENDING',
  'PAID',
  'FAILED',
  'REFUND_ELIGIBLE',
  'REFUND_PENDING',
  'REFUNDED'
);

-- Single-use cryptographic pickup QR lifecycle
CREATE TYPE public.qr_token_status AS ENUM (
  'ACTIVE',
  'USED',
  'REVOKED',
  'EXPIRED'
);

-- Inventory reservation lifecycle for concurrent checkout safety
CREATE TYPE public.reservation_status AS ENUM (
  'HELD',
  'COMMITTED',
  'RELEASED'
);

-- Cashfree refund tracking lifecycle
CREATE TYPE public.refund_status AS ENUM (
  'PENDING_INITIATION',
  'PROCESSING',
  'SUCCESS',
  'FAILED'
);
