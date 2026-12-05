# Setup Guide — Connecting GitHub, Supabase & Vercel

Follow these steps whenever you are ready to connect external accounts. No paid subscriptions are needed during development (Modules 1–6).

---

## Step 1: Connect GitHub Repository

1. Create a new repository on GitHub (e.g. `smriti-food-management`), **without** initializing a README or `.gitignore` (this folder already has them).
2. From the project root, commit Module 1 and push `main` + `develop`:
   ```powershell
   git add .
   git commit -m "chore: Module 1 local foundation and Supabase schema migrations"
   git branch -M main
   git remote add origin https://github.com/<your-username>/smriti-food-management.git
   git push -u origin main
   git checkout -b develop
   git push -u origin develop
   ```

---

## Step 2: Create & Link `smriti-dev` Supabase Project (Free Tier)

1. Sign in to [Supabase](https://supabase.com) and create a project:
   - **Name:** `smriti-dev`
   - **Region:** Mumbai (`ap-south-1`)
   - **Plan:** Free (\$0)
2. From **Project Settings -> Data API / API Keys**, copy:
   - Project URL (`https://<project-ref>.supabase.co`)
   - `anon` public key
3. Create `frontend/.env.local` from `frontend/.env.example`:
   ```powershell
   Copy-Item frontend\.env.example frontend\.env.local
   ```
   Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (never add `service_role` here).
4. Link the CLI and push Module 1 migrations:
   ```powershell
   npx supabase login
   npx supabase link --project-ref <your-dev-project-ref>
   npx supabase db push
   ```
5. *(Optional for Dev)* Load the pilot shop & categories seed (`supabase/seed.sql`) via Supabase Dashboard SQL Editor or `psql` if installed.
6. Run `npm run dev`, open `http://localhost:5173`, and click **Test Live Supabase Connection**.

---

## Step 3: Connect Vercel Hosting (Hobby Tier During Development)

1. Sign in to [Vercel](https://vercel.com) with GitHub and click **Add New -> Project**.
2. Import your `smriti-food-management` GitHub repository.
3. Configure Build Settings:
   - **Framework Preset:** Vite
   - **Root Directory:** `frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Add Environment Variables for **Preview** (and later **Production** when `smriti-prod` is created):
   - `VITE_SUPABASE_URL` = your `smriti-dev` URL
   - `VITE_SUPABASE_ANON_KEY` = your `smriti-dev` anon key
   - `VITE_APP_ENV` = `preview`
   - `VITE_CASHFREE_ENV` = `sandbox`
5. Deploy. Every push to `develop` or a PR creates a Preview URL automatically; `frontend/vercel.json` handles SPA routing (`/setup`, `/dashboard`, etc.).

> **Reminder:** Keep Vercel on Hobby (\$0) during non-commercial development/testing only. Upgrade to Vercel Pro (\$20/mo) and Supabase Pro (\$25/mo) only when approving Phase 4 live campus launch.
