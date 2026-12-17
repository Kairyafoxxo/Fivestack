-- FiveStack database schema. Paste this whole file into the Supabase SQL editor
-- (Dashboard -> SQL Editor -> New query -> Run). Safe to re-run.

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------ profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text not null default 'player',
  riot_id text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username)
  values (new.id, coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------------ teams
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users on delete cascade,
  invite_code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 8)),
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  team_id uuid references public.teams on delete cascade,
  user_id uuid references auth.users on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create or replace function public.is_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where team_id = t and user_id = auth.uid())
$$;

-- Can the current user see/edit a row that belongs to a team (or to them personally)?
create or replace function public.can_access(t uuid, owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when t is null then owner = auth.uid() else public.is_member(t) end
$$;

create or replace function public.create_team(team_name text) returns public.teams
language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  insert into teams (name, owner_id) values (team_name, auth.uid()) returning * into t;
  insert into team_members (team_id, user_id, role) values (t.id, auth.uid(), 'owner');
  return t;
end $$;

create or replace function public.join_team(code text) returns public.teams
language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  select * into t from teams where invite_code = upper(trim(code));
  if t.id is null then raise exception 'Invite code not found'; end if;
  insert into team_members (team_id, user_id) values (t.id, auth.uid()) on conflict do nothing;
  return t;
end $$;

create or replace function public.regenerate_invite(t uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(md5(gen_random_uuid()::text), 1, 8));
begin
  update teams set invite_code = c where id = t and owner_id = auth.uid();
  return c;
end $$;

-- ------------------------------------------------------------------ content
-- team_id null = personal; otherwise shared with every member of that team.
create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references public.teams on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  parent_id uuid references public.folders on delete cascade,
  kind text not null check (kind in ('lineup', 'plan')),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.lineups (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references public.teams on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  folder_id uuid references public.folders on delete set null,
  title text not null,
  map text not null,
  agent text not null,
  ability text not null,
  side text not null default 'atk' check (side in ('atk', 'def', 'any')),
  site text,
  from_x real, from_y real,
  to_x real, to_y real,
  description text not null default '',
  media jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references public.teams on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  folder_id uuid references public.folders on delete set null,
  title text not null,
  map text not null,
  side text not null default 'atk' check (side in ('atk', 'def')),
  data jsonb not null default '{"steps":[]}',
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.clips (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references public.teams on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  storage_path text not null,
  size bigint,
  map text,
  created_at timestamptz not null default now()
);

create table if not exists public.vods (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references public.teams on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  source_kind text not null check (source_kind in ('upload', 'youtube', 'url')),
  source text not null,
  map text,
  result text,
  created_at timestamptz not null default now()
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  target_kind text not null check (target_kind in ('vod', 'clip')),
  target_id uuid not null,
  team_id uuid references public.teams on delete cascade,
  author_id uuid not null default auth.uid() references auth.users on delete cascade,
  t real not null default 0,
  body text not null default '',
  drawing jsonb,
  created_at timestamptz not null default now()
);
create index if not exists notes_target on public.notes (target_kind, target_id);

-- ------------------------------------------------------------------ RLS
alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.folders enable row level security;
alter table public.lineups enable row level security;
alter table public.plans enable row level security;
alter table public.clips enable row level security;
alter table public.vods enable row level security;
alter table public.notes enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles own" on public.profiles;
create policy "profiles own" on public.profiles for update to authenticated using (id = auth.uid());

drop policy if exists "teams read" on public.teams;
create policy "teams read" on public.teams for select to authenticated using (public.is_member(id));
drop policy if exists "teams owner" on public.teams;
create policy "teams owner" on public.teams for update to authenticated using (owner_id = auth.uid());
drop policy if exists "teams delete" on public.teams;
create policy "teams delete" on public.teams for delete to authenticated using (owner_id = auth.uid());

drop policy if exists "members read" on public.team_members;
create policy "members read" on public.team_members for select to authenticated using (public.is_member(team_id));
-- Leave a team yourself, or the owner removes someone.
drop policy if exists "members leave" on public.team_members;
create policy "members leave" on public.team_members for delete to authenticated using (
  user_id = auth.uid() or exists (select 1 from teams where id = team_id and owner_id = auth.uid())
);

-- Shared content: anyone on the team can read, add and edit (that's the point of a
-- 5-stack board). Deleting is limited to the author or the team owner.
do $$
declare t text;
begin
  foreach t in array array['folders', 'lineups', 'plans', 'clips', 'vods'] loop
    execute format('drop policy if exists "%1$s read" on public.%1$s', t);
    execute format('create policy "%1$s read" on public.%1$s for select to authenticated using (public.can_access(team_id, owner_id))', t);
    execute format('drop policy if exists "%1$s insert" on public.%1$s', t);
    execute format('create policy "%1$s insert" on public.%1$s for insert to authenticated with check (owner_id = auth.uid() and (team_id is null or public.is_member(team_id)))', t);
    execute format('drop policy if exists "%1$s update" on public.%1$s', t);
    execute format('create policy "%1$s update" on public.%1$s for update to authenticated using (public.can_access(team_id, owner_id))', t);
    execute format('drop policy if exists "%1$s delete" on public.%1$s', t);
    execute format('create policy "%1$s delete" on public.%1$s for delete to authenticated using (owner_id = auth.uid() or exists (select 1 from teams where id = team_id and owner_id = auth.uid()))', t);
  end loop;
end $$;

drop policy if exists "notes read" on public.notes;
create policy "notes read" on public.notes for select to authenticated using (public.can_access(team_id, author_id));
drop policy if exists "notes insert" on public.notes;
create policy "notes insert" on public.notes for insert to authenticated with check (author_id = auth.uid() and (team_id is null or public.is_member(team_id)));
drop policy if exists "notes own" on public.notes;
create policy "notes own" on public.notes for update to authenticated using (author_id = auth.uid());
drop policy if exists "notes delete" on public.notes;
create policy "notes delete" on public.notes for delete to authenticated using (author_id = auth.uid());

-- ------------------------------------------------------------------ storage
-- Private bucket; paths are "<team_id or 'me-'||user_id>/<file>".
insert into storage.buckets (id, name, public) values ('media', 'media', false)
  on conflict (id) do nothing;

create or replace function public.storage_access(path text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when split_part(path, '/', 1) = 'me-' || auth.uid()::text then true
    when split_part(path, '/', 1) ~ '^[0-9a-f-]{36}$' then public.is_member(split_part(path, '/', 1)::uuid)
    else false end
$$;

drop policy if exists "media read" on storage.objects;
create policy "media read" on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.storage_access(name));
drop policy if exists "media write" on storage.objects;
create policy "media write" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.storage_access(name));
drop policy if exists "media delete" on storage.objects;
create policy "media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and owner = auth.uid());

-- ------------------------------------------------------------------ realtime
do $$
begin
  begin alter publication supabase_realtime add table public.plans; exception when others then null; end;
  begin alter publication supabase_realtime add table public.notes; exception when others then null; end;
  begin alter publication supabase_realtime add table public.lineups; exception when others then null; end;
end $$;
