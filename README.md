# PO Prep – Product Owner interview preparation (EN/FR)

Static web app (vanilla JS) + Supabase (Google sign-in, per-user progress sync) + one Vercel function (`api/ai.js`) for AI feedback.

## Setup
1. **Supabase** – project `po-prep`; schema in `supabase/migrations/`. Auth > Providers > Google: enable and paste the Google OAuth client ID/secret.
   Auth > URL Configuration: set Site URL to the Vercel URL and add it (and `http://localhost:3000`) to Redirect URLs.
2. **Google Cloud** – OAuth client (Web). Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`.
3. **Vercel** – import this repo (no build step). Add env var `GEMINI_API_KEY` (Google AI Studio key) to enable AI feedback.

Guests can use everything except AI feedback; signed-in users get progress synced across devices.
