// pda-generate-recharts-payload.ts
//
// Série temporelle pour les graphiques (PDA - outil
// "generate_recharts_payload") : consommation de matières par période et
// valeur estimée, au format attendu par Recharts.
//
// Lecture seule.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildChartPayload, toPdaData } from "../logic/pda-core";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const generateRechartsPayload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { from: string; to: string; grouping: string }) => {
    if (!ISO_DATE.test(input?.from ?? "") || !ISO_DATE.test(input?.to ?? "")) {
      throw new Error("from/to requis au format AAAA-MM-JJ");
    }
    if (input.from > input.to) throw new Error("from doit précéder to");
    const grouping = input.grouping === "day" || input.grouping === "week" ? input.grouping : "month";
    return { from: input.from, to: input.to, grouping };
  })
  .handler(async ({ data: args, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("app_data")
      .select("data")
      .eq("user_id", userId)
      .maybeSingle();

    const pda = toPdaData(row?.data ?? null);

    return buildChartPayload(pda, args.from, args.to, args.grouping);
  });
