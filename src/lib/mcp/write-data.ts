import { ToolError, type ToolContext } from '@lovable.dev/mcp-js';
import { supabaseForUser } from './supabase';
import { RuleError, type Doc } from './write-rules';

// Écrit dans les données du compte connecté uniquement (identité OAuth + RLS).
// La mise à jour n'est acceptée que si les données n'ont pas changé depuis la lecture,
// sinon on relit et on recommence : aucune écriture concurrente n'est écrasée.
export async function writeOwnData<T>(ctx: ToolContext, change: (doc: Doc) => { doc: Doc; result: T }): Promise<T> {
  const client = supabaseForUser(ctx);
  const userId = ctx.getUserId();
  if (!userId) throw new ToolError('Connexion OAuth requise.');
  let unchangedRefusal = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: row, error } = await client.from('app_data').select('data, updated_at').eq('user_id', userId).abortSignal(ctx.signal).maybeSingle();
    if (error) throw new ToolError('Impossible de lire vos données. Réessayez.');
    if (!row || !row.data || typeof row.data !== 'object' || Array.isArray(row.data)) throw new ToolError('Ce compte ne contient pas encore de données. Créez d’abord vos matières et formules dans l’application.');
    let next: { doc: Doc; result: T };
    try { next = change(row.data as Doc); } catch (e) {
      if (e instanceof RuleError) throw new ToolError(e.message);
      throw e;
    }
    const { data: saved, error: saveError } = await client.from('app_data').update({ data: next.doc as never }).eq('user_id', userId).eq('updated_at', row.updated_at).abortSignal(ctx.signal).select('updated_at');
    if (saveError) throw new ToolError(/row-level security|policy/i.test(saveError.message) ? 'Écriture refusée : l’abonnement du compte est suspendu.' : 'Enregistrement impossible pour le moment. Rien n’a été modifié.');
    if (saved?.length) return next.result;
    // Aucune ligne modifiée : données changées entre-temps (on recommence) ou écriture non autorisée.
    const { data: again } = await client.from('app_data').select('updated_at').eq('user_id', userId).abortSignal(ctx.signal).maybeSingle();
    if (again?.updated_at === row.updated_at) { unchangedRefusal = true; break; }
  }
  throw new ToolError(unchangedRefusal ? 'Écriture refusée : l’abonnement du compte est suspendu. Rien n’a été modifié.' : 'Vos données sont modifiées en ce moment par ailleurs. Rien n’a été modifié, réessayez.');
}

export const today = () => new Date().toISOString().slice(0, 10);
export const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10);
export function written<T extends Record<string, unknown>>(message: string, result: T) {
  const payload = { written: true, message, ...result };
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], structuredContent: payload };
}
