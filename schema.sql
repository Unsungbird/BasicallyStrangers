-- =====================================================================
-- Basically Strangers — Guild Leaderboards (open entry, no player logins)
-- Run this whole file once in Supabase: Dashboard → SQL Editor → New query
--
-- Design notes
--  * Players never log in. Anyone with the link can add a score by name.
--  * Nothing is ever hard-deleted from the site:
--      - entering a new score for a name REPLACES the old one on the board,
--        but the old entry is kept as history (superseded_at is set);
--      - categories can only be archived, never deleted, and the database
--        refuses to delete a category that has entries;
--      - the admin can "remove" an entry (hidden) and restore it later.
--  * Only accounts listed in public.admins can manage categories.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

do $$ begin
  create type public.score_unit as enum ('points', 'count', 'time', 'gold');
exception when duplicate_object then null; end $$;

create table if not exists public.categories (
  id               uuid primary key default gen_random_uuid(),
  name             text not null unique check (char_length(name) between 1 and 60),
  description      text check (char_length(description) <= 300),
  unit             public.score_unit not null default 'points',
  higher_is_better boolean not null default true,   -- false for speedruns etc.
  is_archived      boolean not null default false,  -- archived = read-only
  sort_order       int not null default 0,
  created_at       timestamptz not null default now()
);

create table if not exists public.entries (
  id             uuid primary key default gen_random_uuid(),
  category_id    uuid not null references public.categories(id) on delete restrict,
  player_name    text not null check (char_length(player_name) between 1 and 32),
  name_key       text generated always as (lower(regexp_replace(btrim(player_name), '\s+', ' ', 'g'))) stored,
  value          numeric not null check (value >= 0),   -- time is stored in seconds
  created_at     timestamptz not null default now(),
  superseded_at  timestamptz,      -- set when the same name posts a newer score
  removed_at     timestamptz,      -- set when the admin removes an entry
  removed_reason text
);

-- One live score per name per leaderboard
create unique index if not exists entries_one_current
  on public.entries (category_id, name_key)
  where superseded_at is null and removed_at is null;
create index if not exists entries_category_time on public.entries (category_id, created_at desc);

-- ---------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Public score submission. Replaces the name's current score (keeping history).
create or replace function public.submit_score(p_category uuid, p_name text, p_value numeric)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_prev public.entries%rowtype;
  v_new  public.entries%rowtype;
begin
  if char_length(v_name) < 1 or char_length(v_name) > 32 then
    raise exception 'Name must be 1–32 characters.';
  end if;
  if p_value is null or p_value < 0 or p_value > 1000000000000 then
    raise exception 'That score is out of range.';
  end if;
  perform 1 from public.categories where id = p_category and not is_archived for share;
  if not found then
    raise exception 'That leaderboard is not accepting scores.';
  end if;

  select * into v_prev from public.entries
   where category_id = p_category and name_key = lower(v_name)
     and superseded_at is null and removed_at is null
   for update;

  if found then
    update public.entries set superseded_at = now() where id = v_prev.id;
    v_name := v_prev.player_name;          -- keep the existing spelling/capitalization
  end if;

  insert into public.entries (category_id, player_name, value)
  values (p_category, v_name, p_value)
  returning * into v_new;

  return jsonb_build_object(
    'entry', to_jsonb(v_new),
    'previous', case when v_prev.id is null then null else to_jsonb(v_prev) end
  );
end $$;

-- Admin: hide a live entry from the board (kept in history, restorable)
create or replace function public.admin_remove_entry(p_entry uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.entries
     set removed_at = now(), removed_reason = nullif(btrim(p_reason), '')
   where id = p_entry and removed_at is null;
end $$;

-- Admin: put any past entry back on the board as that name's live score
create or replace function public.admin_restore_entry(p_entry uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare e public.entries%rowtype;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into e from public.entries where id = p_entry for update;
  if not found then raise exception 'Entry not found.'; end if;

  update public.entries set superseded_at = now()
   where category_id = e.category_id and name_key = e.name_key and id <> e.id
     and superseded_at is null and removed_at is null;

  update public.entries
     set superseded_at = null, removed_at = null, removed_reason = null
   where id = e.id;
end $$;

revoke all on function public.submit_score(uuid, text, numeric) from public;
revoke all on function public.admin_remove_entry(uuid, text) from public;
revoke all on function public.admin_restore_entry(uuid) from public;
grant execute on function public.submit_score(uuid, text, numeric) to anon, authenticated;
grant execute on function public.admin_remove_entry(uuid, text)  to authenticated;
grant execute on function public.admin_restore_entry(uuid)        to authenticated;
grant execute on function public.is_admin()                       to anon, authenticated;

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------

alter table public.admins     enable row level security;
alter table public.categories enable row level security;
alter table public.entries    enable row level security;

-- admins: you can only see your own row
create policy "see own admin row" on public.admins for select using (user_id = auth.uid());

-- categories: everyone reads; only admins add or edit; nobody deletes
create policy "anyone reads categories" on public.categories for select using (true);
create policy "admins add categories"   on public.categories for insert with check (public.is_admin());
create policy "admins edit categories"  on public.categories for update
  using (public.is_admin()) with check (public.is_admin());

-- entries: everyone reads (board + history). All writes go through the
-- functions above, so there are no insert/update/delete policies at all.
create policy "anyone reads entries" on public.entries for select using (true);
