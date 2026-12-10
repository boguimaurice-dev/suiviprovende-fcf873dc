// pda-agent-logs.ts
//
// Trace des actions de l'agent (PDA - outil "log_agent_action").
// Écrit uniquement dans la clé `agent_logs` des données du compte : aucune
// donnée métier (stocks, formules, production) n'est modifiée.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { toPdaData } from "../logic/pda-core";

const MAX_LOGS = 500;

export const logAgentAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      tool: string;
      sessionId?: string;
      params: unknown;
      result: unknown;
      success: boolean;
      durationMs?: number;
    }) => {
      if (!input?.tool) throw new Error("tool requis");
      return input;
    },
  )
  .handler(async ({ data: args, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("app_data")
      .select("data")
      .eq("user_id", userId)
      .maybeSingle();

    const payload = toPdaData(row?.data ?? null) as Record<string, unknown>;
    const existing = payload["agent_logs"];
    const logs = Array.isArray(existing) ? [...existing] : [];

    const entry = {
      id: crypto.randomUUID(),
      tool: args.tool,
      sessionId: args.sessionId ?? null,
      success: args.success,
      durationMs: args.durationMs ?? 0,
      timestamp: new Date().toISOString(),
      params: args.params ?? {},
      result: args.result ?? null,
    };
    logs.unshift(entry);
    if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;

    payload["agent_logs"] = logs;

    const { error } = await supabase
      .from("app_data")
      .upsert({ user_id: userId, data: payload as never }, { onConflict: "user_id" });
    if (error) {
      console.error("[pda-agent] impossible d'enregistrer la trace:", error.message);
    }

    return { ok: !error, count: logs.length, entry };
  });
