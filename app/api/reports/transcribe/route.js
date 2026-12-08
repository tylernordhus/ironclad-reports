import { getUserId } from '@/lib/get-user-id'
import { transcribeReportAudio } from '@/lib/report-transcription'

export async function POST(request) {
  if (!await getUserId()) return Response.json({ error: 'Sign in to transcribe a note.' }, { status: 401 })
  const body = await request.formData().catch(() => null)
  return transcribeReportAudio(request, body?.get('audio'))
}
