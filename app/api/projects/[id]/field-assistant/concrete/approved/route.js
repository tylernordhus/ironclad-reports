import { createClient } from '@supabase/supabase-js'
import { getUserId } from '@/lib/get-user-id'
import { getCreateProjectContext } from '@/lib/project-access'
import { getMembershipAccessRole } from '@/lib/organizations'
import { fieldVoiceResponse as respond, isWorkDate } from '@/lib/field-voice-notes'

async function access(projectId, date) {
  if (!isWorkDate(date)) return { response: respond({ error: 'Enter a valid work date.' }, 400) }
  const userId = await getUserId()
  if (!userId) return { response: respond({ error: 'Sign in to use the concrete log.' }, 401) }
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)
  const { project, accessScope, error } = await getCreateProjectContext(client, {
    userId, projectId, select: 'id, organization_id, project_name, user_id',
  })
  if (error || !project) return { response: respond({ error: 'Project not found.' }, 404) }
  const member = accessScope.memberships.find(row => row.organization_id === project.organization_id)
  const canApprove = member ? getMembershipAccessRole(member) !== 'viewer' : project.user_id === userId
  const key = { project_id: project.id, inspector_id: userId, work_date: date }
  return { table: client.from('concrete_field_logs'), key, canApprove, projectName: project.project_name }
}

export const maxDuration = 60

const fields = 'content, approved_at, work_date, project_name'

export async function GET(request, { params }) {
  try {
    const query = new URL(request.url).searchParams
    const context = await access(params.id, query.get('date'))
    if (context.response) return context.response
    const { data, error } = await context.table.select(fields).match(context.key).maybeSingle()
    if (error) throw error
    if (query.get('format') === 'pdf') {
      if (!data) return respond({ error: 'Approve the concrete log before preparing its PDF.' }, 404)
      const { extractConcreteLog, normalizeConcreteReport } = await import('@/lib/concrete-log-report')
      const { createConcreteLogPdf } = await import('@/lib/concrete-log-pdf')
      const report = normalizeConcreteReport(await extractConcreteLog(data.content), data.content)
      return new Response(await createConcreteLogPdf(data, report), {
        headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store' },
      })
    }
    return respond({ approved: data, canApprove: context.canApprove })
  } catch (error) {
    if (error?.message === 'missing_tickets') {
      return respond({ error: 'PDF preparation left out a ticket from your approved log. Try Prepare PDF again.' }, 502)
    }
    return respond({ error: 'Could not load the approved concrete log or prepare its PDF. Try again.' }, 503)
  }
}

export async function POST(request, { params }) {
  const body = await request.json().catch(() => null)
  const content = typeof body?.content === 'string' ? body.content.trim() : ''
  if (!content || content.length > 16000) return respond({ error: 'Review the log before approving.' }, 400)
  try {
    const context = await access(params.id, body?.date)
    if (context.response) return context.response
    if (!context.canApprove) return respond({ error: 'Your project access does not allow approving the log.' }, 403)
    const { error: writeError } = await context.table.insert({ ...context.key, project_name: context.projectName, content })
    if (writeError && writeError.code !== '23505') throw writeError
    const { data, error } = await context.table.select(fields).match(context.key).single()
    if (error) throw error
    if (data.content !== content) return respond({ error: 'An approved log already exists for this date.', approved: data }, 409)
    return respond({ approved: data })
  } catch {
    return respond({ error: 'Could not save the approved log. You can retry safely.' }, 503)
  }
}
