import { createClient } from '@supabase/supabase-js'
import { createClient as createSessionClient } from '@/lib/supabase-server'
import { getCreateProjectContext } from '@/lib/project-access'
import { getMembershipAccessRole } from '@/lib/organizations'
import { fieldVoiceResponse as respond, isWorkDate } from '@/lib/field-voice-notes'

export const dynamic = 'force-dynamic'

async function approvalContext(projectId) {
  const session = await createSessionClient()
  const { data: { user } } = await session.auth.getUser()
  if (!user) return { response: respond({ error: 'Sign in to approve a daily report.' }, 401) }
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)
  const { project, accessScope, error } = await getCreateProjectContext(supabase, {
    userId: user.id,
    projectId,
    select: 'id, organization_id, user_id',
  })
  if (error || !project) return { response: respond({ error: 'Project not found.' }, 404) }
  const membership = accessScope.memberships.find(row => row.organization_id === project.organization_id)
  if ((membership && getMembershipAccessRole(membership) === 'viewer') ||
      (!membership && project.user_id !== user.id)) {
    return { response: respond({ error: 'Your project access does not allow approving a daily report.' }, 403) }
  }
  const name = [user.user_metadata?.full_name, user.user_metadata?.display_name, user.user_metadata?.name]
    .find(value => typeof value === 'string' && value.trim())?.trim().slice(0, 120) || ''
  return { supabase, project, user, name }
}

export async function GET(request, { params }) {
  const date = new URL(request.url).searchParams.get('date')
  if (!isWorkDate(date)) return respond({ error: 'Enter a valid work date.' }, 400)
  try {
    const context = await approvalContext(params.id)
    if (context.response) return context.response
    const { supabase, project, user, name } = context
    const { data, error } = await supabase.from('reports')
      .select('id, user_id, report_revision, inspector_approved_at, submitted_by')
      .eq('project_id', project.id).eq('report_date', date).limit(2)
    if (error) throw error
    if (data.length > 1) return respond({ status: 'ambiguous', error: 'More than one report exists for this date. Review them in Reports before approving.' })
    const report = data[0]
    if (!report) return respond({ status: 'new', inspector: name })
    if (report.user_id !== user.id) {
      return respond({ status: 'owned_by_another', error: 'Another inspector already has a report for this project and date.' })
    }
    return respond({
      status: report.inspector_approved_at ? 'already_approved' : 'draft',
      id: report.id,
      revision: report.report_revision,
      inspector: report.submitted_by?.trim() || name,
    })
  } catch {
    return respond({ error: 'Could not check for an existing daily report.' }, 503)
  }
}

export async function POST(request, { params }) {
  const body = await request.json().catch(() => null)
  const date = body?.date
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  const inspector = typeof body?.inspector === 'string' ? body.inspector.trim() : ''
  const expected = body?.expected
  if (!isWorkDate(date) || !text || text.length > 16000 || !inspector || inspector.length > 120 ||
      (expected !== null && (typeof expected?.id !== 'string' ||
        !Number.isSafeInteger(expected?.revision) || expected.revision < 0))) {
    return respond({ error: 'Enter your name and review the report before approving.' }, 400)
  }
  try {
    const context = await approvalContext(params.id)
    if (context.response) return context.response
    const { supabase, project, user } = context
    const { data, error } = await supabase.rpc('approve_field_assistant_report', {
      p_project: project.id,
      p_actor: user.id,
      p_date: date,
      p_text: text,
      p_inspector: inspector,
      p_expected_report: expected?.id ?? null,
      p_expected_revision: expected?.revision ?? null,
    })
    if (error) throw error
    if (data?.status === 'saved' || data?.status === 'already_saved') {
      return respond({ id: data.id, revision: data.revision })
    }
    const conflicts = {
      owned_by_another: 'Another inspector already has a report for this project and date.',
      ambiguous: 'More than one report exists for this date. Review them in Reports before approving.',
      changed: 'The report changed. Reopen the draft before approving.',
      already_approved: 'A report was already approved for this date. Open it to review or edit it.',
    }
    if (data?.status === 'missing') return respond({ error: 'Project not found.' }, 404)
    return respond({ error: conflicts[data?.status] || 'Could not approve the daily report.', reportId: data?.id }, 409)
  } catch {
    return respond({ error: 'Could not save and approve the daily report. You can retry safely.' }, 503)
  }
}
