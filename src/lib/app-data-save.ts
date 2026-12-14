import { supabase } from "@/integrations/supabase/client";

export type AppDoc = Record<string, unknown>;
export type SaveOutcome =
  | { kind: "saved"; version: string }
  // Les données du compte ont changé ailleurs (agent, autre onglet, autre appareil) : rien n'a été écrasé.
  | { kind: "conflict"; data: AppDoc | null; version: string | null }
  | { kind: "refused" }
  | { kind: "error" };

const isRefusal = (message: string) => /row-level security|policy/i.test(message);

/**
 * Enregistre les données du compte seulement si elles n'ont pas changé depuis
 * la version connue de cet écran (updated_at). Sinon rien n'est écrit et la
 * version actuelle est renvoyée pour recharger l'écran.
 */
export async function saveOwnAppData(userId: string, data: AppDoc, known: string | null): Promise<SaveOutcome> {
  if (known === null) {
    const { data: created, error } = await supabase
      .from("app_data")
      .insert({ user_id: userId, data: data as never })
      .select("updated_at")
      .maybeSingle();
    if (created?.updated_at) return { kind: "saved", version: created.updated_at };
    if (error && isRefusal(error.message)) return { kind: "refused" };
    if (error && error.code !== "23505") return { kind: "error" };
  } else {
    const { data: saved, error } = await supabase
      .from("app_data")
      .update({ data: data as never })
      .eq("user_id", userId)
      .eq("updated_at", known)
      .select("updated_at");
    if (error) return isRefusal(error.message) ? { kind: "refused" } : { kind: "error" };
    const version = saved?.[0]?.updated_at;
    if (version) return { kind: "saved", version };
  }
  // Aucune ligne écrite : soit les données ont changé ailleurs, soit l'écriture n'est pas autorisée.
  const { data: row, error } = await supabase
    .from("app_data")
    .select("data, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return { kind: "error" };
  const version = row?.updated_at ?? null;
  if (version === known) return { kind: "refused" };
  return { kind: "conflict", data: (row?.data ?? null) as AppDoc | null, version };
}
