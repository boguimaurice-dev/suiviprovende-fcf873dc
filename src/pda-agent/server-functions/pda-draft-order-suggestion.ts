// pda-draft-order-suggestion.ts
//
// Commande fournisseur brouillonnée (PDA - outil "draft_order_suggestion").
// Aucune écriture : la proposition est renvoyée à l'utilisateur, qui la
// valide lui-même (l'agent n'envoie jamais une commande seul).

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { proposeOrderSuggestion, toPdaData } from "../logic/pda-core";

export const draftOrderSuggestion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { windowDays?: number; thresholdDays?: number; minAutonomy?: number }) => {
    if (input?.windowDays !== undefined && input.windowDays < 1) {
      throw new Error("windowDays doit être >= 1");
    }
    if (input?.thresholdDays !== undefined && input.thresholdDays < 1) {
      throw new Error("thresholdDays doit être >= 1");
    }
    if (input?.minAutonomy !== undefined && input.minAutonomy < 0) {
      throw new Error("minAutonomy doit être >= 0");
    }
    return input;
  })
  .handler(async ({ data: args, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("app_data")
      .select("data")
      .eq("user_id", userId)
      .maybeSingle();

    const pda = toPdaData(row?.data ?? null);
    const result = proposeOrderSuggestion(pda, args);

    return {
      suggestions: result.suggestions.map((s) => ({
        ...s,
        autonomyDays: Number.isFinite(s.autonomyDays) ? s.autonomyDays : null,
      })),
      summary: result.summary,
    };
  });
