import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { writeOwnData, written } from '../write-data';
import { applyProduction } from '../write-rules';
export default defineTool({
  name: 'record_production', title: 'Enregistrer une production',
  description: 'Ajoute une fabrication au calendrier de production du compte connecté (quantité en kg, ajoutée à celle déjà saisie ce jour-là pour la formule). Comme dans l’application, le stock n’est pas déduit à ce moment : la consommation théorique est renvoyée.',
  inputSchema: {
    date: z.string().describe('Jour de fabrication AAAA-MM-JJ.'),
    formula_id: z.string().min(1).max(100).describe('Identifiant de la formule, obtenu avec list_formulas.'),
    quantity_kg: z.number().describe('Quantité fabriquée en kg (400 pour 0,4 tonne).'),
    note: z.string().max(200).optional().describe('Remarque facultative.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async ({ date, formula_id, quantity_kg, note }, ctx) => {
    const result = await writeOwnData(ctx, doc => applyProduction(doc, { date, formulaId: formula_id, quantityKg: quantity_kg, note }));
    return written(`Production enregistrée : ${result.addedKg} kg de ${result.formulaName || result.formulaId} le ${result.date} (total du jour : ${result.dayTotalKg} kg). Stock non déduit.`, result);
  },
});
