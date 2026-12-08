import { createGateway, transcribe } from 'ai'
import { getUserId } from '@/lib/get-user-id'
import { voiceExtension, voiceMaxBytes } from '@/lib/report-voice'

export async function POST(request) {
  if (!await getUserId()) return Response.json({ error: 'Sign in to transcribe a note.' }, { status: 401 })
  const directKey = process.env.OPENAI_API_KEY
  const gatewayKey = process.env.AI_GATEWAY_API_KEY
  const requestToken = process.env.VERCEL === '1' ? request.headers.get('x-vercel-oidc-token') : null
  const oidcToken = requestToken || process.env.VERCEL_OIDC_TOKEN
  if (!directKey && !gatewayKey && !oidcToken) {
    return Response.json({
      error: 'Transcription is unavailable. Your recording can still be played back.',
      code: 'transcription_credentials_unavailable',
    }, { status: 503 })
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
          model: createGateway({
            apiKey: gatewayKey || oidcToken,
            ...(gatewayKey ? {} : { headers: { 'ai-gateway-auth-method': 'oidc' } }),
          }).transcriptionModel('openai/gpt-transcribe'),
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
    const upstreamStatus = error?.statusCode
    const code = upstreamStatus === 401 || upstreamStatus === 403 ? 'transcription_provider_auth'
      : upstreamStatus === 402 ? 'transcription_provider_credits'
      : upstreamStatus === 404 ? 'transcription_provider_model'
      : upstreamStatus === 400 || upstreamStatus === 415 ? 'transcription_audio_rejected'
      : upstreamStatus === 429 ? 'transcription_provider_limit'
      : 'transcription_provider_error'
    return Response.json({ error: 'Transcription failed. You can replay your recording or try again.', code }, { status: 502 })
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
