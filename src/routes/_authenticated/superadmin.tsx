import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  listAccounts,
  resetAccountData,
  setAdminRole,
  type AccountRow,
} from "@/lib/admin.functions";
import {
  adminListSubscriptions,
  adminRecordPayment,
  adminSuspendSubscription,
  approveAdminRequest,
  listAuditLog,
  rejectAdminRequest,
} from "@/lib/subscriptions.functions";
import { computeAccess } from "@/lib/subscription";

type AdminRequestRow = {
  id: string;
  action: string;
  payload: { userId?: string; months?: number; promo?: boolean };
  requester_email: string | null;
  state: string;
  cree_le: string;
};

type AuditEntry = {
  id: number;
  acteur_email: string | null;
  action: string;
  cible: string | null;
  ip: string | null;
  cree_le: string;
};

export const Route = createFileRoute("/_authenticated/superadmin")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Superadmin — Provende" },
      {
        name: "description",
        content:
          "Espace superadmin Provende : liste des comptes, rôles administrateur et gestion des données.",
      },
      { property: "og:title", content: "Superadmin — Provende" },
      {
        property: "og:description",
        content: "Gestion des comptes et des rôles de la plateforme Provende.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SuperadminPage,
  errorComponent: () => (
    <main className="flex min-h-screen items-center justify-center px-6 text-center">
      <div>
        <h1 className="font-display text-2xl text-foreground">Accès refusé</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Cet espace est réservé à l'administrateur de la plateforme.
        </p>
        <Link to="/app" className="mt-6 inline-block text-sm underline">
          Retour à mon espace
        </Link>
      </div>
    </main>
  ),
  notFoundComponent: () => <p className="p-6">Page introuvable.</p>,
});

function SuperadminPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fetchAccounts = useServerFn(listAccounts);
  const toggleAdmin = useServerFn(setAdminRole);
  const resetData = useServerFn(resetAccountData);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["superadmin", "accounts"],
    queryFn: () => fetchAccounts(),
  });
  const fetchSubs = useServerFn(adminListSubscriptions);
  const recordPayment = useServerFn(adminRecordPayment);
  const suspendSubscription = useServerFn(adminSuspendSubscription);
  const approveRequest = useServerFn(approveAdminRequest);
  const rejectRequest = useServerFn(rejectAdminRequest);
  const fetchAudit = useServerFn(listAuditLog);
  const { data: subData, refetch: refetchSubs } = useQuery({
    queryKey: ["superadmin", "subs"],
    queryFn: () => fetchSubs(),
  });
  const { data: auditData, refetch: refetchAudit } = useQuery({
    queryKey: ["superadmin", "audit"],
    retry: false,
    queryFn: async () => {
      try {
        return await fetchAudit();
      } catch {
        return { entries: [] as AuditEntry[] };
      }
    },
  });
  const subs = subData?.subs ?? [];
  const pending = (subData?.requests ?? []) as AdminRequestRow[];
  const audit = (auditData?.entries ?? []) as AuditEntry[];

  async function onPay(account: AccountRow, months: number, promo: boolean) {
    const msg =
      months === 0
        ? `Suspendre l'abonnement de ${account.email} ?`
        : `Valider le paiement de ${account.email} pour ${months} mois${promo ? " (offre promo)" : ""} ?`;
    if (!window.confirm(msg)) return;
    try {
      const res =
        months === 0
          ? await suspendSubscription({ data: { userId: account.id } })
          : await recordPayment({ data: { userId: account.id, months, promo } });
      if ((res as { pending?: boolean })?.pending) {
        toast.success("Demande enregistrée : un autre administrateur doit la valider.");
      } else {
        toast.success("Abonnement mis à jour");
      }
      await refetchSubs();
      await refetchAudit();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Modification impossible");
    }
  }

  async function onApprove(req: AdminRequestRow) {
    const label = `${req.payload.months ?? 0} mois${req.payload.promo ? " + place promo" : ""}`;
    if (!window.confirm(`Valider cette demande (${label}) ? Elle sera appliquée immédiatement.`)) return;
    try {
      await approveRequest({ data: { requestId: req.id } });
      toast.success("Demande validée et appliquée");
      await refetchSubs();
      await refetchAudit();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Validation impossible");
    }
  }

  async function onReject(req: AdminRequestRow) {
    const motif = window.prompt("Motif du refus (facultatif)") ?? "";
    try {
      await rejectRequest({ data: { requestId: req.id, motif } });
      toast.success("Demande refusée");
      await refetchSubs();
      await refetchAudit();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Refus impossible");
    }
  }

  async function onToggleAdmin(account: AccountRow) {
    try {
      await toggleAdmin({ data: { userId: account.id, makeAdmin: !account.isAdmin } });
      toast.success(account.isAdmin ? "Rôle administrateur retiré" : "Rôle administrateur accordé");
      await queryClient.invalidateQueries({ queryKey: ["superadmin", "accounts"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Modification impossible");
    }
  }

  async function onReset(account: AccountRow) {
    if (
      !window.confirm(
        `Vider définitivement les données de ${account.email} ? Cette action est irréversible.`,
      )
    )
      return;
    try {
      await resetData({ data: { userId: account.id } });
      toast.success("Données du compte vidées");
      await queryClient.invalidateQueries({ queryKey: ["superadmin", "accounts"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Réinitialisation impossible");
    }
  }

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6 text-center">
        <div>
          <h1 className="font-display text-2xl text-foreground">Accès refusé</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Cet espace est réservé à l'administrateur de la plateforme.
          </p>
          <button
            onClick={() => navigate({ to: "/app" })}
            className="mt-6 rounded-xl border border-border px-4 py-2 text-sm font-semibold"
          >
            Retour à mon espace
          </button>
        </div>
      </main>
    );
  }

  const accounts = data?.accounts ?? [];

  return (
    <main className="min-h-screen bg-background">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-3">
        <div>
          <span className="font-display text-lg text-foreground">Provende — Superadmin</span>
          <p className="text-xs text-muted-foreground">
            {accounts.length} compte{accounts.length > 1 ? "s" : ""} sur la plateforme
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <button
            onClick={() => refetch()}
            className="rounded-lg border border-border px-3 py-1.5 font-semibold transition-colors hover:bg-secondary"
          >
            Actualiser
          </button>
          <Link
            to="/app"
            className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground"
          >
            Mon espace
          </Link>
        </div>
      </header>

      <section className="mx-auto max-w-5xl px-3 py-6 sm:px-5 sm:py-8">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Chargement des comptes…</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Compte</th>
                  <th className="px-4 py-3">Inscription</th>
                  <th className="px-4 py-3">Dernière visite</th>
                  <th className="px-4 py-3">Données</th>
                  <th className="px-4 py-3">Rôle</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-3">
                      <span className="block font-semibold text-foreground">{a.email}</span>
                      <span className="text-xs text-muted-foreground">
                        {a.companyName || a.fullName || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{fmt(a.createdAt)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{fmt(a.lastSignInAt)}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {a.hasData ? `${a.materials} matières · ${a.formulas} formules` : "Vide"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          a.isAdmin
                            ? "rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground"
                            : "rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold text-secondary-foreground"
                        }
                      >
                        {a.isAdmin ? "Administrateur" : "Utilisateur"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => onToggleAdmin(a)}
                          className="rounded-lg border border-border px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-secondary"
                        >
                          {a.isAdmin ? "Retirer admin" : "Rendre admin"}
                        </button>
                        <button
                          onClick={() => onReset(a)}
                          className="rounded-lg border border-destructive px-2.5 py-1 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/10"
                        >
                          Vider les données
                        </button>
                      </div>
                      <SubCell account={a} sub={subs.find((s: { user_id: string }) => s.user_id === a.id)} onPay={onPay} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-sm text-muted-foreground">
          Offre Pionniers (5 000 F CFA / mois pendant 3 mois) : <strong>{subData?.promoRemaining ?? "…"}</strong> place(s) restante(s) sur 10.
        </p>

        <h2 className="mt-10 font-display text-xl text-foreground">Demandes à valider</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Un crédit supérieur à 3 mois ou une place promo doit être validé par un autre administrateur.
        </p>
        <div className="mt-3 space-y-2">
          {pending.length === 0 && (
            <p className="text-sm text-muted-foreground">Aucune demande en attente.</p>
          )}
          {pending.map((r: AdminRequestRow) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm"
            >
              <div>
                <p className="font-semibold text-foreground">
                  {r.payload.months ?? 0} mois{r.payload.promo ? " + place promo" : ""} — demandé par{" "}
                  {r.requester_email ?? "un administrateur"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {fmt(r.cree_le)} · compte {r.payload.userId ?? "?"}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => onApprove(r)}
                  className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
                >
                  Valider
                </button>
                <button
                  onClick={() => onReject(r)}
                  className="rounded-lg border border-destructive px-3 py-1.5 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/10"
                >
                  Refuser
                </button>
              </div>
            </div>
          ))}
        </div>

        <h2 className="mt-10 font-display text-xl text-foreground">Journal d'audit</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-left text-xs">
            <thead className="bg-secondary text-muted-foreground">
              <tr>
                <th className="p-2">Quand</th>
                <th className="p-2">Qui</th>
                <th className="p-2">Action</th>
                <th className="p-2">Cible</th>
                <th className="p-2">IP</th>
              </tr>
            </thead>
            <tbody>
              {audit.length === 0 && (
                <tr>
                  <td className="p-3 text-muted-foreground" colSpan={5}>
                    Aucune entrée pour le moment.
                  </td>
                </tr>
              )}
              {audit.map((e: AuditEntry) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="whitespace-nowrap p-2">{fmt(e.cree_le)}</td>
                  <td className="p-2">{e.acteur_email ?? "système"}</td>
                  <td className="p-2 font-semibold text-foreground">{e.action}</td>
                  <td className="p-2 font-mono text-[10px]">{e.cible ?? "—"}</td>
                  <td className="p-2 text-muted-foreground">{e.ip ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="mt-10 font-display text-xl text-foreground">Avis des utilisateurs</h2>
        <div className="mt-3 space-y-3">
          {(subData?.surveys ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground">Aucun avis pour le moment.</p>
          )}
          {(subData?.surveys ?? []).map(
            (s: {
              id: string;
              user_id: string;
              rating: number;
              price_opinion: string | null;
              created_at: string;
              liked: string | null;
              issues: string | null;
              suggestions: string | null;
            }) => (
            <div key={s.id} className="rounded-xl border border-border bg-card p-4 text-sm">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>{accounts.find((a) => a.id === s.user_id)?.email ?? "Compte"}</span>
                <span>{fmt(s.created_at)} · {"★".repeat(s.rating)} · Prix : {s.price_opinion || "—"}</span>
              </div>
              {s.liked && <p className="mt-2"><strong>Aime :</strong> {s.liked}</p>}
              {s.issues && <p className="mt-1"><strong>Gêne :</strong> {s.issues}</p>}
              {s.suggestions && <p className="mt-1"><strong>Suggestions :</strong> {s.suggestions}</p>}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

function SubCell({
  account,
  sub,
  onPay,
}: {
  account: AccountRow;
  sub: { paid_until: string | null; promo: boolean } | undefined;
  onPay: (a: AccountRow, months: number, promo: boolean) => void;
}) {
  if (account.isAdmin) return null;
  const access = computeAccess(account.createdAt, sub ?? null);
  const label =
    access.kind === "active"
      ? `Abonné jusqu'au ${fmt(access.until.toISOString())}${access.promo ? " · Promo" : ""}`
      : access.kind === "trial"
        ? `Essai : J-${access.daysLeft}`
        : access.kind === "grace"
          ? `Alerte : blocage dans ${access.daysLeft} j`
          : "Bloqué";
  const btn = "rounded-lg border border-border px-2 py-1 text-xs font-semibold hover:bg-secondary";
  return (
    <div className="mt-2 text-xs">
      <span className="font-semibold text-foreground">{label}</span>
      <div className="mt-1 flex flex-wrap gap-1">
        <button className={btn} onClick={() => onPay(account, 1, false)}>+1 mois</button>
        <button className={btn} onClick={() => onPay(account, 12, false)}>+1 an</button>
        {!sub?.promo && (
          <button className={btn} onClick={() => onPay(account, 1, true)}>Promo 5 000 F (+1 mois)</button>
        )}
        {access.kind === "active" && (
          <button className={btn} onClick={() => onPay(account, 0, false)}>Suspendre</button>
        )}
      </div>
    </div>
  );
}

function fmt(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}
