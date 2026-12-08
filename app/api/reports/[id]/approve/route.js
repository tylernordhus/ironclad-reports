import { createClient } from '@supabase/supabase-js'
import { getUserId } from '@/lib/get-user-id'
import { getAccessibleReportById } from '@/lib/report-access'

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)

export async function POST(request, { params }) {
  const userId = await getUserId()
  if (!userId) return Response.json({ error: 'Sign in to approve this report.' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!Number.isSafeInteger(body?.revision) || body.revision < 0) {
    return Response.json({ error: 'Reload this report before approving it.' }, { status: 400 })
  }

  const { report } = await getAccessibleReportById(supabase, { reportId: params.id, userId })
  if (!report || report.user_id !== userId) {
    return Response.json({ error: 'Only the inspector who created this report can approve it.' }, { status: 403 })
  }
  if (report.report_revision !== body.revision) {
    return Response.json({ error: 'This report changed. Reload and review it before approving.' }, { status: 409 })
  }
  if (report.inspector_approved_at) return Response.json({ ok: true })

  const { data, error } = await supabase
    .from('reports')
    .update({ inspector_approved_at: new Date().toISOString() })
    .eq('id', params.id)
    .eq('user_id', userId)
    .eq('report_revision', body.revision)
    .is('inspector_approved_at', null)
    .select('inspector_approved_at')
    .maybeSingle()

  if (error) return Response.json({ error: 'Approval failed. Try again.' }, { status: 500 })
  if (!data) return Response.json({ error: 'This report changed. Reload to check its approval.' }, { status: 409 })
  return Response.json({ ok: true })
}
