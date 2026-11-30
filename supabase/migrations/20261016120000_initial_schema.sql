-- Core Vocalizor schema for a new Supabase project.
-- Apply this before 20261017120000_security_hardening.sql.
-- User-owned tables are usable only by authenticated users and only for their own rows.
-- Choir tables start locked; the following hardening migration installs their final policies.

begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.voice_assessments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lowest_note text,
  highest_note text,
  lowest_freq numeric,
  highest_freq numeric,
  tessitura_low text,
  tessitura_high text,
  tessitura_low_freq numeric,
  tessitura_high_freq numeric,
  speaking_range_low numeric,
  speaking_range_high numeric,
  comfort_zone_low numeric,
  comfort_zone_high numeric,
  average_pitch numeric,
  stability_score numeric,
  primary_voice_type text,
  secondary_voice_type text,
  confidence_score numeric,
  created_at timestamptz not null default now()
);

create table public.practice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exercise_type text,
  voice_type text,
  duration_seconds integer,
  notes_hit integer,
  notes_missed integer,
  accuracy_percentage numeric,
  avg_stability numeric,
  created_at timestamptz not null default now()
);

create table public.choir_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  admin_user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.choir_members (
  id uuid primary key default gen_random_uuid(),
  choir_id uuid not null references public.choir_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  section text not null check (section in ('Soprano', 'Alto', 'Tenor', 'Bass')),
  voice_type text not null,
  confidence_score numeric not null default 0,
  joined_at timestamptz not null default now(),
  unique (choir_id, user_id)
);

create index voice_assessments_user_created_idx on public.voice_assessments (user_id, created_at desc);
create index practice_sessions_user_created_idx on public.practice_sessions (user_id, created_at desc);
create index choir_members_user_idx on public.choir_members (user_id);

alter table public.profiles enable row level security;
alter table public.voice_assessments enable row level security;
alter table public.practice_sessions enable row level security;
alter table public.choir_groups enable row level security;
alter table public.choir_members enable row level security;

create policy profiles_owner on public.profiles for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy assessments_owner on public.voice_assessments for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy practice_sessions_owner on public.practice_sessions for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- No client grants or policies for choir tables here. The next migration enables them safely.
revoke all on table public.profiles, public.voice_assessments, public.practice_sessions,
  public.choir_groups, public.choir_members from public, anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant insert (id, email, display_name, avatar_url) on public.profiles to authenticated;
grant update (display_name, avatar_url, updated_at) on public.profiles to authenticated;
grant select, insert on public.voice_assessments, public.practice_sessions to authenticated;

commit;
