import { gateway, transcribe } from 'ai'
import { getUserId } from '@/lib/get-user-id'
import { voiceExtension, voiceMaxBytes } from '@/lib/report-voice'

export async function POST(request) {
  if (!await getUserId()) return Response.json({ error: 'Sign in to transcribe a note.' }, { status: 401 })
  const directKey = process.env.OPENAI_API_KEY
  const useGateway = Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL === '1')
  if (!directKey && !useGateway) {
    return Response.json({ error: 'Transcription is unavailable. You can still save the original recording.' }, { status: 503 })
  }

  try {
    const audio = (await request.formData()).get('audio')
    const extension = voiceExtension(audio?.type)
    if (!extension || !audio.size || audio.size > voiceMaxBytes) {
      return Response.json({ error: 'Record a supported audio clip under 3 MB.' }, { status: 400 })
    }

    const text = directKey
      ? await transcribeWithOpenAI(audio, extension, directKey)
      : (await transcribe({
          model: gateway.transcriptionModel('openai/gpt-4o-mini-transcribe'),
          audio: new Uint8Array(await audio.arrayBuffer()),
          abortSignal: AbortSignal.timeout(25000),
          maxRetries: 0,
        })).text
    if (!text?.trim()) return Response.json({ error: 'No speech was detected.' }, { status: 422 })
    return Response.json({ text: text.trim() })
  } catch (error) {
    console.error('Daily report transcription failed', {
      provider: directKey ? 'openai' : 'vercel-gateway',
      type: error?.name,
      status: error?.statusCode,
    })
    return Response.json({ error: 'Transcription failed. Try again or save the original recording.' }, { status: 502 })
  }
}

async function transcribeWithOpenAI(audio, extension, key) {
  const body = new FormData()
  body.append('file', audio, `voice-note.${extension}`)
  body.append('model', 'gpt-4o-mini-transcribe')
  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body,
    signal: AbortSignal.timeout(25000),
  })
  if (!response.ok) throw new Error('Transcription provider failed')
  return (await response.json()).text
}
