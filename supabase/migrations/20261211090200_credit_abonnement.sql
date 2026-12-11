-- 3/3 — Crédit d'abonnement atomique, idempotent et tracé.
-- Toute écriture de paid_until passe par cette fonction : verrou de ligne,
-- événement d'historique, entrée d'audit, et refus si la clé a déjà servi.

create or replace function public.subscription_credit(
  p_user uuid,
  p_mois integer,
  p_source text,
  p_acteur_id uuid,
  p_cle_idempotence text,
  p_reference text default null,
  p_note text default ''
)
returns table (nouveau_paid_until timestamptz, deja_traite boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ancien timestamptz;
  v_base timestamptz;
  v_nouveau timestamptz;
  v_existant public.subscription_events;
begin
  if p_user is null then
    raise exception 'utilisateur requis';
  end if;
  if p_mois is null or p_mois < 0 or p_mois > 24 then
    raise exception 'nombre de mois invalide';
  end if;
  if p_source not in ('paystack', 'admin', 'webhook', 'system') then
    raise exception 'source invalide';
  end if;

  -- Idempotence : une clé déjà utilisée renvoie le résultat existant.
  if p_cle_idempotence is not null then
    select * into v_existant
      from public.subscription_events
     where cle_idempotence = p_cle_idempotence;
    if found then
      return query select v_existant.nouveau_paid_until, true;
      return;
    end if;
  end if;

  -- Verrou de la ligne d'abonnement (crée la ligne au besoin).
  insert into public.subscriptions (user_id, paid_until)
  values (p_user, null)
  on conflict (user_id) do nothing;

  select paid_until into v_ancien
    from public.subscriptions
   where user_id = p_user
   for update;

  v_base := greatest(coalesce(v_ancien, now()), now());
  v_nouveau := case when p_mois > 0
                    then v_base + make_interval(months => p_mois)
                    else coalesce(v_ancien, v_base)
               end;

  update public.subscriptions
     set paid_until = v_nouveau
   where user_id = p_user;

  insert into public.subscription_events (
    user_id, ancien_paid_until, nouveau_paid_until, mois, source,
    acteur_id, reference, note, cle_idempotence
  ) values (
    p_user, v_ancien, v_nouveau, p_mois, p_source,
    p_acteur_id, p_reference, coalesce(p_note, ''), p_cle_idempotence
  );

  insert into public.audit_log (acteur_id, action, cible, avant, apres, request_id)
  values (
    p_acteur_id,
    'subscription.credit',
    p_user::text,
    jsonb_build_object('paid_until', v_ancien),
    jsonb_build_object('paid_until', v_nouveau, 'mois', p_mois, 'source', p_source),
    p_cle_idempotence
  );

  return query select v_nouveau, false;
end;
$$;

revoke all on function public.subscription_credit(uuid, integer, text, uuid, text, text, text) from public;
grant execute on function public.subscription_credit(uuid, integer, text, uuid, text, text, text) to service_role;

-- Interdit toute écriture directe de paid_until par un client :
-- seul le serveur (service_role) ou la fonction ci-dessus peut le faire.
revoke update (paid_until) on public.subscriptions from anon, authenticated;
