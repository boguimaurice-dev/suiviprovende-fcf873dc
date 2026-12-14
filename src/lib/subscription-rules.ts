// Règles métier pures du crédit d'abonnement.
// Séparées des server functions pour être testables sans base ni réseau.

/** Au-delà de ce nombre de mois, un second administrateur doit valider. */
export const SEUIL_VALIDATION_MOIS = 3;

export type CreditRequest = {
  months: number;
  promo: boolean;
};

/**
 * Une opération sensible (gros crédit ou attribution d'une place promo)
 * exige la double validation. Les petits gestes du quotidien restent à un clic,
 * mais restent tracés.
 */
export function requiresSecondAdmin({ months, promo }: CreditRequest): boolean {
  return promo || months > SEUIL_VALIDATION_MOIS;
}

/**
 * Nouveau paid_until : on prolonge à partir de la date la plus tardive entre
 * l'abonnement en cours et maintenant (jamais de « perte » de jours restants).
 */
export function computeNewPaidUntil(
  existing: string | null | undefined,
  months: number,
  now: Date = new Date(),
): string | null {
  if (!Number.isFinite(months) || months <= 0) return existing ?? null;
  const current = existing ? new Date(existing) : null;
  const base = current && current.getTime() > now.getTime() ? current : now;
  const next = new Date(base.getTime());
  next.setMonth(next.getMonth() + Math.round(months));
  return next.toISOString();
}

/**
 * Suspension : l'abonnement payé s'arrête maintenant. Renvoie null s'il n'y a
 * rien à suspendre (jamais payé ou déjà expiré).
 */
export function computeSuspendedPaidUntil(
  existing: string | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!existing || !(new Date(existing).getTime() > now.getTime())) return null;
  return now.toISOString();
}

/**
 * Clé d'idempotence d'un crédit : même utilisateur, mêmes mois, même promo,
 * même acteur et même minute ⇒ une seule écriture. Protège le double-clic et
 * le rejeu réseau sans exiger un identifiant du client.
 */
export function creditIdempotencyKey(
  parts: { userId: string; months: number; promo: boolean; actorId: string },
  now: Date = new Date(),
): string {
  const minute = Math.floor(now.getTime() / 60_000);
  return `credit:${parts.userId}:${parts.months}:${parts.promo ? 1 : 0}:${parts.actorId}:${minute}`;
}

/** Un admin ne peut pas valider sa propre demande. */
export function canApprove(requesterId: string, approverId: string): boolean {
  return !!requesterId && !!approverId && requesterId !== approverId;
}
