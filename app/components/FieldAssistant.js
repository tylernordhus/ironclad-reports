'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import ReportVoiceNote from './ReportVoiceNote'
import SafariDictation, { safariSpeechRecognition } from './SafariDictation'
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

export default function FieldAssistant({ projectId, projectName, userId, preferRecorder }) {
  const [date, setDate] = useState('')
  const [draft, setDraft] = useState(emptyDraft)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [recording, setRecording] = useState(null)
  const [useSafariDictation, setUseSafariDictation] = useState(false)

  useEffect(() => {
    setUseSafariDictation(!preferRecorder && Boolean(safariSpeechRecognition()))
  }, [preferRecorder])
  const cacheKey = date ? `ironclad-field-assistant:${userId}:${projectId}:${date}` : ''

  useEffect(() => {
    const localDate = workDate()
    try {
      const cached = sessionStorage.getItem(`ironclad-field-assistant:${userId}:${projectId}:${localDate}`)
      if (cached) {
        const { pendingNote, ...savedDraft } = JSON.parse(cached)
        setDraft({ ...emptyDraft, ...savedDraft })
        if (typeof pendingNote === 'string') setText(pendingNote)
      }
    } catch {
      // The session can continue when browser storage is unavailable.
    }
    setDate(localDate)
  }, [userId, projectId])

  useEffect(() => {
    if (!cacheKey) return
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ ...draft, pendingNote: text }))
    } catch {
      // Keep the current draft open even if storage is full or disabled.
    }
  }, [cacheKey, draft, text])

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

  async function sendNote(input) {
    const note = input.trim()
    if (!date || busy || !note) return
    if (/^(?:please )?finalize (?:today[’']s|the) (?:daily )?report[.!]?$/i.test(note)) {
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
    const turns = [...draft.turns, { note }]
    try {
      const { reply, activities, concerns } = await updateDraft(turns, false)
      turns[turns.length - 1] = { note, reply }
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
        <div><h1>{projectName}</h1><span>{displayDate}{date && ' · Daily report'}</span></div>
        <span className={styles.badge}>Draft</span>
      </div>

      {reviewing ? (
        <section className={styles.draft} aria-label="Review daily report">
          <label htmlFor="report-review">Review daily report</label>
          <textarea
            id="report-review"
            rows={10}
            value={draft.reviewText}
            onChange={event => setDraft({ ...draft, reviewText: event.target.value })}
          />
          <p>Your draft is open for edits. Copy it when you’re ready.</p>
          <div className={styles.reviewActions}>
            <button type="button" onClick={() => setReviewing(false)}>Back to conversation</button>
            <button type="button" className={styles.primary} disabled={!draft.reviewText?.trim()} onClick={copyDraft}>Copy draft</button>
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
            {useSafariDictation ? (
              <SafariDictation
                className={styles.voice}
                disabled={!date || busy || Boolean(text.trim())}
                onBusyChange={setVoiceBusy}
                onUseText={transcript => { void sendNote(transcript) }}
                onUseRecorder={() => setUseSafariDictation(false)}
              />
            ) : <ReportVoiceNote
              conversation
              className={styles.voice}
              note={recording}
              setNote={setRecording}
              onBusyChange={setVoiceBusy}
              disabled={!date || busy || Boolean(text.trim())}
              onUseText={transcript => { setRecording(null); void sendNote(transcript) }}
            />}
            {preferRecorder && !useSafariDictation && (
              <p className={styles.local}>Tap Finish recording when you’re done speaking.</p>
            )}
            <form onSubmit={event => { event.preventDefault(); void sendNote(text) }}>
              <label htmlFor="field-note">Type a note</label>
              <textarea id="field-note" rows={2} maxLength={4000} value={text}
                onChange={event => setText(event.target.value)} disabled={busy || voiceBusy} />
              <button className={styles.primary} disabled={!date || busy || voiceBusy || !text.trim()}>
                {busy ? 'Updating…' : 'Send note'}
              </button>
            </form>
          </div>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="button" className={styles.review}
            disabled={!draft.turns.length || busy || voiceBusy || Boolean(text.trim())}
            onClick={startReview}>Review draft</button>
          <p className={styles.local}>Draft conversation is kept in this browser tab.</p>
        </>
      )}
    </main>
  )
}
