import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { readOwnData } from '../read-data';
export default defineTool({
  name: 'list_formulas', title: 'Lire les formules de production',
  description: 'Liste les formules du compte connecté et leurs ingrédients en kg par tonne ; aucune écriture.',
  inputSchema: { limit: z.number().int().min(1).max(100).default(50).describe('Nombre maximal de formules.'), offset: z.number().int().min(0).max(10000).default(0).describe('Position de départ.') },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ limit, offset }, ctx) => {
    const data = await readOwnData(ctx);
    const all = data.formulas ?? [];
    const formulas = all.slice(offset, offset + limit).map(f => ({ id: f.id, name: f.name, ingredients: Object.entries(f.mix ?? {}).map(([materialId, kgPerTonne]) => ({ materialId, kgPerTonne })) }));
    return { content: [{ type: 'text', text: JSON.stringify({ formulas, total: all.length }) }], structuredContent: { formulas, total: all.length } };
  },
});
