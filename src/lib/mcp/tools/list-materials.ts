import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { readOwnData } from '../read-data';
export default defineTool({
  name: 'list_materials', title: 'Lire les stocks de matières',
  description: 'Liste les matières du compte connecté avec stock en kg et prix courant en F CFA/kg ; aucune écriture.',
  inputSchema: { limit: z.number().int().min(1).max(100).default(50).describe('Nombre maximal de matières retournées.'), offset: z.number().int().min(0).max(10000).default(0).describe('Position de départ pour parcourir les matières.') },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ limit, offset }, ctx) => {
    const data = await readOwnData(ctx);
    const all = data.materials ?? [];
    const materials = all.slice(offset, offset + limit).map(m => ({ id: m.id, name: m.name, stockKg: m.stock ?? null, pricePerKg: m.unitPrice ?? null }));
    return { content: [{ type: 'text', text: JSON.stringify({ materials, total: all.length }) }], structuredContent: { materials, total: all.length } };
  },
});
