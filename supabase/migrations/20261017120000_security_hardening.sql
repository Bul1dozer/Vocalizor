-- Vocalizor security hardening.
-- Apply with the Supabase CLI (`supabase db push`) or paste into the SQL editor. Review
-- docs/SUPABASE_SECURITY.md first and run supabase/queries/verify_live_baseline.sql before applying.
--
-- What this does:
--   1. Removes every anon privilege on the application tables and tightens `authenticated`.
--   2. Stops future tables/functions from being granted to anon/PUBLIC automatically.
--   3. Replaces the choir_groups / choir_members policies (read by admin and members only).
--   4. Removes direct client INSERT on choir_members; membership is created only by validated invitation RPCs.
--   5. Adds choir_invitations (hashed token, expiry, single use, intended-recipient check).
-- It does NOT touch the owner policies on profiles, voice_assessments or practice_sessions.
-- It does NOT enable FORCE ROW LEVEL SECURITY (see docs/SUPABASE_SECURITY.md, "Decisions").

begin;

-- ---------------------------------------------------------------------------------------------
-- 1. Default privileges first, so objects created below do not inherit broad grants.
-- ---------------------------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
-- Functions are executable by PUBLIC by default; remove that for functions this role creates from now on.
alter default privileges revoke execute on functions from public;

-- Supabase's platform role also has default privileges. Only a sufficiently privileged runner can change them.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    begin
      alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated;
      alter default privileges for role supabase_admin in schema public revoke all on sequences from anon, authenticated;
      alter default privileges for role supabase_admin in schema public revoke all on functions from anon, authenticated;
    exception when insufficient_privilege then
      raise notice 'Could not alter default privileges for supabase_admin; run that part as a role that can.';
    end;
  end if;
end $$;

-- Existing functions in public: no PUBLIC/anon execute, authenticated and service_role keep it.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and pg_get_userbyid(p.proowner) = current_user
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Schema changes needed by the new model (all additive or constraint-relaxing).
-- ---------------------------------------------------------------------------------------------
alter table public.choir_members add column if not exists share_voice_summary boolean not null default false;
-- voice_type / confidence_score are now copied from the member's own latest assessment, only when they opt in.
alter table public.choir_members alter column voice_type drop not null;
alter table public.choir_members alter column confidence_score drop not null;
alter table public.choir_members alter column confidence_score drop default;
comment on column public.choir_members.confidence_score is
  'Heuristic match score copied from the member''s own latest assessment when share_voice_summary is true. Never client-editable and not a statistical probability.';
comment on column public.choir_members.voice_type is
  'Suggested voice category copied from the member''s own latest assessment when share_voice_summary is true. Never client-editable.';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'choir_members_confidence_range' and conrelid = 'public.choir_members'::regclass) then
    -- NOT VALID: enforced for new/changed rows without failing on any legacy rows.
    alter table public.choir_members add constraint choir_members_confidence_range
      check (confidence_score is null or (confidence_score >= 0 and confidence_score <= 100)) not valid;
  end if;
end $$;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.choir_invitations (
  id uuid primary key default gen_random_uuid(),
  choir_id uuid not null references public.choir_groups(id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) <= 254),
  section text not null check (section in ('Soprano','Alto','Tenor','Bass')),
  token_hash bytea not null unique,
  status text not null default 'pending' check (status in ('pending','accepted','declined','revoked','expired')),
  invited_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  accepted_by uuid references public.profiles(id) on delete set null
);
-- At most one live invitation per choir and address: prevents repeated invitations.
create unique index if not exists choir_invitations_one_pending
  on public.choir_invitations (choir_id, email) where status = 'pending';
create index if not exists choir_invitations_choir_idx on public.choir_invitations (choir_id);
alter table public.choir_invitations enable row level security;

-- ---------------------------------------------------------------------------------------------
-- 3. Table privileges. Start from nothing, then grant only what the application needs.
-- ---------------------------------------------------------------------------------------------
revoke all on table public.profiles, public.voice_assessments, public.practice_sessions,
  public.choir_groups, public.choir_members, public.choir_invitations from public, anon, authenticated;
-- Column-level privileges survive a table-level revoke, so clear those explicitly too.
revoke all (id, email, display_name, avatar_url, created_at, updated_at) on public.profiles from public, anon, authenticated;

-- profiles: read/insert/update own row (owner policy unchanged). No delete: account removal goes through auth.
grant select on public.profiles to authenticated;
grant insert (id, email, display_name, avatar_url) on public.profiles to authenticated;
grant update (display_name, avatar_url, updated_at) on public.profiles to authenticated;

-- assessments and sessions: append-only records the application never edits or deletes (owner policies unchanged).
grant select, insert on public.voice_assessments to authenticated;
grant select, insert on public.practice_sessions to authenticated;

-- choir_groups: admin_user_id is fixed at creation; only the name may change.
grant select on public.choir_groups to authenticated;
grant insert (name, admin_user_id) on public.choir_groups to authenticated;
grant update (name) on public.choir_groups to authenticated;
grant delete on public.choir_groups to authenticated;

-- choir_members: no INSERT (RPC only). Admins may change a member's section; nothing else is updatable.
grant select on public.choir_members to authenticated;
grant update (section) on public.choir_members to authenticated;
grant delete on public.choir_members to authenticated;

-- choir_invitations: admins may list invitations (never the token hash). All writes go through RPCs.
grant select (id, choir_id, email, section, status, invited_by, created_at, expires_at, responded_at, accepted_by)
  on public.choir_invitations to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Helper functions used by policies. SECURITY DEFINER so policy evaluation cannot recurse into RLS.
--    Fixed empty search_path, fully qualified names, no anon/PUBLIC execute.
-- ---------------------------------------------------------------------------------------------
create or replace function public.is_choir_admin(p_choir_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.choir_groups g
    where g.id = p_choir_id and g.admin_user_id = (select auth.uid())
  );
$$;

create or replace function public.is_choir_member(p_choir_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.choir_members m
    where m.choir_id = p_choir_id and m.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_choir_admin(uuid), public.is_choir_member(uuid) from public, anon;
grant execute on function public.is_choir_admin(uuid), public.is_choir_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Policies. Replace every existing policy on the two choir tables (their live names are not
--    assumed), then create the intended ones. Policies on the other tables are left untouched.
-- ---------------------------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in ('choir_groups','choir_members','choir_invitations')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- choir_groups: visible to its admin and its members only. No public discovery.
create policy choir_groups_select on public.choir_groups for select to authenticated
  using (admin_user_id = (select auth.uid()) or public.is_choir_member(id));
create policy choir_groups_insert on public.choir_groups for insert to authenticated
  with check (admin_user_id = (select auth.uid()));
create policy choir_groups_update on public.choir_groups for update to authenticated
  using (admin_user_id = (select auth.uid())) with check (admin_user_id = (select auth.uid()));
create policy choir_groups_delete on public.choir_groups for delete to authenticated
  using (admin_user_id = (select auth.uid()));

-- choir_members: a person sees their own membership; an admin sees their choir's memberships.
-- Other members see the roster only through get_choir_roster (display names, never emails).
create policy choir_members_select on public.choir_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_choir_admin(choir_id));
create policy choir_members_update_section on public.choir_members for update to authenticated
  using (public.is_choir_admin(choir_id)) with check (public.is_choir_admin(choir_id));
create policy choir_members_delete on public.choir_members for delete to authenticated
  using (user_id = (select auth.uid()) or public.is_choir_admin(choir_id));
-- Intentionally no INSERT policy: clients cannot create memberships.

create policy choir_invitations_select on public.choir_invitations for select to authenticated
  using (public.is_choir_admin(choir_id));
-- Intentionally no write policies: invitations are created and consumed only by the RPCs below.

-- ---------------------------------------------------------------------------------------------
-- 6. Invitation workflow (RPCs). All SECURITY DEFINER with fixed search_path; every one checks auth.uid().
--    Error messages are stable codes for the client. Wrong recipient, unverified email, expired,
--    used and unknown tokens all return the same 'invitation_invalid' so nothing is revealed.
-- ---------------------------------------------------------------------------------------------
create or replace function private.caller_invitation(p_token text, p_lock boolean default false)
returns public.choir_invitations language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  inv public.choir_invitations;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_token is null or char_length(p_token) < 32 or char_length(p_token) > 200 then
    raise exception 'invitation_invalid' using errcode = 'P0001';
  end if;
  -- Only a confirmed email address can claim an invitation.
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'invitation_invalid' using errcode = 'P0001'; end if;

  if p_lock then
    select * into inv from public.choir_invitations i where i.token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  else
    select * into inv from public.choir_invitations i where i.token_hash = sha256(convert_to(p_token, 'UTF8'));
  end if;
  if not found or inv.status <> 'pending' or inv.expires_at <= now() or inv.email <> v_email then
    raise exception 'invitation_invalid' using errcode = 'P0001';
  end if;
  return inv;
end $$;
revoke all on function private.caller_invitation(text, boolean) from public, anon, authenticated;

create or replace function public.create_choir_invitation(p_choir_id uuid, p_email text, p_section text, p_valid_days int default 7)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text;
  v_days int := least(greatest(coalesce(p_valid_days, 7), 1), 30);
  v_id uuid;
  v_exp timestamptz;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not public.is_choir_admin(p_choir_id) then raise exception 'not_authorized' using errcode = '42501'; end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  if p_section is null or p_section not in ('Soprano','Alto','Tenor','Bass') then
    raise exception 'invalid_section' using errcode = '22023';
  end if;
  if (select count(*) from public.choir_invitations i where i.choir_id = p_choir_id and i.status = 'pending' and i.expires_at > now()) >= 200 then
    raise exception 'too_many_pending' using errcode = 'P0001';
  end if;

  -- An expired invitation must not block a fresh one.
  update public.choir_invitations i set status = 'expired', responded_at = now()
    where i.choir_id = p_choir_id and i.email = v_email and i.status = 'pending' and i.expires_at <= now();

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_exp := now() + make_interval(days => v_days);
  begin
    insert into public.choir_invitations (choir_id, email, section, token_hash, invited_by, expires_at)
    values (p_choir_id, v_email, p_section, sha256(convert_to(v_token, 'UTF8')), v_uid, v_exp)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'invitation_already_pending' using errcode = 'P0001';
  end;
  -- The raw token exists only in this return value; only its hash is stored.
  return query select v_id, v_token, v_exp;
end $$;

create or replace function public.revoke_choir_invitation(p_invitation_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_choir uuid; v_count int;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select i.choir_id into v_choir from public.choir_invitations i where i.id = p_invitation_id;
  if v_choir is null or not public.is_choir_admin(v_choir) then raise exception 'not_authorized' using errcode = '42501'; end if;
  update public.choir_invitations i set status = 'revoked', responded_at = now() where i.id = p_invitation_id and i.status = 'pending';
  get diagnostics v_count = row_count;
  return v_count > 0;
end $$;

create or replace function public.preview_choir_invitation(p_token text)
returns table (choir_name text, section text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare inv public.choir_invitations;
begin
  inv := private.caller_invitation(p_token, false);
  return query select g.name, inv.section, inv.expires_at from public.choir_groups g where g.id = inv.choir_id;
end $$;

create or replace function public.accept_choir_invitation(p_token text, p_share_summary boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  inv public.choir_invitations;
  v_uid uuid := auth.uid();
  v_type text; v_score numeric;
begin
  inv := private.caller_invitation(p_token, true);
  if coalesce(p_share_summary, false) then
    select a.primary_voice_type, a.confidence_score into v_type, v_score
      from public.voice_assessments a where a.user_id = v_uid order by a.created_at desc limit 1;
  end if;
  insert into public.choir_members (choir_id, user_id, section, voice_type, confidence_score, share_voice_summary)
  values (inv.choir_id, v_uid, inv.section, v_type, v_score, coalesce(p_share_summary, false))
  on conflict (choir_id, user_id) do nothing; -- already a member: keep the existing row, still consume the invitation
  update public.choir_invitations i set status = 'accepted', responded_at = now(), accepted_by = v_uid where i.id = inv.id;
  return inv.choir_id;
end $$;

create or replace function public.decline_choir_invitation(p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare inv public.choir_invitations;
begin
  inv := private.caller_invitation(p_token, true);
  update public.choir_invitations i set status = 'declined', responded_at = now() where i.id = inv.id;
  return true;
end $$;

-- Roster for admins and members of one choir. Display names only: never emails. The voice summary
-- is shown only to the choir admin (and the member themself), and only if that member opted in.
create or replace function public.get_choir_roster(p_choir_id uuid)
returns table (user_id uuid, display_name text, section text, voice_type text, confidence_score numeric, joined_at timestamptz, is_you boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_admin boolean;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  v_admin := public.is_choir_admin(p_choir_id);
  if not v_admin and not public.is_choir_member(p_choir_id) then raise exception 'not_authorized' using errcode = '42501'; end if;
  return query
    select m.user_id,
           coalesce(nullif(btrim(p.display_name), ''), 'Singer'),
           m.section::text,
           case when m.share_voice_summary and (v_admin or m.user_id = v_uid) then m.voice_type::text end,
           case when m.share_voice_summary and (v_admin or m.user_id = v_uid) then m.confidence_score::numeric end,
           m.joined_at,
           m.user_id = v_uid
    from public.choir_members m
    left join public.profiles p on p.id = m.user_id
    where m.choir_id = p_choir_id
    order by m.section, m.joined_at;
end $$;

-- A member decides whether the choir admin may see their latest voice summary.
create or replace function public.set_my_choir_sharing(p_choir_id uuid, p_share boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_type text; v_score numeric; v_count int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if coalesce(p_share, false) then
    select a.primary_voice_type, a.confidence_score into v_type, v_score
      from public.voice_assessments a where a.user_id = v_uid order by a.created_at desc limit 1;
  end if;
  update public.choir_members m
     set share_voice_summary = coalesce(p_share, false), voice_type = v_type, confidence_score = v_score
   where m.choir_id = p_choir_id and m.user_id = v_uid;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'not_authorized' using errcode = '42501'; end if;
  return true;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.create_choir_invitation(uuid, text, text, int)',
    'public.revoke_choir_invitation(uuid)',
    'public.preview_choir_invitation(text)',
    'public.accept_choir_invitation(text, boolean)',
    'public.decline_choir_invitation(text)',
    'public.get_choir_roster(uuid)',
    'public.set_my_choir_sharing(uuid, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Make PostgREST pick up the new functions and table immediately (no-op outside Supabase).
notify pgrst, 'reload schema';

commit;
