# NSOMEX Connect Web

Public responsive marketplace for NSOMEX Connect. This app is separate from `apps/mobile` and shares the existing Supabase backend.

## Local development

```bash
cd apps/web
cp .env.example .env.local
# Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local
npm install
npm run dev
```

## Production build

```bash
npm run build
```

## Vercel

Create a Vercel project connected to `brightedge-tech/nsomex-connect` with Root Directory set to `apps/web`. Framework preset: Vite. Build command: `npm run build`. Output directory: `dist`. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as environment variables. Use only the Supabase publishable/anon key in browser code; never add a service-role key.

The directory calls the existing `search_public_providers` RPC, which only returns publicly visible verified providers. Registration uses the same profile metadata fields as the mobile onboarding entry point. Provider verification and publication remain controlled by the existing Supabase moderation workflow and admin console.
