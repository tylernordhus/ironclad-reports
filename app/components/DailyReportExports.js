'use client'

import { useEffect, useState } from 'react'
import { reportExportFilename } from '@/lib/report-export'

async function checkedResponse(response, fallback) {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || fallback)
  }
  return response
}

export default function DailyReportExports({ id, revision, projectName, reportDate, canArchiveVoice }) {
  const [file, setFile] = useState(null)
  const [downloadUrl, setDownloadUrl] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [message, setMessage] = useState('')
  const reportId = encodeURIComponent(id)

  useEffect(() => {
    if (!file) {
      setDownloadUrl('')
      return
    }
    const url = URL.createObjectURL(file)
    setDownloadUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  async function prepare(kind) {
    setFile(null)
    setMessage('')
    setPreparing(true)
    try {
      if (kind === 'pdf') {
        const response = await checkedResponse(await fetch(
          `/api/pdf/${reportId}?download=approved&revision=${revision}`,
        ), 'Could not prepare the approved PDF.')
        const blob = await response.blob()
        if (blob.type !== 'application/pdf') throw new Error('The PDF could not be loaded. Reload the report and try again.')
        setFile(new File([blob], reportExportFilename({ projectName, reportDate, revision }, 'pdf'), { type: blob.type }))
      } else {
        const response = await checkedResponse(await fetch(
          `/api/reports/${reportId}/voice-archive?revision=${revision}`,
        ), 'Could not prepare the private voice archive.')
        const { createPrivateVoiceArchive } = await import('@/lib/private-voice-export')
        const file = await createPrivateVoiceArchive(await response.json(), async note => {
          const audio = await checkedResponse(await fetch(
            `/api/projects/${encodeURIComponent(note.project_id)}/voice-notes/${encodeURIComponent(note.id)}/audio`,
          ), 'A recording could not be loaded. The archive was canceled.')
          return audio.arrayBuffer()
        })
        setFile(file)
      }
    } catch (error) {
      setMessage(error.message)
    } finally {
      setPreparing(false)
    }
  }

  const canShare = file && typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })

  async function share() {
    try {
      await navigator.share({ files: [file] })
    } catch (error) {
      if (error.name !== 'AbortError') setMessage('Sharing was unavailable. Download the file and upload it from Drive.')
    }
  }

  return (
    <section aria-labelledby="report-export-heading" style={{ marginTop: '1.25rem' }}>
      <h2 id="report-export-heading" style={{ fontSize: '1rem' }}>Export approved report</h2>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem' }}>
        <button type="button" disabled={preparing} onClick={() => prepare('pdf')} style={action}>Prepare PDF</button>
        {canArchiveVoice && (
          <button type="button" disabled={preparing} onClick={() => prepare('audio')} style={action}>Prepare private voice archive</button>
        )}
      </div>
      {preparing && <p role="status">Preparing export…</p>}
      {message && <p role="alert">{message}</p>}
      {file && downloadUrl && (
        <div aria-label="Prepared export" style={{ marginTop: '.8rem' }}>
          <p role="status" style={{ overflowWrap: 'anywhere' }}>{file.name} is ready.</p>
          {file.type === 'application/zip' && <p>Choose a restricted folder for this archive.</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem' }}>
            {canShare && <button type="button" onClick={share} style={action}>Share to Drive</button>}
            <a href={downloadUrl} download={file.name} style={{ ...action, display: 'inline-flex', alignItems: 'center' }}>Download</a>
          </div>
        </div>
      )}
    </section>
  )
}

const action = {
  minHeight: '44px',
  boxSizing: 'border-box',
  padding: '.45rem .8rem',
  color: '#263243',
  background: 'white',
  border: '1px solid #b7c1ce',
  borderRadius: '6px',
  font: 'inherit',
}
