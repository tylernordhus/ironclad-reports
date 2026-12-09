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

const fields = 'content, approved_at, work_date, project_name, revision'

function latest(context) {
  return context.table.select(fields).match(context.key).order('revision', { ascending: false }).limit(1)
}

export async function GET(request, { params }) {
  try {
    const query = new URL(request.url).searchParams
    const context = await access(params.id, query.get('date'))
    if (context.response) return context.response
    const requested = query.get('revision')
    if (requested && (!/^\d{1,9}$/.test(requested) || Number(requested) < 1)) {
      return respond({ error: 'Choose a valid revision.' }, 400)
    }
    const { data, error } = await (requested
      ? context.table.select(fields).match({ ...context.key, revision: Number(requested) })
      : latest(context)).maybeSingle()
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
    if (requested && !data) return respond({ error: 'That revision was not found.' }, 404)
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
  const expected = body?.expectedRevision ?? 0
  if (!Number.isSafeInteger(expected) || expected < 0 || expected >= 999999999 ||
      (expected > 0 && body?.confirmed !== true)) {
    return respond({ error: 'Confirm the revision before saving.' }, 400)
  }
  if (!content || content.length > 16000) return respond({ error: 'Review the log before approving.' }, 400)
  try {
    const context = await access(params.id, body?.date)
    if (context.response) return context.response
    if (!context.canApprove) return respond({ error: 'Your project access does not allow approving the log.' }, 403)
    const { data: current, error: readError } = await latest(context).maybeSingle()
    if (readError) throw readError
    if (current?.content === content && [expected, expected + 1].includes(current.revision)) {
      return respond({ approved: current })
    }
    if ((current?.revision ?? 0) !== expected) {
      return respond({ error: 'Another revision was saved. Reload the log before making another correction.' }, 409)
    }
    const revision = expected + 1
    const { data, error: writeError } = await context.table.insert({
      ...context.key, revision, project_name: current?.project_name ?? context.projectName, content,
    }).select(fields).single()
    if (!writeError) return respond({ approved: data })
    if (writeError.code !== '23505') throw writeError
    const { data: concurrent, error } = await context.table.select(fields).match({ ...context.key, revision }).single()
    if (error) throw error
    if (concurrent.content === content) return respond({ approved: concurrent })
    return respond({ error: 'Another revision was saved. Reload the log before making another correction.' }, 409)
  } catch {
    return respond({ error: 'Could not save the approved log. You can retry safely.' }, 503)
  }
}
