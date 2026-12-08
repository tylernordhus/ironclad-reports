alter table public.reports
  add column if not exists voice_audio_path text,
  add column if not exists voice_transcript text,
  add column if not exists voice_ai_rewrite text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'daily-report-voice', 'daily-report-voice', false, 3145728,
  array['audio/mp4', 'audio/webm', 'video/mp4', 'video/webm']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.protect_daily_report_voice()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.voice_audio_path := null;
    new.voice_transcript := null;
    new.voice_ai_rewrite := null;
  else
    new.voice_audio_path := old.voice_audio_path;
    new.voice_transcript := old.voice_transcript;
    new.voice_ai_rewrite := old.voice_ai_rewrite;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_daily_report_voice on public.reports;
create trigger protect_daily_report_voice
  before insert or update on public.reports
  for each row execute function public.protect_daily_report_voice();
