// Écriture du journal d'audit côté serveur (service_role).
// Aucune donnée secrète n'y entre : identifiants, action, avant/après, IP.

export type AuditEntry = {
  acteurId?: string | null;
  acteurEmail?: string | null;
  action: string;
  cible?: string | null;
  avant?: unknown;
  apres?: unknown;
  requestId?: string | null;
};

// Forme minimale attendue d'un client Supabase pour l'audit : une seule table.
type AuditClient = {
  from: (table: "audit_log") => {
    insert: (row: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
  };
};

/** Métadonnées de la requête courante (IP, user-agent), sans jamais échouer. */
export async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    const req = getRequest();
    const headers = req?.headers;
    if (!headers) return { ip: null, userAgent: null };
    const forwarded = headers.get("x-forwarded-for") ?? "";
    const ip = forwarded.split(",")[0]?.trim() || headers.get("x-real-ip") || null;
    return { ip: ip ? ip.slice(0, 64) : null, userAgent: headers.get("user-agent")?.slice(0, 200) ?? null };
  } catch {
    return { ip: null, userAgent: null };
  }
}

/**
 * Écrit une ligne d'audit. Ne lève jamais : une panne d'audit ne doit pas
 * bloquer une opération métier déjà validée, mais elle est tracée en console.
 */
export async function writeAudit(client: unknown, entry: AuditEntry): Promise<void> {
  try {
    const db = client as AuditClient | null;
    if (!db || typeof db.from !== "function") {
      console.error("[audit] client invalide: entrée ignorée", entry.action);
      return;
    }
    const meta = await requestMeta();
    const { error } = await db.from("audit_log").insert({
      acteur_id: entry.acteurId ?? null,
      acteur_email: entry.acteurEmail ?? null,
      action: entry.action,
      cible: entry.cible ?? null,
      avant: entry.avant ?? null,
      apres: entry.apres ?? null,
      ip: meta.ip,
      user_agent: meta.userAgent,
      request_id: entry.requestId ?? null,
    });
    if (error) console.error("[audit] insertion impossible:", error.message);
  } catch (error) {
    console.error("[audit] erreur inattendue:", error instanceof Error ? error.message : error);
  }
}
