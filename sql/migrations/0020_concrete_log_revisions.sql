begin;

alter table public.concrete_field_logs
  add column revision integer not null default 1 check (revision > 0);

alter table public.concrete_field_logs
  drop constraint concrete_field_logs_pkey,
  add primary key (project_id, inspector_id, work_date, revision);

notify pgrst, 'reload schema';

commit;
