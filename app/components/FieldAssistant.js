'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import ConcreteFieldLog from './ConcreteFieldLog'
import ReportVoiceNote from './ReportVoiceNote'
import styles from './FieldAssistant.module.css'

const emptyDraft = { turns: [], activities: [], concerns: [], reviewText: null }

function workDate() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-')
}

function reportText({ activities, concerns }) {
  const lines = ['Construction Activities', ...activities.map(activity => `- ${activity}`)]
  if (concerns.length) lines.push('', 'Unresolved Concerns', ...concerns.map(concern => `- ${concern}`))
  return lines.join('\n')
}

export default function FieldAssistant({ projectId, projectName, userId }) {
  const router = useRouter()
  const [concrete, setConcrete] = useState(false)
  const [concreteDate, setConcreteDate] = useState('')
  const [date, setDate] = useState('')
  const [draft, setDraft] = useState(emptyDraft)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [inspector, setInspector] = useState('')
  const [approval, setApproval] = useState(null)
  const [approvalError, setApprovalError] = useState('')
  const [saving, setSaving] = useState(false)
  const approvalRoute = `/api/projects/${encodeURIComponent(projectId)}/field-assistant/approve`
  const [busy, setBusy] = useState(false)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [recording, setRecording] = useState(null)
  const [voiceNotes, setVoiceNotes] = useState([])
  const [archiveDate, setArchiveDate] = useState('')
  const [voiceError, setVoiceError] = useState('')
  const voiceRoute = `/api/projects/${encodeURIComponent(projectId)}/voice-notes`
  const visibleArchiveDate = archiveDate || date
  const visibleVoiceNotes = voiceNotes.filter(note => note.work_date === visibleArchiveDate)
  const cacheKey = date ? `ironclad-field-assistant:${userId}:${projectId}:${date}` : ''

  useEffect(() => {
    const localDate = workDate()
    try {
      const cached = sessionStorage.getItem(`ironclad-field-assistant:${userId}:${projectId}:${localDate}`)
      if (cached) {
        const { pendingNote, inspectorName, ...savedDraft } = JSON.parse(cached)
        setDraft({ ...emptyDraft, ...savedDraft })
        if (typeof pendingNote === 'string') setText(pendingNote)
        if (typeof inspectorName === 'string') setInspector(inspectorName)
      }
    } catch {
      // The session can continue when browser storage is unavailable.
    }
    setDate(localDate)
  }, [userId, projectId])

  useEffect(() => {
    if (!cacheKey) return
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ ...draft, pendingNote: text, inspectorName: inspector }))
    } catch {
      // Keep the current draft open even if storage is full or disabled.
    }
  }, [cacheKey, draft, text, inspector])

  useEffect(() => {
    if (!visibleArchiveDate) return
    const controller = new AbortController()
    setVoiceError('')
    fetch(`${voiceRoute}?date=${encodeURIComponent(visibleArchiveDate)}`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load saved voice notes.')
        const { notes } = await response.json()
        setVoiceNotes(current => [...new Map([...notes, ...current].map(note => [note.id, note])).values()])
      })
      .catch(failure => {
        if (!controller.signal.aborted) setVoiceError(failure.message)
      })
    return () => controller.abort()
  }, [visibleArchiveDate, voiceRoute])

  useEffect(() => {
    if (!reviewing || !date) return
    const controller = new AbortController()
    setApproval(null)
    setApprovalError('')
    fetch(`${approvalRoute}?date=${encodeURIComponent(date)}`, { signal: controller.signal })
      .then(async response => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Could not check the daily report.')
        if (controller.signal.aborted) return
        setApproval(result)
        if (result.inspector) setInspector(current => current || result.inspector)
      })
      .catch(error => {
        if (!controller.signal.aborted) setApprovalError(error.message)
      })
    return () => controller.abort()
  }, [approvalRoute, reviewing, date])

  async function approveAndSave() {
    if (saving || !['new', 'draft'].includes(approval?.status)) return
    setSaving(true)
    setApprovalError('')
    try {
      const response = await fetch(approvalRoute, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          text: draft.reviewText,
          inspector,
          expected: approval.status === 'draft' ? { id: String(approval.id), revision: approval.revision } : null,
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (result.reportId) setApproval({ status: 'already_approved', id: result.reportId })
        throw new Error(result.error || 'Could not save the report. Please try again.')
      }
      router.push(`/reports/${encodeURIComponent(result.id)}#report-export-heading`)
    } catch (error) {
      setApprovalError(error.message)
      setSaving(false)
    }
  }

  async function archiveRecording(body, captureId, capturedDate = date) {
    body.set('capture_id', captureId)
    body.set('work_date', capturedDate)
    const response = await fetch(voiceRoute, { method: 'POST', body })
    const result = await response.json().catch(() => ({}))
    if (result.note?.stored_at) {
      setVoiceNotes(current => [...current.filter(note => note.id !== result.note.id), result.note]
        .sort((left, right) => left.created_at.localeCompare(right.created_at)))
    }
    return { ...result, ok: response.ok }
  }

  async function retrySavedVoiceNote(note) {
    setVoiceError('')
    setVoiceBusy(true)
    try {
      const result = await archiveRecording(new FormData(), note.id, note.work_date)
      if (!result.ok || !result.text) throw new Error(result.error || 'Could not transcribe this recording.')
      if (note.work_date === date) await sendNote(result.text, note.id)
    } catch (failure) {
      setVoiceError(failure.message)
    } finally {
      setVoiceBusy(false)
    }
  }

  async function updateDraft(turns, review) {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/field-assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date,
        notes: turns.map(turn => turn.note),
        replies: turns.map(turn => turn.reply ?? ''),
        review,
      }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || 'Could not reach the Field Assistant. Try again.')
    return result
  }

  async function sendNote(input, captureId) {
    const note = input.trim()
    if (!date || busy || !note || (captureId && draft.turns.some(turn => turn.captureId === captureId))) return
    if (!captureId && /^(?:please )?finalize (?:today[’']s|the) (?:daily )?report[.!]?$/i.test(note)) {
      if (!draft.turns.length) {
        setError('Add an observation before reviewing the report.')
        return
      }
      setText('')
      await startReview()
      return
    }
    setBusy(true)
    setError('')
    setText(note)
    const turns = [...draft.turns, { note, captureId }]
    try {
      const { reply, activities, concerns } = await updateDraft(turns, false)
      turns[turns.length - 1] = { note, reply, captureId }
      setDraft({ turns, activities, concerns, reviewText: null })
      setText('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  async function startReview() {
    setBusy(true)
    setError('')
    setCopyStatus('')
    try {
      if (draft.reviewText === null) {
        const { reply, activities, concerns } = await updateDraft(draft.turns, true)
        if (!activities.length && !concerns.length) {
          setError(reply)
          return
        }
        setDraft({ ...draft, activities, concerns, reviewText: reportText({ activities, concerns }) })
      }
      setReviewing(true)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draft.reviewText)
      setCopyStatus('Draft copied.')
    } catch {
      setCopyStatus('Select and copy the draft text below.')
    }
  }

  const displayDate = date
    ? new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      .format(new Date(`${date}T12:00:00`))
    : ''

  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <div><strong>IRONCLAD</strong><span>AI Field Assistant</span></div>
        <Link href={`/projects/${projectId}`}>Back to project</Link>
      </header>
      <div className={styles.project}>
        <div><h1>{projectName}</h1><span>{displayDate}{date && (concrete ? ' · Concrete log' : ' · Daily report')}</span></div>
        <span className={styles.badge}>Draft</span>
      </div>

      <button type="button" disabled={!date || busy || voiceBusy || saving} onClick={() => setConcrete(!concrete)}>
        {concrete ? 'Open daily report' : 'Open concrete log'}
      </button>
      {date && <div hidden={!concrete}>
        <ConcreteFieldLog key={concreteDate || date} projectId={projectId} userId={userId}
          date={concreteDate || date} today={date} onDateChange={setConcreteDate} visible={concrete} />
      </div>}
      <div hidden={concrete}>
      {reviewing ? (
        <section className={styles.draft} aria-label="Review daily report">
          <label htmlFor="report-review">Review daily report</label>
          <textarea
            id="report-review"
            rows={10}
            value={draft.reviewText}
            disabled={saving}
            onChange={event => setDraft({ ...draft, reviewText: event.target.value })}
          />
          {['new', 'draft'].includes(approval?.status) && (
            <>
              {approval.status === 'draft' && <p>Approval will replace the activity text in your existing draft.</p>}
              <label htmlFor="report-inspector">Inspector name</label>
              <input id="report-inspector" value={inspector} maxLength={120} disabled={saving}
                onChange={event => setInspector(event.target.value)} />
            </>
          )}
          {approval?.error && <p role="alert">{approval.error}</p>}
          {approvalError && <p role="alert">{approvalError}</p>}
          {!approval && !approvalError && <p role="status">Checking for an existing daily report…</p>}
          <div className={styles.reviewActions}>
            <button type="button" disabled={saving} onClick={() => setReviewing(false)}>Back to conversation</button>
            {approval?.status === 'already_approved' ? (
              <Link href={`/reports/${approval.id}#report-export-heading`}>Open approved report</Link>
            ) : ['new', 'draft'].includes(approval?.status) && (
              <button type="button" className={styles.primary}
                disabled={saving || !draft.reviewText?.trim() || !inspector.trim()} onClick={approveAndSave}>
                {saving ? 'Saving…' : 'Approve and save'}
              </button>
            )}
            <button type="button" disabled={saving || !draft.reviewText?.trim()} onClick={copyDraft}>Copy draft</button>
          </div>
          {copyStatus && <p role="status">{copyStatus}</p>}
        </section>
      ) : (
        <>
          <section className={styles.conversation} aria-label="Project conversation" aria-live="polite">
            <p className={styles.assistant}>What’s happening in the field today?</p>
            {draft.turns.map(({ note, reply }, index) => (
              <div className={styles.exchange} key={index}>
                <p className={styles.inspector}>{note}</p>
                <p className={styles.assistant}>{reply}</p>
              </div>
            ))}
          </section>
          {(draft.activities.length > 0 || draft.concerns.length > 0) && (
            <section className={styles.draft} aria-labelledby="current-draft">
              <h2 id="current-draft">Current Daily Report</h2>
              <ul>{draft.activities.map((activity, index) => <li key={index}>{activity}</li>)}</ul>
              {draft.concerns.length > 0 && <><h3>Unresolved concerns</h3>
                <ul>{draft.concerns.map((concern, index) => <li key={index}>{concern}</li>)}</ul></>}
            </section>
          )}
          <div className={styles.input}>
            <ReportVoiceNote
              conversation
              archiveRecording={archiveRecording}
              className={styles.voice}
              note={recording}
              setNote={setRecording}
              onBusyChange={setVoiceBusy}
              disabled={!date || busy || Boolean(text.trim())}
              onUseText={(transcript, captureId) => { setRecording(null); void sendNote(transcript, captureId) }}
            />
            <p className={styles.local}>Tap Finish recording when you’re done speaking. The original is saved privately.</p>
            <form onSubmit={event => { event.preventDefault(); void sendNote(text) }}>
              <label htmlFor="field-note">Type a note</label>
              <textarea id="field-note" rows={2} maxLength={4000} value={text}
                onChange={event => setText(event.target.value)} disabled={busy || voiceBusy} />
              <button className={styles.primary} disabled={!date || busy || voiceBusy || !text.trim()}>
                {busy ? 'Updating…' : 'Send note'}
              </button>
            </form>
          </div>
          <section className={styles.draft} aria-label="Private voice notes">
            <h2>Private voice notes</h2>
            <label htmlFor="voice-notes-date">Recording date</label>
            <input id="voice-notes-date" type="date" value={visibleArchiveDate} max={date || undefined}
              onChange={event => setArchiveDate(event.target.value)} />
            {visibleVoiceNotes.length === 0 && !voiceError && <p>No saved recordings for this date.</p>}
            {visibleVoiceNotes.map(note => {
              const inConversation = draft.turns.some(turn => turn.captureId === note.id)
              return (
                <details key={note.id}>
                  <summary>{new Date(note.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} recording</summary>
                  <audio controls preload="none" src={`${voiceRoute}/${note.id}/audio`} style={{ width: '100%' }} />
                  {note.transcript ? <p>{note.transcript}</p> : <p>Transcription pending.</p>}
                  {(!note.transcript || (note.work_date === date && !inConversation)) && (
                    <button type="button" disabled={busy || voiceBusy || Boolean(text.trim())}
                      onClick={() => note.transcript ? sendNote(note.transcript, note.id) : retrySavedVoiceNote(note)}>
                      {note.transcript ? 'Add transcript to conversation' : 'Retry transcription'}
                    </button>
                  )}
                  {note.report_id ? <p><Link href={`/reports/${note.report_id}`}>Open linked daily report</Link></p> : <p>Waiting for a matching daily report.</p>}
                </details>
              )
            })}
            {voiceError && <p role="alert">{voiceError}</p>}
          </section>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="button" className={styles.review}
            disabled={!draft.turns.length || busy || voiceBusy || Boolean(text.trim())}
            onClick={startReview}>Review draft</button>
          <p className={styles.local}>Draft conversation is kept in this browser tab.</p>
        </>
      )}
      </div>
    </main>
  )
}
