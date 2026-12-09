begin;

create table public.concrete_field_logs (
  project_id uuid not null references public.projects(id) on delete cascade,
  inspector_id uuid not null references auth.users(id),
  work_date date not null,
  project_name text not null,
  content text not null check (char_length(btrim(content)) between 1 and 16000),
  approved_at timestamptz not null default now(),
  primary key (project_id, inspector_id, work_date)
);
alter table public.concrete_field_logs enable row level security;
revoke all on public.concrete_field_logs from public, anon, authenticated, service_role;
grant select, insert on public.concrete_field_logs to service_role;
notify pgrst, 'reload schema';

commit;
