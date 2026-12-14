import { describe, expect, it } from "vitest";
import {
  SEUIL_VALIDATION_MOIS,
  canApprove,
  computeNewPaidUntil,
  computeSuspendedPaidUntil,
  creditIdempotencyKey,
  requiresSecondAdmin,
} from "./subscription-rules";

const NOW = new Date("2026-12-11T10:00:00.000Z");

describe("double validation des opérations d'argent", () => {
  it("un petit crédit reste à un seul admin", () => {
    expect(requiresSecondAdmin({ months: 1, promo: false })).toBe(false);
    expect(requiresSecondAdmin({ months: SEUIL_VALIDATION_MOIS, promo: false })).toBe(false);
  });

  it("au-delà du seuil, un second admin est requis", () => {
    expect(requiresSecondAdmin({ months: SEUIL_VALIDATION_MOIS + 1, promo: false })).toBe(true);
    expect(requiresSecondAdmin({ months: 12, promo: false })).toBe(true);
  });

  it("une place promo (mois offerts) passe toujours en double validation", () => {
    expect(requiresSecondAdmin({ months: 1, promo: true })).toBe(true);
    expect(requiresSecondAdmin({ months: 0, promo: true })).toBe(true);
  });

  it("un admin ne peut pas valider sa propre demande", () => {
    expect(canApprove("admin-a", "admin-a")).toBe(false);
    expect(canApprove("admin-a", "admin-b")).toBe(true);
    expect(canApprove("", "admin-b")).toBe(false);
  });
});

describe("calcul du nouveau paid_until", () => {
  it("prolonge à partir de maintenant quand l'abonnement est expiré", () => {
    const result = computeNewPaidUntil("2026-11-01T00:00:00.000Z", 1, NOW);
    expect(result).toBe("2027-01-11T10:00:00.000Z");
  });

  it("prolonge à partir de la date en cours quand l'abonnement est encore actif", () => {
    const result = computeNewPaidUntil("2026-12-20T00:00:00.000Z", 2, NOW);
    expect(result).toBe("2027-02-20T00:00:00.000Z");
  });

  it("ne perd jamais les jours restants", () => {
    const active = computeNewPaidUntil("2027-06-15T00:00:00.000Z", 1, NOW);
    expect(active).toBe("2027-07-15T00:00:00.000Z");
  });

  it("sans crédit, la date reste inchangée", () => {
    expect(computeNewPaidUntil("2027-01-01T00:00:00.000Z", 0, NOW)).toBe("2027-01-01T00:00:00.000Z");
    expect(computeNewPaidUntil(null, 0, NOW)).toBeNull();
  });
});

describe("clé d'idempotence", () => {
  it("deux clics dans la même minute produisent la même clé", () => {
    const a = creditIdempotencyKey({ userId: "u1", months: 12, promo: false, actorId: "a1" }, NOW);
    const b = creditIdempotencyKey(
      { userId: "u1", months: 12, promo: false, actorId: "a1" },
      new Date(NOW.getTime() + 30_000),
    );
    expect(a).toBe(b);
  });

  it("deux minutes différentes, deux clés différentes", () => {
    const a = creditIdempotencyKey({ userId: "u1", months: 12, promo: false, actorId: "a1" }, NOW);
    const b = creditIdempotencyKey(
      { userId: "u1", months: 12, promo: false, actorId: "a1" },
      new Date(NOW.getTime() + 61_000),
    );
    expect(a).not.toBe(b);
  });

  it("change avec le montant, la promo ou l'auteur", () => {
    const base = creditIdempotencyKey({ userId: "u1", months: 1, promo: false, actorId: "a1" }, NOW);
    expect(creditIdempotencyKey({ userId: "u1", months: 2, promo: false, actorId: "a1" }, NOW)).not.toBe(base);
    expect(creditIdempotencyKey({ userId: "u1", months: 1, promo: true, actorId: "a1" }, NOW)).not.toBe(base);
    expect(creditIdempotencyKey({ userId: "u1", months: 1, promo: false, actorId: "a2" }, NOW)).not.toBe(base);
  });
});

describe("suspension d'un abonnement", () => {
  it("un abonnement actif s'arrête immédiatement", () => {
    expect(computeSuspendedPaidUntil("2027-03-01T00:00:00.000Z", NOW)).toBe(NOW.toISOString());
  });

  it("rien à suspendre sans abonnement payé en cours", () => {
    expect(computeSuspendedPaidUntil(null, NOW)).toBeNull();
    expect(computeSuspendedPaidUntil("2026-11-01T00:00:00.000Z", NOW)).toBeNull();
  });
});
