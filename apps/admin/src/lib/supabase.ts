import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabaseConfigMissing = !supabaseUrl || !supabasePublishableKey;

export const supabase = supabaseConfigMissing
  ? null
  : createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });

export function requireSupabase() {
  if (!supabase) {
    throw new Error(
      'Configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to connect the admin console.',
    );
  }
  return supabase;
}

export async function rpc<T>(
  name: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await requireSupabase().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
