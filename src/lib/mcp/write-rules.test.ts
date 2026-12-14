import { expect, it } from 'vitest';
import { applyProduction, applyPurchaseOrder, applyStockAdjustment, RuleError, type Doc } from './write-rules';

const doc = (): Doc => ({
  materials: [{ id: 'mais', name: 'Maïs', stock: 1000, unitPrice: 250, supplier: 'Kamaté' }, { id: 'faci', name: 'Concentré FACI', stock: 200, unitPrice: 600 }],
  formulas: [{ id: 'F1', name: 'Poulet croissance', mix: { mais: 500, faci: 500 } }],
  suppliers: [{ id: 's1', name: 'Ets Koné' }],
  days: { '2026-12-13': { formulas: { F1: 0.1 }, faciKg: 0, note: 'matin' } },
});

it('production : 400 kg à 50 % FACI / 50 % maïs consomment 200 kg de chaque, sans toucher au stock', () => {
  const { doc: next, result } = applyProduction(doc(), { date: '2026-12-14', formulaId: 'F1', quantityKg: 400 });
  expect((next['days'] as Record<string, { formulas: Record<string, number> }>)['2026-12-14']?.formulas['F1']).toBe(0.4);
  expect(result.consumption.map(c => [c.materialId, c.kg])).toEqual([['mais', 200], ['faci', 200]]);
  expect(result.stockDeducted).toBe(false);
  expect(next['materials']).toEqual(doc()['materials']);
});
it('production : s’ajoute à la quantité déjà saisie ce jour-là et garde la note', () => {
  const { doc: next, result } = applyProduction(doc(), { date: '2026-12-13', formulaId: 'F1', quantityKg: 400, note: 'soir' });
  expect(result.dayTotalKg).toBe(500);
  expect((next['days'] as Record<string, { note: string }>)['2026-12-13']?.note).toBe('matin · Agent · soir');
});
it('production : refuse formule inconnue, quantité nulle et date invalide', () => {
  expect(() => applyProduction(doc(), { date: '2026-12-14', formulaId: 'X', quantityKg: 400 })).toThrow(RuleError);
  expect(() => applyProduction(doc(), { date: '2026-12-14', formulaId: 'F1', quantityKg: 0 })).toThrow(RuleError);
  expect(() => applyProduction(doc(), { date: '2026-02-30', formulaId: 'F1', quantityKg: 400 })).toThrow(RuleError);
});
it('commande : brouillon non envoyé, fournisseur retrouvé par nom, prix courant par défaut', () => {
  const { doc: next, result } = applyPurchaseOrder(doc(), { supplier: 'ets kone', materialId: 'mais', quantityKg: 2000 }, '2026-12-13', 'o1');
  expect(next['orders']).toEqual([{ id: 'o1', date: '2026-12-13', supplierId: 's1', expected: '', note: 'Agent', status: 'brouillon', lines: [{ materialId: 'mais', qty: 2000, unitPrice: 250 }] }]);
  expect(result.totalAmount).toBe(500000);
  expect(result.sent).toBe(false);
});
it('commande : accepte un fournisseur indiqué sur une matière, refuse un inconnu ou une matière inconnue', () => {
  expect(applyPurchaseOrder(doc(), { supplier: 'Kamaté', materialId: 'mais', quantityKg: 100, unitPrice: 0 }, '2026-12-13', 'o1').result.supplierId).toBe('auto-kamate');
  expect(() => applyPurchaseOrder(doc(), { supplier: 'Inconnu', materialId: 'mais', quantityKg: 100 }, '2026-12-13', 'o1')).toThrow(/inconnu/);
  expect(() => applyPurchaseOrder(doc(), { supplier: 'Ets Koné', materialId: 'x', quantityKg: 100 }, '2026-12-13', 'o1')).toThrow(/introuvable/);
  expect(() => applyPurchaseOrder(doc(), { supplier: 'Ets Koné', materialId: 'mais', quantityKg: 100, unitPrice: -1 }, '2026-12-13', 'o1')).toThrow(RuleError);
});
it('stock : une entrée augmente le stock et laisse une trace avant/après', () => {
  const { doc: next, result } = applyStockAdjustment(doc(), { materialId: 'mais', deltaKg: 500, reason: 'Livraison Kamaté' }, '2026-12-13', 'm1');
  expect(result).toMatchObject({ stockBeforeKg: 1000, stockAfterKg: 1500, type: 'in' });
  expect(next['movements']).toEqual([{ id: 'm1', date: '2026-12-13', materialId: 'mais', type: 'in', qty: 500, before: 1000, after: 1500, note: 'Agent · Livraison Kamaté' }]);
});
it('stock : une sortie diminue le stock ; motif obligatoire ; jamais de stock négatif', () => {
  expect(applyStockAdjustment(doc(), { materialId: 'faci', deltaKg: -200, reason: 'Casse' }, '2026-12-13', 'm1').result).toMatchObject({ stockAfterKg: 0, type: 'out' });
  expect(() => applyStockAdjustment(doc(), { materialId: 'faci', deltaKg: -201, reason: 'Casse' }, '2026-12-13', 'm1')).toThrow(/négatif/);
  expect(() => applyStockAdjustment(doc(), { materialId: 'faci', deltaKg: -10, reason: ' ' }, '2026-12-13', 'm1')).toThrow(/motif/);
  expect(() => applyStockAdjustment(doc(), { materialId: 'faci', deltaKg: 0, reason: 'Casse' }, '2026-12-13', 'm1')).toThrow(RuleError);
});
it('stock : une sortie de 201 kg sur 200 kg est refusée sans modifier les données', () => {
  const original = doc();
  expect(() => applyStockAdjustment(original, { materialId: 'faci', deltaKg: -201, reason: 'Casse' }, '2026-12-14', 'm2')).toThrow(/négatif/);
  expect(original).toEqual(doc());
});
it('stock : une entrée positive est acceptée même si le stock initial est négatif', () => {
  const original = doc();
  (original['materials'] as Array<{ stock: number }>)[1]!.stock = -50;
  const { result } = applyStockAdjustment(original, { materialId: 'faci', deltaKg: 10, reason: 'Réception' }, '2026-12-14', 'm3');
  expect(result).toMatchObject({ stockBeforeKg: -50, stockAfterKg: -40, type: 'in' });
});
