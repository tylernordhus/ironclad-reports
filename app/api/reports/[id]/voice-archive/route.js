import { createClient } from '@supabase/supabase-js'
import { getUserId } from '@/lib/get-user-id'
import { getAccessibleReportById } from '@/lib/report-access'
import { approvedReportExportError } from '@/lib/report-export'
import { fieldVoiceResponse as respond } from '@/lib/field-voice-notes'

export const dynamic = 'force-dynamic'

export async function GET(request, { params }) {
  const userId = await getUserId()
  if (!userId) return respond({ error: 'Sign in to export voice notes.' }, 401)
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)
  const { report, error } = await getAccessibleReportById(supabase, {
    reportId: params.id,
    userId,
    select: 'id, user_id, project_id, project_name, report_date, report_revision, inspector_approved_at',
  })
  if (error || !report || report.user_id !== userId) return respond({ error: 'Voice archive not found.' }, 404)
  const exportError = approvedReportExportError(report, new URL(request.url).searchParams.get('revision'))
  if (exportError) return respond({ error: exportError }, 409)

  const { data: notes, error: notesError } = await supabase.from('field_voice_notes')
    .select('id, project_id, work_date, inspector_user_id, created_at, stored_at, transcript, transcribed_at, byte_size, mime_type, sha256')
    .eq('report_id', report.id).eq('inspector_user_id', userId).not('stored_at', 'is', null)
    .order('created_at').order('id')
  if (notesError) return respond({ error: 'Could not load the linked recordings.' }, 503)
  if (!notes.length) return respond({ error: 'This report has no linked Field Assistant recordings.' }, 404)
  return respond({ report, notes })
}
