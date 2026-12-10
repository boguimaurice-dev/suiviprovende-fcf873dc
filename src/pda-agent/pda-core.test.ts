import { describe, expect, it } from "vitest";
import {
  buildChartPayload,
  calculateFormulaCost,
  computeRunway,
  detectGaps,
  proposeOrderSuggestion,
  toPdaData,
  type PdaData,
} from "./logic/pda-core";

// Jeu de données de la spec PDA (examples/validation.ts), volontairement
// petit et vérifiable à la main.
const data: PdaData = {
  materials: [
    { id: "mp1", name: "Maïs", unitPrice: 210, stock: 5000, thresholdDays: 7 },
    { id: "mp2", name: "Tourteau de soja", unitPrice: 540, stock: 2000 },
    { id: "mp3", name: "Concentré FACI", unitPrice: 650, stock: 500 },
  ],
  formulas: [
    { id: "f1", name: "Ponte", mix: { mp1: 500, mp2: 300, mp3: 200 } },
  ],
  days: {
    "2026-11-14": { formulas: { f1: 2 } },
    "2026-11-15": { formulas: { f1: 3 } },
  },
  suppliers: [{ id: "s1", name: "Coop. Bouaké" }],
};

describe("pda-core — coût de formule", () => {
  it("calcule le coût d'une tonne à partir du mix et des prix", () => {
    const cost = calculateFormulaCost(data.formulas![0]!, data.materials!, 1000);
    // 500*210 + 300*540 + 200*650 = 105 000 + 162 000 + 130 000 = 397 000 F/t
    const beforeLoss = cost.ingredients.reduce((s, i) => s + i.unitCost, 0);
    expect(beforeLoss).toBe(397_000);
    // perte par défaut 2 %
    expect(cost.costPerTonne).toBeCloseTo(404_940, 5);
    expect(cost.costPerKg).toBeCloseTo(404.94, 5);
    expect(cost.costPerSac50).toBeCloseTo(20_247, 5);
    expect(cost.missingPrices).toEqual([]);
  });

  it("signale un ingrédient sans prix au lieu de l'inventer", () => {
    const withMissing: PdaData = {
      materials: [{ id: "a", name: "Sans prix", stock: 10 }],
      formulas: [{ id: "f", name: "Test", mix: { a: 100 } }],
    };
    const cost = calculateFormulaCost(withMissing.formulas![0]!, withMissing.materials!, 1000);
    expect(cost.missingPrices).toEqual(["a"]);
    expect(cost.costPerKg).toBe(0);
  });

  it("refuse un volume de production nul", () => {
    expect(() => calculateFormulaCost(data.formulas![0]!, data.materials!, 0)).toThrow();
  });
});

describe("pda-core — autonomie et écarts", () => {
  it("déduit la consommation du calendrier de production, pas des sorties", () => {
    const runway = computeRunway(data, { windowDays: 14, thresholdDays: 7 });
    const maïs = runway.find((r) => r.materialId === "mp1");
    // 5 t produites sur la fenêtre (2 + 3) x 500 kg/t = 2 500 kg / 2 jours = 1 250 kg/j
    expect(maïs?.consumptionPerDay).toBe(1250);
    expect(maïs?.autonomyDays).toBe(4); // 5 000 / 1 250
    expect(maïs?.status).toBe("warning");
  });

  it("classe une matière sans consommation comme sécurisée", () => {
    const runway = computeRunway(data, { windowDays: 14, thresholdDays: 7 });
    const inconnue = computeRunway({ materials: [{ id: "z", name: "Z", stock: 5 }] }, {});
    expect(inconnue[0]?.autonomyDays).toBe(Infinity);
    expect(inconnue[0]?.status).toBe("secure");
    expect(runway.length).toBe(3);
  });

  it("détecte un déficit quand le stock réel est inférieur au théorique", () => {
    const gaps = detectGaps(data, { windowDays: 14, alertPercent: 5 });
    const maïs = gaps.find((g) => g.materialId === "mp1");
    // théorique 2 500 kg, réel 5 000 kg -> excédent, signal suspect
    expect(maïs?.theoreticalConsumption).toBe(2500);
    expect(maïs?.signal).toBe("suspect");

    const deficit: PdaData = {
      materials: [{ id: "mp1", name: "Maïs", unitPrice: 210, stock: 100 }],
      formulas: [{ id: "f1", name: "Ponte", mix: { mp1: 500 } }],
      days: { "2026-11-14": { formulas: { f1: 2 } } },
    };
    const alert = detectGaps(deficit, { windowDays: 14, alertPercent: 5 })[0]!;
    expect(alert.gap).toBe(-900);
    expect(alert.signal).toBe("alert");
  });
});

describe("pda-core — commande fournisseur", () => {
  it("propose une quantité avec 25 % de sécurité et rattache le fournisseur", () => {
    const order = proposeOrderSuggestion(data, { windowDays: 14, thresholdDays: 7 });
    const maïs = order.suggestions.find((s) => s.materialId === "mp1");
    // autonomie 4 j < seuil 7 j ; cible 1 250 * 7 * 1,25 = 10 937,5 -> 10 938 - 5 000
    expect(maïs?.qtyToOrder).toBe(5_938);
    expect(maïs?.supplierName).toBe("Coop. Bouaké");
  });

  it("ne propose rien quand tout est au-dessus du seuil", () => {
    const plenty: PdaData = {
      materials: [{ id: "mp1", name: "Maïs", stock: 100_000, thresholdDays: 7 }],
      formulas: [{ id: "f1", name: "Ponte", mix: { mp1: 500 } }],
      days: { "2026-11-14": { formulas: { f1: 1 } } },
    };
    expect(proposeOrderSuggestion(plenty, {}).suggestions).toEqual([]);
  });
});

describe("pda-core — séries graphiques", () => {
  it("agrège la consommation par matière sur la période", () => {
    const chart = buildChartPayload(data, "2026-11-01", "2026-11-30", "month");
    const maïs = chart.materials.find((m) => m.id === "mp1");
    expect(maïs?.kg).toBe(2500);
    expect(chart.kg).toBe(5000); // mix complet : 2 t + 3 t
    expect(chart.series.length).toBe(1);
    expect(chart.series[0]?.date).toBe("2026-11");
  });

  it("renvoie une série vide sur une période invalide", () => {
    expect(buildChartPayload(data, "2026-12-01", "2026-11-01", "month")).toEqual({
      series: [],
      materials: [],
      kg: 0,
      value: 0,
    });
  });
});

describe("pda-core — lecture des données du compte", () => {
  it("accepte un JSON texte comme un objet", () => {
    expect(toPdaData(JSON.stringify({ materials: [{ id: "a", name: "A" }] })).materials?.length).toBe(1);
    expect(toPdaData(null)).toEqual({});
    expect(toPdaData("pas du json")).toEqual({});
  });
});
