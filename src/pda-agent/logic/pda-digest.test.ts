import { describe, expect, it } from "vitest";
import { pdaDigest } from "./pda-digest";

const data = {
  materials: [
    { id: "mp1", name: "Maïs", unitPrice: 210, stock: 5000, thresholdDays: 7 },
    { id: "mp2", name: "Tourteau de soja", unitPrice: 540, stock: 2000 },
    { id: "mp3", name: "Concentré FACI", unitPrice: 650, stock: 500 },
  ],
  formulas: [{ id: "f1", name: "Ponte", mix: { mp1: 500, mp2: 300, mp3: 200 } }],
  days: {
    "2026-11-14": { formulas: { f1: 2 } },
    "2026-11-15": { formulas: { f1: 3 } },
  },
  suppliers: [{ id: "s1", name: "Coop. Bouaké" }],
};

// toLocaleString("fr-FR") sépare les milliers par une espace insécable étroite.
const flat = (s: string) => s.replace(/\s/g, "");

describe("pda-digest — bloc de chiffres certifiés", () => {
  it("rend l'autonomie, les commandes et les coûts calculés", () => {
    const digest = pdaDigest(data);
    expect(digest).toContain("CALCULS CERTIFIÉS");
    expect(digest).toContain("AUTONOMIE");
    expect(digest).toContain("Maïs");
    expect(flat(digest)).toContain("5938"); // quantité à commander
    expect(digest).toContain("Coop. Bouaké");
    expect(flat(digest)).toContain("404940"); // coût / tonne avec 2 % de perte
    expect(digest).toContain("Ponte");
  });

  it("ne produit rien sans données exploitables", () => {
    expect(pdaDigest(undefined)).toBe("");
    expect(pdaDigest(null)).toBe("");
    expect(pdaDigest({})).toBe("");
    expect(pdaDigest({ materials: [] })).toBe("");
  });

  it("respecte la limite de caractères demandée", () => {
    expect(pdaDigest(data, 60).length).toBeLessThanOrEqual(60);
  });
});
