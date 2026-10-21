-- LOCAL TEST SUPPORT ONLY. RECONSTRUCTION of the live baseline from the application code plus the
-- inspected facts: five tables, RLS enabled but not forced, broad anon grants, the owner policies
-- below, unique(choir_id,user_id), and a SATB check. Column types are inferred; confirm against the
-- live schema before deploying (see docs/SUPABASE_SECURITY.md, "Verify the baseline").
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
  lowest_note text, highest_note text, lowest_freq numeric, highest_freq numeric,
  tessitura_low text, tessitura_high text, tessitura_low_freq numeric, tessitura_high_freq numeric,
  speaking_range_low numeric, speaking_range_high numeric, comfort_zone_low numeric, comfort_zone_high numeric,
  average_pitch numeric, stability_score numeric, primary_voice_type text, secondary_voice_type text,
  confidence_score numeric, created_at timestamptz not null default now()
);
create table public.practice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exercise_type text, voice_type text, duration_seconds integer, notes_hit integer, notes_missed integer,
  accuracy_percentage numeric, avg_stability numeric, created_at timestamptz not null default now()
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
  section text not null check (section in ('Soprano','Alto','Tenor','Bass')),
  voice_type text not null,
  confidence_score numeric not null default 0,
  joined_at timestamptz not null default now(),
  unique (choir_id, user_id)
);

alter table public.profiles enable row level security;
alter table public.voice_assessments enable row level security;
alter table public.practice_sessions enable row level security;
alter table public.choir_groups enable row level security;
alter table public.choir_members enable row level security;

create policy "own profile" on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "own assessments" on public.voice_assessments for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own sessions" on public.practice_sessions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "choirs readable" on public.choir_groups for select to authenticated using (true);
create policy "choir admin writes" on public.choir_groups for all using (auth.uid() = admin_user_id) with check (auth.uid() = admin_user_id);
create policy "members readable" on public.choir_members for select to authenticated using (true);
create policy "members insert self" on public.choir_members for insert with check (auth.uid() = user_id);
create policy "members update self" on public.choir_members for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "members delete self" on public.choir_members for delete using (auth.uid() = user_id);

-- A pre-existing public function (stands in for e.g. a trigger helper) to prove the migration
-- revokes anon/PUBLIC execute without breaking authenticated callers.
create function public.zz_legacy_fn() returns int language sql as 'select 1';
