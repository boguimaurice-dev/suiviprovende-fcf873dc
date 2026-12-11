// Limitation de débit persistante, adossée à Postgres (fonction rate_limit_hit).
// Aucun Redis nécessaire : le compteur survit aux redémarrages serverless.

export type RateLimitResult = { allowed: boolean; degraded: boolean };

type RpcFn = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

function getRpc(client: unknown): RpcFn | null {
  const rpc = (client as { rpc?: unknown } | null)?.rpc;
  return typeof rpc === "function" ? (rpc as RpcFn) : null;
}

/**
 * Incrémente le compteur et refuse au-delà du seuil.
 * Si la fonction SQL est absente ou en erreur, on laisse passer en le signalant
 * (`degraded`) : la migration doit être appliquée, mais une panne de la
 * limitation ne doit pas couper la production.
 */
export async function checkRateLimit(
  client: unknown,
  key: string,
  max: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const rpc = getRpc(client);
  if (!rpc) {
    console.error("[rate-limit] client sans rpc: limitation ignorée");
    return { allowed: true, degraded: true };
  }
  try {
    const { data, error } = await rpc("rate_limit_hit", {
      p_cle: key,
      p_max: max,
      p_fenetre_s: windowSeconds,
    });
    if (error) {
      console.error("[rate-limit] fonction indisponible:", error.message);
      return { allowed: true, degraded: true };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { allowed?: boolean } | null;
    return { allowed: row?.allowed !== false, degraded: false };
  } catch (error) {
    console.error("[rate-limit] erreur:", error instanceof Error ? error.message : error);
    return { allowed: true, degraded: true };
  }
}

/** Variante qui lève une erreur générique (aucun indice sur le compte visé). */
export async function enforceRateLimit(
  client: unknown,
  key: string,
  max: number,
  windowSeconds: number,
  message = "Trop de tentatives, réessayez dans une minute.",
): Promise<void> {
  const result = await checkRateLimit(client, key, max, windowSeconds);
  if (!result.allowed) throw new Error(message);
}
