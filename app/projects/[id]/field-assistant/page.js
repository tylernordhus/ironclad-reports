import { createClient } from '@supabase/supabase-js'
import { notFound } from 'next/navigation'
import { getUserId } from '@/lib/get-user-id'
import { getCreateProjectContext } from '@/lib/project-access'
import FieldAssistant from '@/app/components/FieldAssistant'

export const dynamic = 'force-dynamic'

export default async function FieldAssistantPage({ params }) {
  const userId = await getUserId()
  if (!userId) notFound()
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY)
  const { project, error } = await getCreateProjectContext(supabase, {
    userId,
    projectId: params.id,
    select: 'id, organization_id, project_name',
  })
  if (error || !project) notFound()
  return (
    <FieldAssistant
      projectId={String(project.id)}
      projectName={project.project_name}
      userId={userId}
      preferRecorder={Boolean(process.env.AI_GATEWAY_API_KEY || process.env.OPENAI_API_KEY)}
    />
  )
}
