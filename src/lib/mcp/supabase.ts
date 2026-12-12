import { createClient } from '@supabase/supabase-js';
import type { ToolContext } from '@lovable.dev/mcp-js';
import type { Database } from '@/integrations/supabase/types';

function runtimeEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> }; Deno?: { env?: { get?: (key: string) => string | undefined } } };
  return runtime.Deno?.env?.get?.(name) ?? runtime.process?.env?.[name];
}
function configuredEnv(names: string[]): string | undefined {
  for (const name of names) { const value = runtimeEnv(name)?.trim(); if (value) return value; }
  return undefined;
}
function publishableKey(): string {
  const direct = configuredEnv(['SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY']);
  if (direct) return direct;
  try {
    const keys: unknown = JSON.parse(runtimeEnv('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
    if (keys && typeof keys === 'object' && !Array.isArray(keys)) {
      const values = keys as Record<string, unknown>;
      const key = [values['default'], ...Object.values(values)].find((v): v is string => typeof v === 'string' && v.trim().startsWith('sb_publishable_'));
      if (key) return key.trim();
    }
  } catch { /* Fall through to legacy public configuration. */ }
  const legacy = configuredEnv(['SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY']);
  if (!legacy) throw new Error('Configuration de connexion indisponible.');
  return legacy;
}
export function supabaseForUser(ctx: ToolContext) {
  const token = ctx.getToken();
  if (!ctx.isAuthenticated() || !token || !ctx.getUserId()) throw new Error('Connexion OAuth requise.');
  const url = configuredEnv(['SUPABASE_URL', 'VITE_SUPABASE_URL']);
  if (!url) throw new Error('Configuration de connexion indisponible.');
  const key = publishableKey();
  return createClient<Database>(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` }, fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get('Authorization') === `Bearer ${key}` && key.startsWith('sb_')) headers.delete('Authorization');
      headers.set('apikey', key);
      return fetch(input, { ...init, headers });
    } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
