alter table public.reports
  add column if not exists report_revision bigint not null default 0,
  add column if not exists inspector_approved_at timestamptz;

create or replace function public.invalidate_daily_report_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.report_revision := 0;
    new.inspector_approved_at := null;
    return new;
  end if;

  if current_user not in ('service_role', 'postgres', 'supabase_admin') then
    new.inspector_approved_at := old.inspector_approved_at;
  end if;

  if (to_jsonb(new) - array['report_revision', 'inspector_approved_at', 'updated_at'])
    is distinct from (to_jsonb(old) - array['report_revision', 'inspector_approved_at', 'updated_at']) then
    new.report_revision := old.report_revision + 1;
    new.inspector_approved_at := null;
  else
    new.report_revision := old.report_revision;
  end if;
  return new;
end;
$$;

drop trigger if exists invalidate_daily_report_approval on public.reports;
create trigger invalidate_daily_report_approval
  before insert or update on public.reports
  for each row execute function public.invalidate_daily_report_approval();
