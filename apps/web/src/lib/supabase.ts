import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabaseConfigMissing = !url || !key;
export const supabase = supabaseConfigMissing ? null : createClient(url!, key!, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
});

export function requireSupabase() {
  if (!supabase) throw new Error('The website is not connected yet. Add the Supabase environment variables in Vercel.');
  return supabase;
}
