import { fieldVoiceResponse as respond, getFieldVoiceContext, isVoiceNoteId } from '@/lib/field-voice-notes'
import { voiceBucket } from '@/lib/report-voice'

export const dynamic = 'force-dynamic'

export async function GET(_request, { params }) {
  const context = await getFieldVoiceContext(params.id)
  if (context.response) return context.response
  if (!isVoiceNoteId(params.noteId)) return respond({ error: 'Voice note not found.' }, 404)
  const { supabase, userId, projectId } = context
  const { data: note, error } = await supabase.from('field_voice_notes').select('audio_path')
    .eq('id', params.noteId).eq('project_id', projectId).eq('inspector_user_id', userId)
    .not('stored_at', 'is', null).maybeSingle()
  if (error || !note) return respond({ error: 'Voice note not found.' }, 404)
  const { data, error: signError } = await supabase.storage.from(voiceBucket).createSignedUrl(note.audio_path, 90)
  if (signError || !data?.signedUrl) return respond({ error: 'Recording unavailable.' }, 503)
  return new Response(null, { status: 302, headers: { Location: data.signedUrl, 'Cache-Control': 'private, no-store' } })
}
