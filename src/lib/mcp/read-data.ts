import type { ToolContext } from '@lovable.dev/mcp-js';
import { supabaseForUser } from './supabase';
import { toPdaData } from '@/pda-agent/logic/pda-core';
export async function readOwnData(ctx: ToolContext) {
  const client = supabaseForUser(ctx);
  const userId = ctx.getUserId();
  if (!userId) throw new Error('Connexion OAuth requise.');
  const { data, error } = await client.from('app_data').select('data').eq('user_id', userId).abortSignal(ctx.signal).maybeSingle();
  if (error) throw new Error('Impossible de lire vos données. Réessayez.');
  return toPdaData(data?.data ?? null);
}
