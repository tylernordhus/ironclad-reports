begin;

-- Coordinate ordinary inserts with Field Assistant's check and insert.
create or replace function public.lock_daily_report_day_on_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.project_id is not null and new.report_date is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'daily-report/' || new.project_id::text || '/' || to_char(new.report_date, 'YYYY-MM-DD'), 0
    ));
  end if;
  return new;
end;
$$;

create or replace trigger lock_daily_report_day_on_insert
  before insert on public.reports
  for each row execute function public.lock_daily_report_day_on_insert();

create or replace function public.approve_field_assistant_report(
  p_project uuid, p_actor uuid, p_date date, p_text text, p_inspector text,
  p_expected_report uuid, p_expected_revision bigint
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  report_ids uuid[];
  saved public.reports%rowtype;
  project_row public.projects%rowtype;
  old_revision bigint;
begin
  if p_project is null or p_actor is null or p_date is null
    or nullif(btrim(p_text), '') is null or char_length(p_text) > 16000
    or nullif(btrim(p_inspector), '') is null or char_length(p_inspector) > 120 then
    raise exception 'Missing required report details';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'daily-report/' || p_project::text || '/' || to_char(p_date, 'YYYY-MM-DD'), 0
  ));

  select * into project_row from public.projects where id = p_project;
  if not found then return jsonb_build_object('status', 'missing'); end if;

  select array(select id from public.reports
    where project_id = p_project and report_date = p_date
    order by id limit 2 for update)
  into report_ids;
  if cardinality(report_ids) > 1 then return jsonb_build_object('status', 'ambiguous'); end if;

  if cardinality(report_ids) = 1 then
    select * into saved from public.reports where id = report_ids[1];
    if saved.user_id is distinct from p_actor then
      return jsonb_build_object('status', 'owned_by_another');
    end if;
    if saved.inspector_approved_at is not null then
      if saved.work_completed = p_text and saved.submitted_by = p_inspector then
        return jsonb_build_object('status', 'already_saved', 'id', saved.id, 'revision', saved.report_revision);
      end if;
      return jsonb_build_object('status', 'already_approved', 'id', saved.id);
    end if;
    if p_expected_report is distinct from saved.id or p_expected_revision is distinct from saved.report_revision then
      return jsonb_build_object('status', 'changed');
    end if;
    old_revision := saved.report_revision;
    update public.reports set work_completed = p_text, submitted_by = p_inspector
    where id = saved.id returning * into saved;
  else
    if p_expected_report is not null or p_expected_revision is not null then
      return jsonb_build_object('status', 'changed');
    end if;
    insert into public.reports (
      project_id, organization_id, user_id, project_name, report_date,
      work_completed, submitted_by, weather_delay, on_schedule
    ) values (
      p_project, project_row.organization_id, p_actor, project_row.project_name, p_date,
      p_text, p_inspector, null, null
    ) returning * into saved;
  end if;

  -- Content edits invalidate approval through the existing report revision trigger.
  -- Apply approval after the content write, inside the same transaction.
  update public.reports set inspector_approved_at = now()
  where id = saved.id returning * into saved;
  if saved.inspector_approved_at is null then raise exception 'Report approval was not recorded'; end if;

  insert into public.audit_log (organization_id, actor_user_id, entity_type, entity_id, action, metadata)
  values (saved.organization_id, p_actor, 'report', saved.id::text, 'approve',
    jsonb_build_object('route', 'field_assistant', 'work_date', p_date, 'revision', saved.report_revision,
      'previous_revision', old_revision, 'created', old_revision is null));
  return jsonb_build_object('status', 'saved', 'id', saved.id, 'revision', saved.report_revision);
end;
$$;

revoke all on function public.lock_daily_report_day_on_insert() from public, anon, authenticated;
revoke all on function public.approve_field_assistant_report(uuid, uuid, date, text, text, uuid, bigint)
from public, anon, authenticated;
grant execute on function public.approve_field_assistant_report(uuid, uuid, date, text, text, uuid, bigint)
to service_role;

notify pgrst, 'reload schema';
commit;
