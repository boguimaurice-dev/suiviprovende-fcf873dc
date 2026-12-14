import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PROMO_MONTHS, promoRemaining } from "./subscription";
import { canApprove, computeNewPaidUntil, computeSuspendedPaidUntil, creditIdempotencyKey, requiresSecondAdmin } from "./subscription-rules";
import { writeAudit } from "./audit.server";
import { enforceRateLimit } from "./rate-limit.server";

type Ctx = { supabase: any; userId: string; claims?: any };
type Admin = any;

async function assertAdmin(context: Ctx) {
  const { data } = await context.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", context.userId)
    .eq("role", "admin")
    .maybeSingle();
  if (!data) throw new Error("Accès réservé à l'administrateur");
}

async function getAdmin(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as Admin;
}

/** Nombre d'autres administrateurs : condition du double contrôle. */
async function otherAdmins(admin: Admin, exceptId: string): Promise<number> {
  const { count } = await admin
    .from("user_roles")
    .select("user_id", { count: "exact", head: true })
    .eq("role", "admin")
    .neq("user_id", exceptId);
  return count ?? 0;
}

type CreditResult = { paidUntil: string | null; duplicate: boolean };

/**
 * Écriture unique du crédit d'abonnement : passe par la fonction SQL
 * `subscription_credit` (verrou, historique, audit, idempotence).
 */
async function applyCredit(
  admin: Admin,
  args: {
    userId: string;
    months: number;
    source: "admin" | "paystack" | "webhook" | "system";
    acteurId: string | null;
    cle: string;
    note?: string;
    reference?: string | null;
  },
): Promise<CreditResult> {
  const { data, error } = await admin.rpc("subscription_credit", {
    p_user: args.userId,
    p_mois: args.months,
    p_source: args.source,
    p_acteur_id: args.acteurId,
    p_cle_idempotence: args.cle,
    p_reference: args.reference ?? null,
    p_note: args.note ?? "",
  });
  if (error) {
    // Migration non encore appliquée : on retombe sur l'écriture directe pour
    // ne jamais bloquer un encaissement réel, mais l'opération reste tracée.
    const migrationAbsente = /does not exist|could not find the function|PGRST202|schema cache/i.test(
      error.message,
    );
    if (!migrationAbsente) {
      console.error("[subscription_credit]", error.message);
      throw new Error("Enregistrement impossible");
    }
    console.warn("[subscription_credit] fonction absente — repli sur écriture directe");
    return applyCreditLegacy(admin, args);
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | { nouveau_paid_until?: string | null; deja_traite?: boolean }
    | null;
  return { paidUntil: row?.nouveau_paid_until ?? null, duplicate: !!row?.deja_traite };
}

/** Repli sans migration : même sémantique de date, trace d'audit conservée. */
async function applyCreditLegacy(
  admin: Admin,
  args: { userId: string; months: number; acteurId: string | null; note?: string },
): Promise<CreditResult> {
  const { data: existing } = await admin
    .from("subscriptions")
    .select("paid_until")
    .eq("user_id", args.userId)
    .maybeSingle();
  const paidUntil = computeNewPaidUntil(existing?.paid_until ?? null, args.months, new Date());
  const { error } = await admin
    .from("subscriptions")
    .upsert({ user_id: args.userId, paid_until: paidUntil }, { onConflict: "user_id" });
  if (error) throw new Error("Enregistrement impossible");
  await writeAudit(admin, {
    acteurId: args.acteurId,
    action: "subscription.credit.legacy",
    cible: args.userId,
    apres: { paid_until: paidUntil, mois: args.months, note: args.note ?? "" },
  });
  return { paidUntil, duplicate: false };
}

/** Vérifie qu'une place promo est disponible avant tout crédit. */
async function assertPromoAvailable(admin: Admin, userId: string): Promise<{ alreadyPromo: boolean }> {
  const { data: existing } = await admin
    .from("subscriptions")
    .select("promo")
    .eq("user_id", userId)
    .maybeSingle();
  if (existing?.promo) return { alreadyPromo: true };
  const { count } = await admin
    .from("subscriptions")
    .select("user_id", { count: "exact", head: true })
    .eq("promo", true);
  if (promoRemaining(count ?? 0) <= 0) throw new Error("Les 10 places promo sont déjà prises");
  return { alreadyPromo: false };
}

async function applyPromo(admin: Admin, userId: string, acteurId: string, email: string | null) {
  const until = new Date();
  until.setMonth(until.getMonth() + PROMO_MONTHS);
  const { error } = await admin
    .from("subscriptions")
    .update({ promo: true, promo_until: until.toISOString() })
    .eq("user_id", userId);
  if (error) throw new Error("Attribution de la place promo impossible");
  await writeAudit(admin, {
    acteurId,
    acteurEmail: email,
    action: "subscription.promo",
    cible: userId,
    apres: { promo: true, promo_until: until.toISOString() },
  });
}

// Public: only returns the number of remaining promo slots.
export const getPromoSlots = createServerFn({ method: "GET" }).handler(async () => {
  const admin = await getAdmin();
  const { count } = await admin
    .from("subscriptions")
    .select("user_id", { count: "exact", head: true })
    .eq("promo", true);
  return { remaining: promoRemaining(count ?? 0) };
});

export const adminListSubscriptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as Ctx);
    const admin = await getAdmin();
    const [{ data: subs }, { data: surveys }, { data: requests }] = await Promise.all([
      admin.from("subscriptions").select("user_id, paid_until, promo, promo_until"),
      admin
        .from("survey_responses")
        .select("id, user_id, rating, liked, issues, suggestions, price_opinion, created_at")
        .order("created_at", { ascending: false })
        .limit(200),
      admin
        .from("admin_requests")
        .select("id, action, payload, requester_id, requester_email, state, cree_le")
        .eq("state", "pending")
        .order("cree_le", { ascending: true })
        .limit(50),
    ]);
    const promoCount = (subs ?? []).filter((s: { promo: boolean }) => s.promo).length;
    return {
      subs: subs ?? [],
      surveys: surveys ?? [],
      requests: requests ?? [],
      promoRemaining: promoRemaining(promoCount),
    };
  });

/**
 * Crédit d'abonnement par un administrateur.
 * - petit geste (≤ 3 mois, sans promo) : appliqué directement, mais tracé ;
 * - geste sensible : devient une DEMANDE validée par un AUTRE administrateur ;
 * - administrateur unique : application directe, avec mention explicite de
 *   l'exception dans l'historique et le journal d'audit.
 */
export const adminRecordPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { userId: string; months: number; promo: boolean }) => {
    if (typeof input?.userId !== "string" || !input.userId) throw new Error("Compte invalide");
    if (!/^[0-9a-f-]{36}$/i.test(input.userId)) throw new Error("Compte invalide");
    const months = Math.round(Number(input.months));
    if (!(months >= 0 && months <= 24)) throw new Error("Durée invalide");
    return { userId: input.userId, months, promo: !!input.promo };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await assertAdmin(ctx);
    const admin = await getAdmin();
    const actorId = ctx.userId;
    const email = (ctx.claims?.email as string | undefined) ?? null;

    await enforceRateLimit(admin, `admin:credit:${actorId}`, 5, 60);
    await enforceRateLimit(admin, `admin:credit:h:${actorId}`, 40, 3600, "Trop d'opérations cette heure-ci.");

    if (data.promo) await assertPromoAvailable(admin, data.userId);
    if (data.months === 0 && !data.promo) throw new Error("Rien à enregistrer");

    const payload = { userId: data.userId, months: data.months, promo: data.promo };
    const sensitive = requiresSecondAdmin(payload);
    const secondAdminAvailable = (await otherAdmins(admin, actorId)) > 0;
    let exceptionNote = sensitive && !secondAdminAvailable
      ? "Exception : aucun second administrateur disponible"
      : "";

    if (sensitive && secondAdminAvailable) {
      const cle = `req:${creditIdempotencyKey({ ...payload, actorId })}`;
      const { data: existing } = await admin
        .from("admin_requests")
        .select("id, state")
        .eq("cle_idempotence", cle)
        .maybeSingle();
      if (existing) return { ok: true, pending: true, requestId: existing.id, duplicate: true };

      const { data: created, error } = await admin
        .from("admin_requests")
        .insert({
          action: "subscription_credit",
          payload,
          requester_id: actorId,
          requester_email: email,
          cle_idempotence: cle,
        })
        .select("id")
        .single();

      if (error || !created) {
        const migrationAbsente = /does not exist|PGRST205|schema cache/i.test(error?.message ?? "");
        if (!migrationAbsente) throw new Error("Création de la demande impossible");
        exceptionNote = "Exception : table de double validation absente (migration non appliquée)";
      } else {
        await writeAudit(admin, {
          acteurId: actorId,
          acteurEmail: email,
          action: "admin.request.created",
          cible: created.id,
          apres: payload,
        });
        return { ok: true, pending: true, requestId: created.id as string, requiresSecondAdmin: true };
      }
    }

    const cle = creditIdempotencyKey({ ...payload, actorId });
    const result = await applyCredit(admin, {
      userId: data.userId,
      months: data.months,
      source: "admin",
      acteurId: actorId,
      cle,
      note: exceptionNote,
    });
    if (data.promo) await applyPromo(admin, data.userId, actorId, email);

    return {
      ok: true,
      pending: false,
      paidUntil: result.paidUntil,
      duplicate: result.duplicate,
      exception: exceptionNote || null,
    };
  });

/** Suspension immédiate d'un abonnement payé (remboursement, paiement frauduleux). */
export const adminSuspendSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { userId: string }) => {
    if (typeof input?.userId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.userId)) throw new Error("Compte invalide");
    return { userId: input.userId };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await assertAdmin(ctx);
    const admin = await getAdmin();
    const actorId = ctx.userId;
    await enforceRateLimit(admin, `admin:credit:${actorId}`, 5, 60);

    const { data: existing } = await admin
      .from("subscriptions")
      .select("paid_until")
      .eq("user_id", data.userId)
      .maybeSingle();
    const before = (existing?.paid_until as string | null | undefined) ?? null;
    const paidUntil = computeSuspendedPaidUntil(before, new Date());
    if (!paidUntil) throw new Error("Cet abonnement n'est pas actif : rien à suspendre");

    const { data: updated, error } = await admin
      .from("subscriptions")
      .update({ paid_until: paidUntil })
      .eq("user_id", data.userId)
      .select("user_id");
    if (error || !updated?.length) throw new Error("Suspension impossible");

    await writeAudit(admin, {
      acteurId: actorId,
      acteurEmail: (ctx.claims?.email as string | undefined) ?? null,
      action: "subscription.suspend",
      cible: data.userId,
      avant: { paid_until: before },
      apres: { paid_until: paidUntil },
    });
    return { ok: true, pending: false, paidUntil };
  });

/** Validation par un autre administrateur : la seule voie d'exécution d'une demande. */
export const approveAdminRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string; motif?: string }) => {
    if (typeof input?.requestId !== "string" || !input.requestId) throw new Error("Demande invalide");
    return { requestId: input.requestId, motif: String(input.motif ?? "").slice(0, 300) };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await assertAdmin(ctx);
    const admin = await getAdmin();
    const actorId = ctx.userId;
    const email = (ctx.claims?.email as string | undefined) ?? null;

    await enforceRateLimit(admin, `admin:approve:${actorId}`, 10, 60);

    const { data: request } = await admin
      .from("admin_requests")
      .select("id, action, payload, requester_id, requester_email, state")
      .eq("id", data.requestId)
      .maybeSingle();
    if (!request) throw new Error("Demande introuvable");
    if (request.state !== "pending") throw new Error("Cette demande a déjà été traitée");
    if (!canApprove(request.requester_id, actorId)) {
      throw new Error("Vous ne pouvez pas valider votre propre demande");
    }

    const payload = request.payload as { userId: string; months: number; promo: boolean };
    if (payload.promo) await assertPromoAvailable(admin, payload.userId);

    const result = await applyCredit(admin, {
      userId: payload.userId,
      months: payload.months,
      source: "admin",
      acteurId: actorId,
      cle: `credit:req:${request.id}`,
      note: `Demandé par ${request.requester_email ?? request.requester_id}, validé par ${email ?? actorId}`,
    });
    if (payload.promo) await applyPromo(admin, payload.userId, actorId, email);

    const { error } = await admin
      .from("admin_requests")
      .update({ state: "executed", approver_id: actorId, decide_le: new Date().toISOString() })
      .eq("id", request.id)
      .eq("state", "pending");
    if (error) throw new Error("Clôture de la demande impossible");

    await writeAudit(admin, {
      acteurId: actorId,
      acteurEmail: email,
      action: "admin.request.approved",
      cible: request.id,
      avant: { state: "pending" },
      apres: { state: "executed", paidUntil: result.paidUntil, payload },
    });

    return { ok: true, paidUntil: result.paidUntil };
  });

export const rejectAdminRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string; motif?: string }) => {
    if (typeof input?.requestId !== "string" || !input.requestId) throw new Error("Demande invalide");
    return { requestId: input.requestId, motif: String(input.motif ?? "").slice(0, 300) };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await assertAdmin(ctx);
    const admin = await getAdmin();

    const { error } = await admin
      .from("admin_requests")
      .update({
        state: "rejected",
        approver_id: ctx.userId,
        motif_rejet: data.motif,
        decide_le: new Date().toISOString(),
      })
      .eq("id", data.requestId)
      .eq("state", "pending");
    if (error) throw new Error("Refus impossible");

    await writeAudit(admin, {
      acteurId: ctx.userId,
      acteurEmail: (ctx.claims?.email as string | undefined) ?? null,
      action: "admin.request.rejected",
      cible: data.requestId,
      apres: { motif: data.motif },
    });
    return { ok: true };
  });

/** Journal d'audit (50 dernières entrées) — réservé aux administrateurs. */
export const listAuditLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as Ctx);
    const admin = await getAdmin();
    const { data } = await admin
      .from("audit_log")
      .select("id, acteur_id, acteur_email, action, cible, avant, apres, ip, cree_le")
      .order("cree_le", { ascending: false })
      .limit(50);
    return { entries: data ?? [] };
  });
