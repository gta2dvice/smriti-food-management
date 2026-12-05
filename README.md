# Smriti — Campus Food Management System

Production-oriented digital food ordering, shopkeeper operations, Cashfree payments, and single-use QR pickup platform built on **React + Vite + Tailwind CSS**, **Vercel**, and **Supabase** (PostgreSQL, Auth, Realtime, Storage, Edge Functions).

## Repository Structure

```text
smriti/
├── frontend/               # React + Vite + Tailwind web application (Vercel root)
├── supabase/
│   ├── config.jsonc        # Supabase CLI project configuration
│   ├── migrations/         # Ordered PostgreSQL schema, triggers, and constraints
│   └── seed.sql            # Development-only pilot shop & counter seed
├── tests/                  # Automated structural & contract checks
├── .env.example            # Placeholder env vars (never commit real .env files)
└── package.json            # Root scripts
```

## Module 1 Status

- **Implemented:** Monorepo structure, Git/Vercel SPA config, Supabase CLI structure + core schema migrations (`0001`–`0003`) + dev seed, React + Vite + Tailwind app shell with live Supabase configuration check and setup guide when credentials are not yet configured.
- **Pending Modules:** Module 2 (Auth, RBAC, RLS policies), Module 3 (EN/HI i18n & onboarding), Module 4 (Menu & availability), Module 5 (Orders, Cashfree & Realtime), Module 6 (Atomic QR pickup).

## Local Development (Before Connecting Supabase)

```bash
npm --prefix frontend install
npm run dev
```

When `frontend/.env.local` is not configured yet, the app opens a **Local Setup & Configuration Status** screen showing which variables are missing without using fake production data.

## Connecting GitHub, Supabase & Vercel Later

See [SETUP_GUIDE.md](SETUP_GUIDE.md) for exact step-by-step instructions for:
1. Pushing this repository to GitHub (`main` + `develop` branches).
2. Creating the `smriti-dev` Supabase project (`ap-south-1`), linking with `npx supabase link`, and pushing migrations with `npx supabase db push`.
3. Connecting Vercel (Hobby tier during dev/testing) to GitHub with Root Directory set to `frontend`.
