-- 2/3 — Tables de gouvernance : journal d'audit, historique d'abonnement, limitation de débit.
-- Idempotent : peut être rejoué sans erreur.

-- ============================================================
-- Journal d'audit (append-only)
-- ============================================================
create table if not exists public.audit_log (
  id bigserial primary key,
  acteur_id uuid,
  acteur_email text,
  action text not null,
  cible text,
  avant jsonb,
  apres jsonb,
  ip text,
  user_agent text,
  request_id text,
  cree_le timestamptz not null default now()
);

create index if not exists audit_log_cree_idx on public.audit_log (cree_le desc);
create index if not exists audit_log_acteur_idx on public.audit_log (acteur_id, cree_le desc);
create index if not exists audit_log_action_idx on public.audit_log (action, cree_le desc);

alter table public.audit_log enable row level security;

drop policy if exists "Audit lisible par les admins" on public.audit_log;
create policy "Audit lisible par les admins"
  on public.audit_log for select to authenticated
  using (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super-admin'));

-- Aucun client ne peut écrire, modifier ou supprimer une ligne d'audit.
-- L'écriture passe uniquement par le rôle service_role (serveur).
revoke insert, update, delete on public.audit_log from anon, authenticated;

-- ============================================================
-- Historique des crédits d'abonnement (l'argent ne s'écrase plus en silence)
-- ============================================================
create table if not exists public.subscription_events (
  id bigserial primary key,
  user_id uuid not null,
  ancien_paid_until timestamptz,
  nouveau_paid_until timestamptz,
  mois integer not null default 0 check (mois between 0 and 24),
  source text not null check (source in ('paystack', 'admin', 'webhook', 'system')),
  acteur_id uuid,
  reference text,
  note text not null default '',
  cle_idempotence text unique,
  cree_le timestamptz not null default now()
);

create index if not exists subscription_events_user_idx
  on public.subscription_events (user_id, cree_le desc);
create index if not exists subscription_events_cree_idx
  on public.subscription_events (cree_le desc);

alter table public.subscription_events enable row level security;

drop policy if exists "Historique lisible par le propriétaire" on public.subscription_events;
create policy "Historique lisible par le propriétaire"
  on public.subscription_events for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Historique lisible par les admins" on public.subscription_events;
create policy "Historique lisible par les admins"
  on public.subscription_events for select to authenticated
  using (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super-admin'));

revoke insert, update, delete on public.subscription_events from anon, authenticated;

-- ============================================================
-- Demandes d'action admin (double validation / four-eyes)
-- ============================================================
create table if not exists public.admin_requests (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('subscription_credit')),
  payload jsonb not null,
  requester_id uuid not null,
  requester_email text,
  approver_id uuid,
  state text not null default 'pending'
    check (state in ('pending', 'approved', 'rejected', 'executed')),
  motif_rejet text not null default '',
  cle_idempotence text unique,
  cree_le timestamptz not null default now(),
  decide_le timestamptz,
  constraint pas_auto_validation check (approver_id is null or approver_id <> requester_id)
);

create index if not exists admin_requests_state_idx
  on public.admin_requests (state, cree_le desc);

alter table public.admin_requests enable row level security;

drop policy if exists "Demandes lisibles par les admins" on public.admin_requests;
create policy "Demandes lisibles par les admins"
  on public.admin_requests for select to authenticated
  using (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super-admin'));

revoke insert, update, delete on public.admin_requests from anon, authenticated;

-- ============================================================
-- Limitation de débit persistante (aucun Redis nécessaire)
-- ============================================================
create table if not exists public.rate_limits (
  cle text primary key,
  fenetre_debut timestamptz not null default now(),
  compteur integer not null default 0
);

revoke all on public.rate_limits from anon, authenticated;

create or replace function public.rate_limit_hit(
  p_cle text,
  p_max integer,
  p_fenetre_s integer
)
returns table (allowed boolean, restant integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_compteur integer;
  v_debut timestamptz;
begin
  if p_max is null or p_max < 1 or p_fenetre_s is null or p_fenetre_s < 1 then
    raise exception 'parametres de limitation invalides';
  end if;

  insert into public.rate_limits (cle, fenetre_debut, compteur)
  values (p_cle, now(), 1)
  on conflict (cle) do update
    set compteur = case
          when public.rate_limits.fenetre_debut < now() - make_interval(secs => p_fenetre_s) then 1
          else public.rate_limits.compteur + 1
        end,
        fenetre_debut = case
          when public.rate_limits.fenetre_debut < now() - make_interval(secs => p_fenetre_s) then now()
          else public.rate_limits.fenetre_debut
        end
  returning public.rate_limits.compteur, public.rate_limits.fenetre_debut
  into v_compteur, v_debut;

  return query
    select v_compteur <= p_max,
           greatest(p_max - v_compteur, 0),
           v_debut + make_interval(secs => p_fenetre_s);
end;
$$;

revoke all on function public.rate_limit_hit(text, integer, integer) from public;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

-- Purge des compteurs anciens (appelable par le serveur ou un cron)
create or replace function public.rate_limit_purge(p_avant_s integer default 86400)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_n integer;
begin
  delete from public.rate_limits
   where fenetre_debut < now() - make_interval(secs => greatest(p_avant_s, 60));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.rate_limit_purge(integer) from public;
grant execute on function public.rate_limit_purge(integer) to service_role;
