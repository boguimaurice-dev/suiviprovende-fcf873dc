import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { calculateFormulaCosts } from "@/pda-agent/server-functions/pda-calculate-formula-costs";
import { calculateStockRunway } from "@/pda-agent/server-functions/pda-calculate-stock-runway";
import { detectConsumptionGaps } from "@/pda-agent/server-functions/pda-detect-consumption-gaps";
import { draftOrderSuggestion } from "@/pda-agent/server-functions/pda-draft-order-suggestion";
import { generateRechartsPayload } from "@/pda-agent/server-functions/pda-generate-recharts-payload";
import { logAgentAction } from "@/pda-agent/server-functions/pda-agent-logs";
import { useWebMCP } from "use-webmcp-tool";
import { runWebMCPTool } from "@/lib/webmcp-telemetry";

type PdaFormula = { id: string; name: string };

type RunwayRow = {
  materialId: string;
  name: string;
  stock: number;
  consumptionPerDay: number;
  autonomyDays: number | null;
  thresholdDays: number;
  status: "secure" | "warning" | "critical";
};
type GapRow = {
  materialId: string;
  name: string;
  actualStock: number;
  theoreticalConsumption: number;
  gap: number;
  gapPercent: number;
  signal: "ok" | "suspect" | "alert";
};
type OrderRow = {
  materialId: string;
  name: string;
  qtyToOrder: number;
  supplierName: string | null;
  autonomyDays: number | null;
};
type CostRow = {
  formulaId: string;
  formulaName: string;
  costPerKg: number;
  costPerSac50: number;
  costPerTonne: number;
  missingPrices: string[];
};
type ChartRes = {
  kg: number;
  value: number;
  materials: { id: string; name: string; kg: number; value: number }[];
};

const nf = (n: number | null, digits = 1) =>
  n === null || !Number.isFinite(n)
    ? "∞"
    : n.toLocaleString("fr-FR", { maximumFractionDigits: digits });

const STATUS_LABEL: Record<RunwayRow["status"], string> = {
  secure: "sécurisé",
  warning: "vigilance",
  critical: "critique",
};

function isoDay(offsetDays: number) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export function PdaPanel({
  formulas,
  onClose,
}: {
  formulas: PdaFormula[];
  onClose: () => void;
}) {
  const runwayFn = useServerFn(calculateStockRunway);
  const gapsFn = useServerFn(detectConsumptionGaps);
  const orderFn = useServerFn(draftOrderSuggestion);
  const chartFn = useServerFn(generateRechartsPayload);
  const costFn = useServerFn(calculateFormulaCosts);
  const logFn = useServerFn(logAgentAction);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runway, setRunway] = useState<RunwayRow[]>([]);
  const [gaps, setGaps] = useState<GapRow[]>([]);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [costs, setCosts] = useState<CostRow[]>([]);
  const [chart, setChart] = useState<ChartRes | null>(null);
  const [asOf, setAsOf] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    const started = Date.now();

    async function run() {
      try {
        const [r, g, o, c] = await Promise.all([
          runwayFn({ data: { windowDays: 14, thresholdDays: 7 } }),
          gapsFn({ data: { windowDays: 14, alertPercent: 5 } }),
          orderFn({ data: { windowDays: 14, thresholdDays: 7 } }),
          chartFn({ data: { from: isoDay(-30), to: isoDay(0), grouping: "day" } }),
        ]);
        if (cancelled) return;
        setRunway((r.materials ?? []) as RunwayRow[]);
        setGaps((g.entries ?? []) as GapRow[]);
        setOrders((o.suggestions ?? []) as OrderRow[]);
        setChart({ kg: c.kg, value: c.value, materials: c.materials } as ChartRes);
        setAsOf(isoDay(0));

        const wanted = formulas.slice(0, 6);
        const results = await Promise.all(
          wanted.map((f) =>
            costFn({ data: { formulaId: f.id, batchQtyKg: 1000 } })
              .then((res) => res as CostRow)
              .catch(() => null),
          ),
        );
        if (cancelled) return;
        setCosts(results.filter((x): x is CostRow => x !== null));

        void logFn({
          data: {
            tool: "pda_panel",
            params: { windowDays: 14, thresholdDays: 7 },
            result: { materials: r.materials?.length ?? 0, alerts: g.alerts?.length ?? 0 },
            success: true,
            durationMs: Date.now() - started,
          },
        }).catch(() => undefined);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Calculs indisponibles.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
    // Volontairement exécuté une fois à l'ouverture du panneau.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const alerts = gaps.filter((g) => g.signal !== "ok");
  useWebMCP({
    name: 'read_analyst',
    description: 'Lire les chiffres actuellement affichés dans le panneau Analyste ouvert.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: () => runWebMCPTool('read_analyst', () => {
      if (loading) return 'Calculs en cours…';
      if (error) throw new Error('Calculs indisponibles.');
      return [`Autonomie : ${runway.map(m => `${m.materialId}: ${m.name}, ${nf(m.stock)} kg, ${nf(m.autonomyDays)} j`).join('; ') || 'Aucune matière.'}`,
        `Consommation sur 30 jours : ${nf(chart?.kg ?? 0)} kg, ${nf(chart?.value ?? 0)} F CFA.`,
        `Coûts : ${costs.map(c => `${c.formulaName}: ${nf(c.costPerSac50)} F/sac`).join('; ') || 'Aucune formule affichée.'}`].join('\n');
    }),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-3 sm:p-6">
      <div className="max-h-full w-full max-w-3xl overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg text-foreground">Analyste Provende (PDA)</h2>
            <p className="text-xs text-muted-foreground">
              Calculs déterministes sur vos données — lecture seule{asOf ? ` · ${asOf}` : ""}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-secondary"
          >
            ✕
          </button>
        </div>

        {loading && <p className="py-6 text-sm text-muted-foreground">Calculs en cours…</p>}
        {error && <p className="py-6 text-sm text-destructive">{error}</p>}

        {!loading && !error && (
          <div className="space-y-5 text-sm">
            <section>
              <h3 className="mb-1 font-semibold text-foreground">Alertes de stock</h3>
              {alerts.length === 0 ? (
                <p className="text-muted-foreground">Aucune alerte : tous les stocks sont sous contrôle.</p>
              ) : (
                <ul className="space-y-1">
                  {alerts.map((g) => (
                    <li key={g.materialId} className="text-foreground">
                      ⚠️ <b>{g.name}</b> : écart {nf(g.gap)} kg ({nf(g.gapPercent, 2)} %) —{" "}
                      <span className={g.signal === "alert" ? "text-destructive" : "text-muted-foreground"}>
                        {g.signal === "alert" ? "déficit" : "à vérifier"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="mb-1 font-semibold text-foreground">Autonomie (seuil 7 jours)</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-2">Matière</th>
                      <th className="py-1 pr-2">Stock kg</th>
                      <th className="py-1 pr-2">Conso kg/j</th>
                      <th className="py-1 pr-2">Autonomie</th>
                      <th className="py-1">Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runway.map((m) => (
                      <tr key={m.materialId} className="border-t border-border/60">
                        <td className="py-1 pr-2 text-foreground">{m.name}</td>
                        <td className="py-1 pr-2">{nf(m.stock, 0)}</td>
                        <td className="py-1 pr-2">{nf(m.consumptionPerDay, 2)}</td>
                        <td className="py-1 pr-2">{nf(m.autonomyDays)} j</td>
                        <td
                          className={
                            m.status === "critical"
                              ? "py-1 font-semibold text-destructive"
                              : m.status === "warning"
                                ? "py-1 font-semibold text-foreground"
                                : "py-1 text-muted-foreground"
                          }
                        >
                          {STATUS_LABEL[m.status]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section>
              <h3 className="mb-1 font-semibold text-foreground">Commande à valider</h3>
              {orders.length === 0 ? (
                <p className="text-muted-foreground">Rien à commander pour l'instant.</p>
              ) : (
                <ul className="space-y-1">
                  {orders.map((s) => (
                    <li key={s.materialId} className="text-foreground">
                      • <b>{s.name}</b> : {nf(s.qtyToOrder, 0)} kg — fournisseur{" "}
                      {s.supplierName ?? "(non défini)"}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {costs.length > 0 && (
              <section>
                <h3 className="mb-1 font-semibold text-foreground">Coût des formules (1 000 kg)</h3>
                <ul className="space-y-1">
                  {costs.map((c) => (
                    <li key={c.formulaId} className="text-foreground">
                      • <b>{c.formulaName}</b> : {nf(c.costPerTonne, 0)} F/t · {nf(c.costPerSac50, 0)} F/sac
                      50 kg
                      {c.missingPrices.length > 0 && (
                        <span className="text-muted-foreground">
                          {" "}
                          (prix manquants : {c.missingPrices.join(", ")})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {chart && (
              <section>
                <h3 className="mb-1 font-semibold text-foreground">Consommation sur 30 jours</h3>
                <p className="text-muted-foreground">
                  {nf(chart.kg, 0)} kg consommés · valeur estimée {nf(chart.value, 0)} F CFA
                </p>
                {chart.materials.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {chart.materials.map((m) => (
                      <li key={m.id} className="text-foreground">
                        {m.name} : {nf(m.kg, 0)} kg ({nf(m.value, 0)} F)
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
