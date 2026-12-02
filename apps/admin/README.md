# NSOMEX Connect Admin

The admin console is a separate Vite application and uses the existing Supabase Auth project.

## Local development

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the project’s public client configuration.
3. Apply the Supabase migrations in `supabase/migrations` before opening the console.
4. Run `npm install`, then `npm run dev`.

The browser app only uses the Supabase publishable key. Never add a service-role key to a `VITE_` variable. Access is determined by the server-side admin role and permission checks.

Available scripts:

- `npm run dev` starts the local development server.
- `npm run lint` checks the TypeScript and React source.
- `npm run build` type-checks and creates the production bundle.
