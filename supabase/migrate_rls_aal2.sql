-- Double authentification : les politiques RLS exigent aal2 pour un compte qui a un second facteur.
--
-- Le serveur Express exige déjà aal2 (server/aalGuard.ts), mais un client qui parle directement à
-- Supabase (PostgREST, Realtime) avec une session aal1 n'était pas arrêté. Cette migration ajoute, sur
-- chaque table de `public` qui a des politiques, une politique RESTRICTIVE réservée au rôle `authenticated`.
-- Une politique restrictive s'ajoute (ET) aux politiques existantes : elle ne donne aucun droit, elle en retire.
--
-- Règle : session aal2, OU compte sans facteur vérifié. Un compte qui n'a pas activé la double
-- authentification n'est donc pas touché. Le rôle service (serveur) contourne la RLS et n'est pas concerné.
--
-- Retour arrière : voir la fin du fichier.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- security definer : `authenticated` ne peut pas lire auth.mfa_factors. search_path vide : tout est qualifié.
create or replace function private.aal2_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = auth.uid() and f.status = 'verified'
    );
$$;

revoke all on function private.aal2_ok() from public;
grant execute on function private.aal2_ok() to authenticated;

do $$
declare
  t record;
begin
  for t in
    select distinct p.tablename
    from pg_policies p
    join pg_class c on c.relname = p.tablename
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = p.schemaname
    where p.schemaname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists aal2_required on public.%I', t.tablename);
    execute format(
      'create policy aal2_required on public.%I as restrictive for all to authenticated '
      'using ((select private.aal2_ok())) with check ((select private.aal2_ok()))',
      t.tablename
    );
  end loop;
end
$$;

-- Retour arrière :
--   do $$ declare t record; begin
--     for t in select tablename from pg_policies where schemaname='public' and policyname='aal2_required' loop
--       execute format('drop policy aal2_required on public.%I', t.tablename);
--     end loop; end $$;
--   drop function private.aal2_ok();

-- Stockage : même politique sur storage.objects (tous les buckets, rôle authenticated). Le serveur passe
-- par la clé de service et n'est pas concerné ; les URL publiques d'un bucket public ne passent pas par la RLS.
drop policy if exists aal2_required on storage.objects;
create policy aal2_required on storage.objects as restrictive for all to authenticated
  using ((select private.aal2_ok())) with check ((select private.aal2_ok()));
-- Retour arrière : drop policy aal2_required on storage.objects;
