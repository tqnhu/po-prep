create table public.user_state (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.user_state enable row level security;
create policy "own row select" on public.user_state for select to authenticated using (user_id = (select auth.uid()));
create policy "own row insert" on public.user_state for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own row update" on public.user_state for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own row delete" on public.user_state for delete to authenticated using (user_id = (select auth.uid()));
create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
create trigger user_state_touch before update on public.user_state for each row execute function public.touch_updated_at();
