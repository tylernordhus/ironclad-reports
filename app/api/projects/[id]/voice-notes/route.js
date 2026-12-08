import { createHash } from 'node:crypto'
import { fieldVoiceNoteFields, fieldVoiceResponse as respond, getFieldVoiceContext, isVoiceNoteId, isWorkDate } from '@/lib/field-voice-notes'
import { transcribeReportAudio } from '@/lib/report-transcription'
import { voiceBucket, voiceExtension, voiceMaxBytes } from '@/lib/report-voice'

export const dynamic = 'force-dynamic'
export const maxDuration = 45

const storedFields = `${fieldVoiceNoteFields}, audio_path, mime_type, byte_size, sha256`

function checksum(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function ownedNote(supabase, projectId, userId, noteId) {
  return supabase.from('field_voice_notes').select(storedFields)
    .eq('id', noteId).eq('project_id', projectId).eq('inspector_user_id', userId).maybeSingle()
}

function noteView(note) {
  return {
    id: note.id, work_date: note.work_date, created_at: note.created_at,
    stored_at: note.stored_at, transcript: note.transcript, report_id: note.report_id,
  }
}

export async function GET(request, { params }) {
  const context = await getFieldVoiceContext(params.id)
  if (context.response) return context.response
  const date = new URL(request.url).searchParams.get('date')
  if (!isWorkDate(date)) return respond({ error: 'Enter a valid work date.' }, 400)
  const { supabase, userId, projectId } = context
  const { data, error } = await supabase.from('field_voice_notes').select(fieldVoiceNoteFields)
    .eq('project_id', projectId).eq('inspector_user_id', userId).eq('work_date', date)
    .not('stored_at', 'is', null).order('created_at')
  if (error) return respond({ error: 'Could not load saved voice notes.' }, 503)
  return respond({ notes: data })
}

export async function POST(request, { params }) {
  const context = await getFieldVoiceContext(params.id)
  if (context.response) return context.response
  const { supabase, userId, projectId } = context
  const form = await request.formData().catch(() => null)
  const noteId = form?.get('capture_id')
  const date = form?.get('work_date')
  const audio = form?.get('audio')
  if (!isVoiceNoteId(noteId) || !isWorkDate(date)) {
    return respond({ error: 'The recording is missing its work date or capture ID.' }, 400)
  }
  const mimeType = typeof audio?.type === 'string' ? audio.type.split(';')[0].toLowerCase() : ''
  const extension = voiceExtension(mimeType)
  if (audio !== null && (!(audio instanceof Blob) || !extension || !audio.size || audio.size > voiceMaxBytes)) {
    return respond({ error: 'Record a supported audio clip under 3 MB.' }, 400)
  }

  const storage = supabase.storage.from(voiceBucket)
  let note
  let bytes
  try {
    if (audio) {
      bytes = Buffer.from(await audio.arrayBuffer())
      const newNote = {
        id: noteId, project_id: projectId, inspector_user_id: userId, work_date: date,
        audio_path: `field-assistant/${userId}/${noteId}.${extension}`,
        mime_type: mimeType, byte_size: bytes.length, sha256: checksum(bytes),
      }
      const { error } = await supabase.from('field_voice_notes').insert(newNote)
      if (error && error.code !== '23505') throw error
    }
    const existing = await ownedNote(supabase, projectId, userId, noteId)
    if (existing.error) throw existing.error
    note = existing.data
    if (!note) return respond({ error: 'Voice note not found.' }, 404)
    if (note.work_date !== date || (bytes && (
      bytes.length !== note.byte_size || mimeType !== note.mime_type || checksum(bytes) !== note.sha256
    ))) return respond({ error: 'This capture ID already belongs to another recording.' }, 409)

    if (!note.stored_at) {
      if (!bytes) return respond({ error: 'The recording has not finished uploading.' }, 409)
      const { error: uploadError } = await storage.upload(note.audio_path, bytes, {
        contentType: mimeType, upsert: false,
      })
      if (uploadError) {
        // An earlier upload may have finished even if its response was lost.
        const existingAudio = await storage.download(note.audio_path)
        if (existingAudio.error || checksum(Buffer.from(await existingAudio.data.arrayBuffer())) !== note.sha256) {
          throw uploadError
        }
      }
      const { error } = await supabase.from('field_voice_notes').update({ stored_at: new Date().toISOString() })
        .eq('id', noteId).eq('project_id', projectId).eq('inspector_user_id', userId).is('stored_at', null)
      if (error) throw error
      const stored = await ownedNote(supabase, projectId, userId, noteId)
      if (stored.error || !stored.data?.stored_at) throw new Error('Voice note was not marked stored')
      note = stored.data
    }
  } catch {
    return respond({ error: 'Could not confirm private storage. Keep this tab open and retry the recording.' }, 503)
  }

  if (note.transcript) return respond({ note: noteView(note), text: note.transcript })

  try {
    if (!bytes) {
      const download = await storage.download(note.audio_path)
      if (download.error) throw download.error
      bytes = Buffer.from(await download.data.arrayBuffer())
      if (bytes.length !== note.byte_size || checksum(bytes) !== note.sha256) {
        return respond({ error: 'The saved recording failed an integrity check.', note: noteView(note) }, 409)
      }
    }
    const transcription = await transcribeReportAudio(request, new Blob([bytes], { type: note.mime_type }))
    const result = await transcription.json()
    if (!transcription.ok) return respond({ ...result, note: noteView(note) }, transcription.status)
    const { error } = await supabase.from('field_voice_notes')
      .update({ transcript: result.text, transcribed_at: new Date().toISOString() })
      .eq('id', noteId).eq('project_id', projectId).eq('inspector_user_id', userId).is('transcript', null)
    if (error) throw error
    const saved = await ownedNote(supabase, projectId, userId, noteId)
    if (saved.error || !saved.data?.transcript) throw new Error('Original transcript was not stored')
    return respond({ note: noteView(saved.data), text: saved.data.transcript })
  } catch {
    return respond({ note: noteView(note), error: 'The recording is saved privately. Retry transcription.' }, 502)
  }
}
