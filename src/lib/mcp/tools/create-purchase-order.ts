import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { newId, today, writeOwnData, written } from '../write-data';
import { applyPurchaseOrder } from '../write-rules';
export default defineTool({
  name: 'create_purchase_order', title: 'Préparer une commande fournisseur',
  description: 'Crée une commande fournisseur en brouillon dans le compte connecté. Elle n’est jamais envoyée au fournisseur : l’envoi se fait depuis l’application.',
  inputSchema: {
    supplier: z.string().min(1).max(120).describe('Nom ou identifiant d’un fournisseur déjà enregistré.'),
    material_id: z.string().min(1).max(100).describe('Identifiant de la matière, obtenu avec list_materials.'),
    quantity_kg: z.number().describe('Quantité à commander en kg.'),
    unit_price: z.number().optional().describe('Prix unitaire en F CFA/kg ; à défaut, le prix courant de la matière.'),
    note: z.string().max(200).optional().describe('Remarque facultative.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async ({ supplier, material_id, quantity_kg, unit_price, note }, ctx) => {
    const result = await writeOwnData(ctx, doc => applyPurchaseOrder(doc, { supplier, materialId: material_id, quantityKg: quantity_kg, unitPrice: unit_price, note }, today(), newId()));
    return written(`Commande en brouillon créée : ${result.quantityKg} kg de ${result.materialName} chez ${result.supplierName}, ${result.totalAmount} F CFA. Non envoyée.`, result);
  },
});
