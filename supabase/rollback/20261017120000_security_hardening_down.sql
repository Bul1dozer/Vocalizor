-- Rollback for 20261017120000_security_hardening.sql.
--
-- WARNING: this restores the PREVIOUS, less secure choir policies and authenticated grants so the old
-- application build keeps working. It deliberately does NOT restore anon grants (signed-out access to
-- private data was never needed). If you truly must, the last block is commented out.
-- Pending invitations are deleted (the table is dropped). Existing memberships are kept.
-- Prefer rolling forward with a fix. Before applying the up migration, save the output of
-- supabase/queries/verify_live_baseline.sql so you can compare grants and policies after a rollback.

begin;

drop function if exists public.set_my_choir_sharing(uuid, boolean);
drop function if exists public.get_choir_roster(uuid);
drop function if exists public.decline_choir_invitation(text);
drop function if exists public.accept_choir_invitation(text, boolean);
drop function if exists public.preview_choir_invitation(text);
drop function if exists public.revoke_choir_invitation(uuid);
drop function if exists public.create_choir_invitation(uuid, text, text, int);
drop function if exists private.caller_invitation(text, boolean);

drop table if exists public.choir_invitations;

do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in ('choir_groups','choir_members')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- The policy helpers can only be dropped once no policy references them.
drop function if exists public.is_choir_member(uuid);
drop function if exists public.is_choir_admin(uuid);
drop schema if exists private; -- empty after the drops above; fails safely if something else lives there

-- Previous policies, as inspected before the migration.
create policy "choirs readable" on public.choir_groups for select to authenticated using (true);
create policy "choir admin writes" on public.choir_groups for all
  using (auth.uid() = admin_user_id) with check (auth.uid() = admin_user_id);
create policy "members readable" on public.choir_members for select to authenticated using (true);
create policy "members insert self" on public.choir_members for insert with check (auth.uid() = user_id);
create policy "members update self" on public.choir_members for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "members delete self" on public.choir_members for delete using (auth.uid() = user_id);

-- Previous authenticated grants.
grant all on table public.profiles, public.voice_assessments, public.practice_sessions,
  public.choir_groups, public.choir_members to authenticated;

-- voice_type / confidence_score were NOT NULL before; re-adding that is only safe if no row is null.
-- alter table public.choir_members alter column voice_type set not null;
-- alter table public.choir_members alter column confidence_score set not null;
-- alter table public.choir_members alter column confidence_score set default 0;
alter table public.choir_members drop constraint if exists choir_members_confidence_range;
-- share_voice_summary is left in place (additive, harmless). Drop it only if you are sure:
-- alter table public.choir_members drop column share_voice_summary;

-- DANGEROUS and not recommended: restoring the old anon grants.
-- grant all on table public.profiles, public.voice_assessments, public.practice_sessions,
--   public.choir_groups, public.choir_members to anon;

notify pgrst, 'reload schema';
commit;
