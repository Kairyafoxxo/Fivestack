import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// The Supabase URL and anon key are public by design (row-level security
// protects the data). They are baked in at build time from repository
// secrets, and can also be pasted in Settings.
const CONFIG_KEY = "fs.supabase";

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export function getConfig(): SupabaseConfig | null {
  const saved = localStorage.getItem(CONFIG_KEY);
  if (saved) {
    try {
      const c = JSON.parse(saved);
      if (c.url && c.anonKey) return c;
    } catch {
      /* ignore */
    }
  }
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return url && anonKey ? { url, anonKey } : null;
}

export function setConfig(c: SupabaseConfig | null) {
  if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  else localStorage.removeItem(CONFIG_KEY);
  location.reload();
}

let client: SupabaseClient | null = null;
export function sb(): SupabaseClient | null {
  if (client) return client;
  const c = getConfig();
  if (!c) return null;
  client = createClient(c.url, c.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  return client;
}
