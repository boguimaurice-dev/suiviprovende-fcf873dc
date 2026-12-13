import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { newId, today, writeOwnData, written } from '../write-data';
import { applyStockAdjustment } from '../write-rules';
export default defineTool({
  name: 'adjust_stock', title: 'Enregistrer une entrée ou une sortie de stock',
  description: 'Ajoute (valeur positive) ou retire (valeur négative) des kg au stock d’une matière du compte connecté, avec un motif, et l’inscrit dans l’historique des mouvements. Une sortie qui rendrait le stock négatif est refusée.',
  inputSchema: {
    material_id: z.string().min(1).max(100).describe('Identifiant de la matière, obtenu avec list_materials.'),
    delta_kg: z.number().describe('Variation en kg : positive pour une entrée, négative pour une sortie.'),
    reason: z.string().max(200).describe('Motif obligatoire : livraison, perte, casse, inventaire…'),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  handler: async ({ material_id, delta_kg, reason }, ctx) => {
    const result = await writeOwnData(ctx, doc => applyStockAdjustment(doc, { materialId: material_id, deltaKg: delta_kg, reason }, today(), newId()));
    return written(`Stock de ${result.materialName} : ${result.stockBeforeKg} kg → ${result.stockAfterKg} kg (${result.deltaKg > 0 ? '+' : ''}${result.deltaKg} kg).`, result);
  },
});
