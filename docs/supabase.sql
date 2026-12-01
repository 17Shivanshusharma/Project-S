-- Project S cloud sync: run this once in Supabase → SQL Editor → New query → Run.
-- One table holds every synced item (chat, note, study item, memory) as JSON.
-- Row Level Security: each user can only read and write their own rows.

create table if not exists public.s_items (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text    not null check (kind in ('chat', 'note', 'study', 'memory')),
  id         text    not null check (char_length(id) <= 100),
  data       jsonb   not null default '{}'::jsonb,
  updated_at bigint  not null,            -- when the item changed on the device (ms)
  deleted    boolean not null default false,
  server_at  timestamptz not null default now(),  -- when the server got it (used to pull changes)
  primary key (user_id, kind, id)
);

-- Every insert/update gets a fresh server time, so other devices see it as new.
create or replace function public.s_items_touch() returns trigger
language plpgsql as $$
begin
  new.server_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists s_items_touch on public.s_items;
create trigger s_items_touch before insert or update on public.s_items
for each row execute function public.s_items_touch();

create index if not exists s_items_pull on public.s_items (user_id, server_at);

-- Keep single rows to a sane size (big PDFs stay on the device anyway).
alter table public.s_items drop constraint if exists s_items_size;
alter table public.s_items add constraint s_items_size check (pg_column_size(data) < 5000000);

alter table public.s_items enable row level security;
drop policy if exists "own rows: read" on public.s_items;
drop policy if exists "own rows: insert" on public.s_items;
drop policy if exists "own rows: update" on public.s_items;
drop policy if exists "own rows: delete" on public.s_items;
create policy "own rows: read"   on public.s_items for select to authenticated using (auth.uid() = user_id);
create policy "own rows: insert" on public.s_items for insert to authenticated with check (auth.uid() = user_id);
create policy "own rows: update" on public.s_items for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own rows: delete" on public.s_items for delete to authenticated using (auth.uid() = user_id);

-- Nobody who isn't logged in can touch the table.
revoke all on public.s_items from anon;
grant select, insert, update, delete on public.s_items to authenticated;
