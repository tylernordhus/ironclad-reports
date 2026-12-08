import { createClient } from '@supabase/supabase-js'
import { getUserId } from '@/lib/get-user-id'
import { getCreateProjectContext } from '@/lib/project-access'

export const fieldVoiceNoteFields = 'id, project_id, work_date, created_at, stored_at, transcript, report_id'

export function fieldVoiceResponse(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export function isWorkDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value)
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

export function isVoiceNoteId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export async function getFieldVoiceContext(projectId) {
  const userId = await getUserId()
  if (!userId) return { response: fieldVoiceResponse({ error: 'Sign in to use voice notes.' }, 401) }
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)
  const { project, error } = await getCreateProjectContext(supabase, { userId, projectId })
  if (error || !project) return { response: fieldVoiceResponse({ error: 'Project not found.' }, 404) }
  return { supabase, userId, projectId: project.id }
}
