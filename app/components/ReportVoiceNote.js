'use client'

import { useEffect, useRef, useState } from 'react'
import { voiceExtension, voiceMaxBytes } from '@/lib/report-voice'

const maxDuration = 60000

export default function ReportVoiceNote({ note, setNote, onUseText, onBusyChange, disabled, conversation = false, className }) {
  const active = useRef(null)
  const mounted = useRef(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState('')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (active.current) {
        clearTimeout(active.current.timer)
        active.current.stream.getTracks().forEach(track => track.stop())
      }
    }
  }, [])

  useEffect(() => {
    if (!note?.audio) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(note.audio)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [note?.audio])

  async function record() {
    setError('')
    setStatus('starting')
    let stream
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('Open Ironclad in Safari or a browser that supports recording.')
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      const mimeType = ['audio/mp4', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 })
      const chunks = []
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data)
      }
      recorder.onstop = () => {
        clearTimeout(active.current?.timer)
        stream.getTracks().forEach(track => track.stop())
        active.current = null
        if (!mounted.current) return
        setStatus('')
        const type = chunks[0]?.type || recorder.mimeType
        const extension = voiceExtension(type)
        const audio = new File(chunks, `voice-note.${extension}`, { type })
        if (!extension || !audio.size || audio.size > voiceMaxBytes) {
          setError('The recording could not be saved. Try a shorter clip.')
          return
        }
        const recording = { audio, transcript: '', rewrite: '' }
        setNote(recording)
        void makeDraft(recording)
      }
      recorder.start()
      active.current = { recorder, stream, timer: setTimeout(stop, maxDuration) }
      setStatus('recording')
    } catch (err) {
      stream?.getTracks().forEach(track => track.stop())
      if (!mounted.current) return
      setStatus('')
      setError(err.name === 'NotAllowedError' ? 'Allow microphone access to record a note.' : err.message || 'Recording failed.')
    }
  }

  function stop() {
    if (active.current?.recorder.state === 'recording') active.current.recorder.stop()
  }

  async function makeDraft(recording) {
    setError('')
    setStatus('transcribing')
    let transcript
    try {
      const body = new FormData()
      body.append('audio', recording.audio)
      const response = await fetch('/api/reports/transcribe', { method: 'POST', body })
      const result = await response.json()
      if (!response.ok || !result.text) throw new Error(result.error || 'Transcription failed.')
      transcript = result.text
      setNote({ ...recording, transcript })
    } catch (err) {
      setError(err.message)
      setStatus('')
      return
    }

    if (conversation) {
      setStatus('')
      onUseText(transcript)
      return
    }

    setStatus('rewriting')
    try {
      const response = await fetch('/api/reports/polish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: transcript }),
      })
      const result = await response.json()
      if (!response.ok || !result.polished) throw new Error('The transcript was added. AI rewrite is unavailable.')
      setNote({ ...recording, transcript, rewrite: result.polished })
      onUseText(result.polished)
    } catch (err) {
      setError(err.message)
      onUseText(transcript)
    } finally {
      setStatus('')
    }
  }

  useEffect(() => {
    onBusyChange(Boolean(status))
    return () => onBusyChange(false)
  }, [status, onBusyChange])

  return (
    <fieldset disabled={disabled} className={className} style={conversation ? undefined : { margin: '1rem 0', padding: '.75rem', borderRadius: '6px' }}>
      {!conversation && <legend>Record a voice note</legend>}
      {status === 'recording' ? (
        <button type="button" onClick={stop} style={conversation ? undefined : voiceButtonStyle}>Finish recording</button>
      ) : (
        !note && <button type="button" onClick={record} disabled={!!status} style={conversation ? undefined : voiceButtonStyle} aria-label={conversation ? 'Tap to speak' : undefined}>{conversation ? <Microphone /> : 'Start recording'}</button>
      )}
      {status && <p role="status">{{ starting: 'Waiting for microphone…', recording: 'Recording…', transcribing: 'Transcribing…', rewriting: 'Rewriting…' }[status]}</p>}
      {error && <p role="alert">{error}</p>}
      {note && (
        <details>
          <summary>Recording and transcript</summary>
          {preview && <audio controls src={preview} style={{ display: 'block', width: '100%', margin: '.5rem 0' }} />}
          {note.transcript && <p style={{ whiteSpace: 'pre-wrap' }}>{note.transcript}</p>}
          {!note.transcript && !status && <button type="button" onClick={() => makeDraft(note)}>Retry transcription</button>}{' '}
          <button type="button" disabled={!!status} onClick={() => { setNote(null); setError('') }}>Remove attachment</button>
          {!conversation && <p style={{ fontSize: '.85rem' }}>Edit the report text below before saving.</p>}
        </details>
      )}
    </fieldset>
  )
}

function Microphone() {
  return (
    <svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6" />
    </svg>
  )
}

const voiceButtonStyle = {
  minHeight: '44px',
  border: 0,
  borderRadius: '8px',
  padding: '.6rem 1rem',
  background: '#25211e',
  color: 'white',
  fontWeight: 700,
}
