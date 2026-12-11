-- 1/3 — Rôle super-admin
-- À exécuter SEUL (ALTER TYPE ... ADD VALUE ne peut pas être utilisé dans la
-- même transaction que son premier usage).

alter type public.app_role add value if not exists 'super-admin';
