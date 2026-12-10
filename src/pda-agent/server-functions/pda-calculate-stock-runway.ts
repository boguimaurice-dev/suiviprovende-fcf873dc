// pda-calculate-stock-runway.ts
//
// Autonomie des stocks (PDA - outil "calculate_stock_runway").
// Pour chaque matière : stock actuel, consommation journalière récente,
// jours d'autonomie restants, seuil d'alerte et statut.
//
// Lecture seule : lecture uniquement des données de l'utilisateur.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { computeRunway, toPdaData } from "../logic/pda-core";

export const calculateStockRunway = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { windowDays?: number; thresholdDays?: number }) => {
    if (input?.windowDays !== undefined && input.windowDays < 1) {
      throw new Error("windowDays doit être >= 1");
    }
    if (input?.thresholdDays !== undefined && input.thresholdDays < 1) {
      throw new Error("thresholdDays doit être >= 1");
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
    const entries = computeRunway(pda, args);

    return {
      materials: entries.map((e) => ({
        ...e,
        // Infinity ne survit pas à la sérialisation JSON : on l'expose en null.
        autonomyDays: Number.isFinite(e.autonomyDays) ? e.autonomyDays : null,
      })),
      summary: {
        windowDays: args.windowDays ?? 14,
        thresholdDays: args.thresholdDays ?? 7,
      },
    };
  });
