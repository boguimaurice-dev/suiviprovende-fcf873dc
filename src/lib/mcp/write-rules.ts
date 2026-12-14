// Règles d'écriture des outils MCP : mêmes contrôles que l'interface Provende.
// Fonctions pures : elles reçoivent le document du compte et renvoient une copie modifiée.
export type Doc = Record<string, unknown>;
type Row = Record<string, unknown>;

export class RuleError extends Error {}

const MAX_KG = 1_000_000;
const round = (n: number, digits = 3) => Math.round(n * 10 ** digits) / 10 ** digits;
const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((v): v is Row => !!v && typeof v === 'object') : []);
const record = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Row) } : {});
const agentNote = (note: string | undefined) => ['Agent', (note ?? '').trim().slice(0, 200)].filter(Boolean).join(' · ');

function validDate(date: string) {
  const d = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== date) throw new RuleError('Date invalide : utilisez le format AAAA-MM-JJ.');
}
function validQty(kg: number, label = 'La quantité') {
  if (!Number.isFinite(kg) || kg <= 0) throw new RuleError(`${label} doit être supérieure à 0 kg.`);
  if (kg > MAX_KG) throw new RuleError(`${label} dépasse la limite de ${MAX_KG} kg par écriture.`);
}
function findMaterial(doc: Doc, id: string) {
  const list = rows(doc['materials']);
  const index = list.findIndex(m => String(m['id']) === id);
  const material = list[index];
  if (!material) throw new RuleError(`Matière « ${id} » introuvable. Utilisez list_materials pour obtenir les identifiants.`);
  return { list, index, material };
}

export interface ProductionInput { date: string; formulaId: string; quantityKg: number; note?: string | undefined }
export function applyProduction(doc: Doc, input: ProductionInput) {
  validDate(input.date);
  validQty(input.quantityKg);
  const formula = rows(doc['formulas']).find(f => String(f['id']) === input.formulaId);
  if (!formula) throw new RuleError(`Formule « ${input.formulaId} » introuvable. Utilisez list_formulas pour obtenir les identifiants.`);
  const tonnes = input.quantityKg / 1000;
  const days = record(doc['days']);
  const day = record(days[input.date]);
  const formulas = record(day['formulas']);
  const dayTonnes = round((Number(formulas[input.formulaId]) || 0) + tonnes, 6);
  formulas[input.formulaId] = dayTonnes;
  days[input.date] = { faciKg: 0, ...day, formulas, note: [String(day['note'] ?? '').trim(), agentNote(input.note)].filter(Boolean).join(' · ') };
  // Comme dans l'interface, le calendrier ne déduit pas le stock : la déduction se fait
  // une fois par mois (« Déduire le mois du stock »). On renvoie la consommation théorique.
  const materials = rows(doc['materials']);
  const consumption = Object.entries(record(formula['mix'])).map(([materialId, kgPerTonne]) => {
    const material = materials.find(m => String(m['id']) === materialId);
    const kg = round((Number(kgPerTonne) || 0) * tonnes);
    const stockKg = material ? Number(material['stock']) || 0 : null;
    return { materialId, name: material ? String(material['name'] ?? '') : materialId, kg, stockKg, insufficient: stockKg !== null && stockKg < kg };
  }).filter(c => c.kg > 0);
  return {
    doc: { ...doc, days } as Doc,
    result: { date: input.date, formulaId: input.formulaId, formulaName: String(formula['name'] ?? ''), addedKg: input.quantityKg, dayTotalKg: round(dayTonnes * 1000), stockDeducted: false, consumption },
  };
}

export interface OrderInput { supplier: string; materialId: string; quantityKg: number; unitPrice?: number | undefined; note?: string | undefined }
export function applyPurchaseOrder(doc: Doc, input: OrderInput, today: string, id: string) {
  validQty(input.quantityKg);
  const { material } = findMaterial(doc, input.materialId);
  const unitPrice = input.unitPrice ?? (Number(material['unitPrice']) || 0);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new RuleError('Le prix unitaire doit être positif ou nul.');
  // Même liste que l'interface : fiches fournisseurs + fournisseurs indiqués sur les matières.
  const wanted = norm(input.supplier);
  const known = rows(doc['suppliers']).map(s => ({ id: String(s['id']), name: String(s['name'] ?? '') }));
  const seen = new Set(known.map(s => norm(s.name)));
  for (const m of rows(doc['materials'])) {
    const name = String(m['supplier'] ?? '').trim();
    if (name && !seen.has(norm(name))) { seen.add(norm(name)); known.push({ id: 'auto-' + norm(name), name }); }
  }
  const supplier = wanted ? known.find(s => s.id === input.supplier.trim()) ?? known.find(s => norm(s.name) === wanted) : undefined;
  if (!supplier) throw new RuleError(`Fournisseur « ${input.supplier} » inconnu. Fournisseurs enregistrés : ${known.map(s => s.name).join(', ') || 'aucun'}. Créez d'abord sa fiche dans l'application.`);
  const order = { id, date: today, supplierId: supplier.id, expected: '', note: agentNote(input.note), status: 'brouillon', lines: [{ materialId: input.materialId, qty: input.quantityKg, unitPrice }] };
  return {
    doc: { ...doc, orders: [...rows(doc['orders']), order] } as Doc,
    result: { orderId: id, date: today, status: 'brouillon', sent: false, supplierId: supplier.id, supplierName: supplier.name, materialId: input.materialId, materialName: String(material['name'] ?? ''), quantityKg: input.quantityKg, unitPrice, totalAmount: round(input.quantityKg * unitPrice, 0) },
  };
}

export interface AdjustInput { materialId: string; deltaKg: number; reason: string }
export function applyStockAdjustment(doc: Doc, input: AdjustInput, today: string, id: string) {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new RuleError('Indiquez le motif de la variation (réception, perte, casse, inventaire…).');
  if (!Number.isFinite(input.deltaKg) || input.deltaKg === 0) throw new RuleError('La variation doit être différente de 0 kg.');
  validQty(Math.abs(input.deltaKg), 'La variation');
  const { list, index, material } = findMaterial(doc, input.materialId);
  const before = Number(material['stock']) || 0;
  const after = round(before + input.deltaKg);
  if (input.deltaKg < 0 && after < 0) throw new RuleError(`Sortie refusée : le stock de ${String(material['name'] ?? input.materialId)} est de ${before} kg, il deviendrait négatif.`);
  const materials = list.map((m, i) => (i === index ? { ...m, stock: after } : m));
  const movement = { id, date: today, materialId: input.materialId, type: input.deltaKg > 0 ? 'in' : 'out', qty: Math.abs(input.deltaKg), before, after, note: agentNote(reason) };
  return {
    doc: { ...doc, materials, movements: [...rows(doc['movements']), movement] } as Doc,
    result: { movementId: id, date: today, materialId: input.materialId, materialName: String(material['name'] ?? ''), type: movement.type, deltaKg: input.deltaKg, stockBeforeKg: before, stockAfterKg: after },
  };
}
