begin;

create table if not exists public.field_voice_notes (
  id uuid primary key,
  project_id uuid not null,
  work_date date not null,
  inspector_user_id uuid not null,
  report_id uuid references public.reports(id) on delete set null,
  created_at timestamptz not null default now(),
  stored_at timestamptz,
  audio_path text not null unique,
  mime_type text not null,
  byte_size integer not null check (byte_size between 1 and 3145728),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  transcript text,
  transcribed_at timestamptz,
  check ((transcript is null) = (transcribed_at is null))
);

alter table public.field_voice_notes enable row level security;
revoke all on public.field_voice_notes from public, anon, authenticated, service_role;
grant select, insert on public.field_voice_notes to service_role;
grant update (stored_at, transcript, transcribed_at) on public.field_voice_notes to service_role;

create index if not exists field_voice_notes_day
  on public.field_voice_notes (project_id, work_date, inspector_user_id, created_at);
create index if not exists field_voice_notes_report
  on public.field_voice_notes (report_id) where report_id is not null;

-- Serialize report discovery for a project, work date, and recorder. Attach only
-- when the recorder has exactly one matching report. Keep archived notes when a
-- report is removed, and do not silently move an existing link.
create or replace function public.link_field_voice_notes(p_project uuid, p_date date, p_inspector uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  matching_reports uuid[];
begin
  if p_project is null or p_date is null or p_inspector is null then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_project::text || '/' || p_date::text || '/' || p_inspector::text, 0
  ));
  select array(select id from public.reports
    where project_id = p_project and report_date = p_date and user_id = p_inspector
    limit 2)
  into matching_reports;
  if pg_catalog.cardinality(matching_reports) = 1 then
    update public.field_voice_notes
    set report_id = matching_reports[1]
    where project_id = p_project and work_date = p_date
      and inspector_user_id = p_inspector and report_id is null and stored_at is not null;
  end if;
end;
$$;

create or replace function public.link_saved_field_voice_note()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.stored_at is not null and old.stored_at is null then
    perform public.link_field_voice_notes(new.project_id, new.work_date, new.inspector_user_id);
  end if;
  return null;
end;
$$;

create or replace function public.link_field_voice_notes_for_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.link_field_voice_notes(new.project_id, new.report_date, new.user_id);
  return null;
end;
$$;

revoke all on function public.link_field_voice_notes(uuid, date, uuid) from public, anon, authenticated;
revoke all on function public.link_saved_field_voice_note() from public, anon, authenticated;
revoke all on function public.link_field_voice_notes_for_report() from public, anon, authenticated;

create or replace trigger link_saved_field_voice_note
  after update of stored_at on public.field_voice_notes
  for each row execute function public.link_saved_field_voice_note();

create or replace trigger link_field_voice_notes_for_report
  after insert or update of project_id, report_date, user_id on public.reports
  for each row execute function public.link_field_voice_notes_for_report();

-- Reuse the existing private audio bucket. Fail closed if someone made it public.
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'daily-report-voice' and public = false) then
    raise exception 'Expected a private daily-report-voice bucket';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
