// pda-calculate-formula-costs.ts
//
// Pondération de coût (PDA - outil "calculate_formula_costs").
// Renvoie le coût unitaire par kg, sac de 50 kg et tonne ainsi que les
// ingrédients qui composent la formule, d'après les derniers prix d'achat.
//
// Lecture seule : aucune modification des données de l'utilisateur.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { calculateFormulaCost, resolveFormulas, resolveMaterials, toPdaData } from "../logic/pda-core";

export const calculateFormulaCosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { formulaId: string; batchQtyKg?: number }) => {
    if (!input?.formulaId) throw new Error("formulaId requis");
    if (input?.batchQtyKg !== undefined && input.batchQtyKg <= 0) {
      throw new Error("batchQtyKg doit être > 0");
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
    const formula = resolveFormulas(pda).find((f) => f.id === args.formulaId);
    if (!formula) throw new Error(`Formulation inconnue : ${args.formulaId}`);

    return calculateFormulaCost(formula, resolveMaterials(pda), args.batchQtyKg ?? 1000);
  });
