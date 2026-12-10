// pda-detect-consumption-gaps.ts
//
// Détection des écarts (PDA - outil "detect_consumption_gaps").
// Compare le stock réel compté (materials.stock) à la consommation théorique
// déduite du calendrier de production x mix des formules.
//
// Signal : ok | suspect | alert (alert quand |écart| >= alertPercent, ou
// écart négatif).
//
// Lecture seule : lecture uniquement des données de l'utilisateur.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { detectGaps, toPdaData } from "../logic/pda-core";

export const detectConsumptionGaps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { windowDays?: number; alertPercent?: number }) => {
    if (input?.alertPercent !== undefined && (input.alertPercent < 0 || input.alertPercent > 100)) {
      throw new Error("alertPercent doit être entre 0 et 100");
    }
    if (input?.windowDays !== undefined && input.windowDays < 1) {
      throw new Error("windowDays doit être >= 1");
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
    const entries = detectGaps(pda, args);

    return {
      entries,
      alerts: entries.filter((e) => e.signal === "alert"),
      summary: {
        windowDays: args.windowDays ?? 14,
        alertPercent: args.alertPercent ?? 5,
      },
    };
  });
