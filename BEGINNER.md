# LegalAssist AI — Beginner Setup & Deployment Guide

Welcome! This guide explains in plain English how to run **LegalAssist AI** locally, connect your own Supabase database and Google Gemini API key, and deploy it to production. **You never need to paste secret keys into chat or commit them to Git.**

---

## Architecture Note (Honest Snapshot)

This workspace runs as a **single full-stack TypeScript project** with `package.json` at the root:
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 + PDF.js canvas viewer with text/region highlighting.
- **Backend**: Express TypeScript server (`server.ts`) serving `/api/*` routes and the built frontend on port `3000`.
- **Database & Auth**: Supabase Auth, PostgreSQL with `pgvector`, and private Storage buckets (defined in `SETUP.sql`).
- **AI Engine**: Official `@google/genai` SDK (Interactions API + `gemini-embedding-2` + `gemini-3.5-transcribe`), running strictly on the server.
- **Zero-key preview mode**: If Supabase variables are not set yet, the app boots safely into an isolated **Local Sandbox Workspace** so you can explore the sample Indian commercial dispute case, test uploads, run local search, generate exports, and inspect citations immediately.

---

## Step 1: Set Up Supabase (Free Tier Works)

1. Go to [supabase.com](https://supabase.com) and create a new project. Choose a region near India (such as **Mumbai / ap-south-1**) for faster responses.
2. Open **SQL Editor → New query** in your Supabase Dashboard.
3. Open `SETUP.sql` from this project, copy the entire file, paste it into the SQL Editor, and click **Run**.
   - This creates all tables, enables `pgvector`, adds full-text search indexes, configures strict Row-Level Security (RLS) policies, and creates two **private** storage buckets: `legal-documents` and `legal-exports`.
4. Configure **Authentication → URL Configuration**:
   - Set **Site URL** to your live deployed URL (e.g., `https://your-app.vercel.app`) or `http://localhost:3000` for local testing.
   - Add Redirect URLs: `https://your-app.vercel.app/**` and `http://localhost:3000/**`.
5. Under **Authentication → Providers → Email**, keep **Confirm email** enabled for production.
6. Grab these three values from **Project Settings → API**:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **Anon / Publishable Key** → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - **Service Role / Secret Key** → `SUPABASE_SECRET_KEY` *(Keep this strictly server-side!)*

---

## Step 2: Get Your Gemini API Key

1. Open [Google AI Studio](https://aistudio.google.com/apikey) and create an API key.
2. Store it as `GEMINI_API_KEY` on your server (never in browser code or Git).
3. In **LegalAssist AI → Settings**, click **Test Connection** to verify the selected model (`gemini-helium` by default) and discover available models.

> **Important about quotas & paid models:**
> - `gemini-helium` and `gemini-3.5-flash-lite` work great for everyday legal analysis, OCR review, and student explanations.
> - Deeper reasoning models (`gemini-4-neon`, `gemini-4-carbon`) require a billing-enabled (paid) Gemini API key. If you hit a `429 RESOURCE_EXHAUSTED` quota error, either switch back to `gemini-helium` in Settings or upgrade your billing plan in Google AI Studio.
> - If Gemini is temporarily unavailable, the app **explicitly displays the error** and lets you use **Local Evidence Search** separately so you are never blocked from reading your own documents.

---

## Step 3: Configure the Exact 4 Environment Variables

Copy `.env.example` to `.env` (for local runs) or add these exact four variables in **Vercel → Project Settings → Environment Variables** in this order:

| Order | Variable Name | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| 1 | `NEXT_PUBLIC_SUPABASE_URL` | Public | Your Supabase project URL |
| 2 | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public | Your Supabase publishable/anon key |
| 3 | `SUPABASE_SECRET_KEY` | **Server-only** | Privileged server key for admin jobs & signed links |
| 4 | `GEMINI_API_KEY` | **Server-only** | Google Gemini API key for `@google/genai` |

Never commit `.env`, `.env.local`, or `.data/` to Git (they are already ignored in `.gitignore`).

---

## Step 4: Run Locally & Verify Without Live Keys

```bash
npm install
npm run build
npm run lint
npm start
```

Open `http://localhost:3000`. Even with zero live keys configured:
- Register an account, sign in, or click **Open Sample Case** to explore *Mehta Precision Components Pvt. Ltd. v. Deccan Logistics LLP* (a fictional Indian commercial dispute containing deliberate contradictions between the main agreement, unsigned addendum, amendment letter, and legal notices).
- Upload PDF, DOCX, TXT, Markdown, CSV/XLSX spreadsheets, images, pasted text, or audio/video files.
- Test Local Evidence Search, citation verification, PDF/DOCX exports, website import (with private-network SSRF protection), and version comparison.

---

## Step 5: Deploy (Manual — Nothing Deploys Automatically)

1. Push this repository to GitHub (double-check `git status` confirms no `.env` or `.data/` files are tracked).
2. Import the repository into your host (Vercel, Cloud Run, or any Node.js 22 host).
   - **Build Command**: `npm run build`
   - **Start Command**: `npm start`
   - **Port**: `3000` (or `process.env.PORT`)
3. Add the 4 environment variables above in your host's dashboard.
4. Set your Supabase **Site URL** to the final production URL so email confirmation and password reset links redirect cleanly.

> **Note on Vercel Serverless & Background Jobs:**
> For long document OCR/indexing jobs in production, call `POST /api/jobs/run` on a schedule (e.g., Vercel Cron every minute) or trigger it from your admin runner. The `ingestion_jobs` table in `SETUP.sql` stores bounded batch cursors, attempt counts, `next_run_at` backoff timestamps, and errors so jobs are safely resumable across server restarts.

---

## Troubleshooting

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| "Database mode: Local Sandbox" in Settings | Supabase variables are not set | Add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`, then restart. |
| "Gemini unavailable (key not configured)" | `GEMINI_API_KEY` is missing | Add `GEMINI_API_KEY` in your host's Secrets / Environment Variables panel and test in **Settings**. |
| `429 RESOURCE_EXHAUSTED` from Gemini | Rate limit or paid model on free key | Switch to `gemini-helium` in **Settings**, wait a minute, or enable billing on your Gemini API key. |
| Email confirmation link opens wrong URL | Supabase Site URL mismatch | Update **Supabase Auth → URL Configuration → Site URL** to match your exact live app URL. |
| Website import says "Blocked private or restricted address" | Built-in safety rule preventing internal network access | Only import public `http://` or `https://` web pages or sitemaps. |
| Citation marked "Region precision unavailable" | Scanned image or plain text without PDF text coordinates | Normal for plain text/transcripts; LegalAssist still links to the exact excerpt and page number. |

---

## Final Pre-Launch Checklist

- [ ] Ran `SETUP.sql` in Supabase SQL Editor with zero errors
- [ ] Verified `legal-documents` and `legal-exports` buckets are marked **Private**
- [ ] Configured the exact 4 environment variables in hosting dashboard
- [ ] Confirmed `SUPABASE_SECRET_KEY` and `GEMINI_API_KEY` are never exposed to the browser
- [ ] Updated Supabase **Site URL** and redirect URLs for email confirmations & password resets
- [ ] Clicked **Test Connection** in **Settings** and verified Gemini responded
- [ ] Confirmed two separate test user accounts cannot access each other's cases, searches, history, previews, citations, or exports
- [ ] Kept `.env` and `.data/` out of Git
