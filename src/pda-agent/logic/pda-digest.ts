// pda-digest.ts — bloc de chiffres certifiés (moteur PDA) destiné au prompt
// du modèle de dialogue. Séparé de `chat.functions.ts` pour être testable
// sans dépendre du framework ni d'une clé LLM.

import {
  DEFAULT_LOSS_RATE,
  calculateFormulaCost,
  computeRunway,
  detectGaps,
  proposeOrderSuggestion,
  resolveFormulas,
  resolveMaterials,
  toPdaData,
} from "./pda-core";

const fmtNum = (n: number, digits = 1) =>
  Number.isFinite(n) ? n.toLocaleString("fr-FR", { maximumFractionDigits: digits }) : "∞";

export function pdaDigest(structured: unknown, maxChars = 4000): string {
  const pda = toPdaData(structured);
  const materials = resolveMaterials(pda);
  if (!materials.length) return "";

  const runway = computeRunway(pda, { windowDays: 14, thresholdDays: 7 });
  const gaps = detectGaps(pda, { windowDays: 14, alertPercent: 5 });
  const order = proposeOrderSuggestion(pda, { windowDays: 14, thresholdDays: 7 });
  const formulas = resolveFormulas(pda);

  const lines: string[] = ["CALCULS CERTIFIÉS — MOTEUR PDA (données du compte, lecture seule)"];

  lines.push("AUTONOMIE (fenêtre 14 j, seuil 7 j) — matière | stock kg | conso kg/j | autonomie j | statut :");
  for (const r of runway) {
    lines.push(
      `  • ${r.name} | ${fmtNum(r.stock)} | ${fmtNum(r.consumptionPerDay, 2)} | ${fmtNum(r.autonomyDays)} | ${r.status}`,
    );
  }

  const flagged = gaps.filter((g) => g.signal !== "ok");
  lines.push(
    flagged.length
      ? "ÉCARTS stock réel vs théorique (14 j, alerte ±5 %) :"
      : "ÉCARTS stock réel vs théorique (14 j, alerte ±5 %) : aucun écart signalé.",
  );
  for (const g of flagged) {
    lines.push(
      `  • ${g.name} | réel ${fmtNum(g.actualStock)} kg | théorique ${fmtNum(g.theoreticalConsumption)} kg | écart ${fmtNum(g.gap)} kg (${fmtNum(g.gapPercent, 2)} %) | ${g.signal}`,
    );
  }

  lines.push(
    order.suggestions.length
      ? "COMMANDE PROPOSÉE (seuil 7 j, +25 % de sécurité) :"
      : "COMMANDE PROPOSÉE : aucune matière sous le seuil, rien à commander.",
  );
  for (const s of order.suggestions) {
    lines.push(`  • ${s.name} | ${fmtNum(s.qtyToOrder, 0)} kg | fournisseur ${s.supplierName ?? "(non défini)"}`);
  }

  if (formulas.length) {
    lines.push(`COÛT DES FORMULES (perte ${Math.round(DEFAULT_LOSS_RATE * 100)} %) :`);
    for (const f of formulas) {
      const cost = calculateFormulaCost(f, materials, 1000);
      const missing = cost.missingPrices.length ? ` | prix manquants : ${cost.missingPrices.join(", ")}` : "";
      lines.push(
        `  • ${f.name} | ${fmtNum(cost.costPerTonne, 0)} F/t | ${fmtNum(cost.costPerSac50, 0)} F/sac 50 kg${missing}`,
      );
    }
  }

  return lines.join("\n").slice(0, maxChars);
}
