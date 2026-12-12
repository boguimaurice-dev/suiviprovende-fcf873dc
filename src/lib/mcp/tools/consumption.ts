import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { buildChartPayload } from '@/pda-agent/logic/pda-core';
import { readOwnData } from '../read-data';
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => { const d = new Date(v + 'T00:00:00Z'); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Date invalide.');
export default defineTool({
  name: 'analyze_consumption', title: 'Analyser la consommation',
  description: 'Calcule les consommations issues du calendrier de production et leur valeur aux prix actuels, sans compter les mouvements de stock.',
  inputSchema: { from: date.describe('Début inclus AAAA-MM-JJ.'), to: date.describe('Fin incluse AAAA-MM-JJ, au maximum 366 jours après le début.'), grouping: z.enum(['day', 'week', 'month']).default('month').describe('Regroupement quotidien, hebdomadaire ou mensuel.') },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ from, to, grouping }, ctx) => {
    const days = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (days < 0 || days > 366) throw new Error('Choisissez une période ordonnée de 366 jours maximum.');
    const result = buildChartPayload(await readOwnData(ctx), from, to, grouping);
    const materials = result.materials.map(m => ({ id: m.id, name: m.name, kg: m.kg, value: m.value, priced: m.priced }));
    const summary = { from, to, kg: result.kg, estimatedValue: result.value, missingPrices: materials.filter(m => !m.priced).map(m => m.name), materials };
    return { content: [{ type: 'text', text: JSON.stringify(summary) }], structuredContent: summary };
  },
});
