import { Zip, ZipPassThrough, strToU8 } from 'fflate'
import { reportExportFilename } from './report-export.js'
import { voiceExtension } from './report-voice.js'

function checksumHex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function createPrivateVoiceArchive({ report, notes }, loadRecording) {
  const chunks = []
  let zipError
  const zip = new Zip((error, data) => {
    if (error) zipError = error
    else if (data) chunks.push(data)
  })
  function addFile(filename, bytes) {
    const entry = new ZipPassThrough(filename)
    zip.add(entry)
    entry.push(bytes, true)
    if (zipError) throw zipError
  }

  const archivedAt = new Date().toISOString()
  const manifest = {
    schema_version: 1,
    report_id: report.id,
    report_revision: report.report_revision,
    project_id: report.project_id,
    project_name: report.project_name,
    work_date: report.report_date,
    approved_at: report.inspector_approved_at,
    exported_at: archivedAt,
    voice_notes: [],
  }

  for (const [index, note] of notes.entries()) {
    const extension = voiceExtension(note.mime_type)
    if (!extension) throw new Error('The archive includes a recording with an unsupported file type.')
    const audio = await loadRecording(note)
    const actualHash = checksumHex(await crypto.subtle.digest('SHA-256', audio))
    if (audio.byteLength !== note.byte_size || actualHash !== note.sha256) {
      throw new Error('A recording did not match its saved checksum. The archive was canceled.')
    }
    const filename = `${String(index + 1).padStart(3, '0')}-${note.id}`
    const audioFile = `recordings/${filename}.${extension}`
    const transcriptFile = note.transcript === null ? null : `transcripts/${filename}.txt`
    addFile(audioFile, new Uint8Array(audio))
    if (transcriptFile) addFile(transcriptFile, strToU8(note.transcript))
    manifest.voice_notes.push({
      id: note.id,
      source_project_id: note.project_id,
      work_date: note.work_date,
      recorder_user_id: note.inspector_user_id,
      received_at: note.created_at,
      stored_at: note.stored_at,
      transcribed_at: note.transcribed_at,
      mime_type: note.mime_type,
      byte_size: note.byte_size,
      sha256: note.sha256,
      audio_file: audioFile,
      transcript_file: transcriptFile,
    })
  }
  addFile('manifest.json', strToU8(JSON.stringify(manifest, null, 2) + '\n'))
  zip.end()
  if (zipError) throw zipError

  const name = reportExportFilename({
    projectName: report.project_name, reportDate: report.report_date, revision: report.report_revision,
  }, 'audio')
  const stamp = archivedAt.replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  return new File(chunks, name.replace(/\.zip$/, ` - ${stamp}.zip`), { type: 'application/zip' })
}
