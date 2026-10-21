import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * False when the env vars are missing. The client below is then created with inert
 * placeholders purely so imports do not crash; the app shows a configuration error
 * screen and every data call returns a `not_configured` error instead of pretending to work.
 */
export const isSupabaseConfigured = Boolean(url && anonKey);

if (!isSupabaseConfigured && import.meta.env.MODE !== 'test') {
  console.error('[Vocalizor] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set. Copy .env.example to .env.local.');
}

export const supabase = createClient(url || 'https://placeholder.invalid', anonKey || 'placeholder-key');
