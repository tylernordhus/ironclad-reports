'use client'

import { useEffect, useRef, useState } from 'react'
import ReportVoiceNote from './ReportVoiceNote'
import styles from './FieldAssistant.module.css'

const empty = { log: '', turns: [] }
const batchSize = 3
const maxPhotoBytes = 1_000_000

async function ticketPhoto(file) {
  if (file.type === 'image/jpeg' && file.size <= maxPhotoBytes) return file
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Photo load timed out')), 12000)
      image.onload = () => { clearTimeout(timer); resolve() }
      image.onerror = () => { clearTimeout(timer); reject(new Error('Could not read photo')) }
      image.src = url
    })
    const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.88, 0.7, 0.52]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob?.size && blob.size <= maxPhotoBytes) return blob
    }
    throw new Error('Photo is too large')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function ConcreteFieldLog({ projectId, userId, date }) {
  const key = `ironclad-concrete:${userId}:${projectId}:${date}`
  const [draft, setDraft] = useState(empty)
  const [note, setNote] = useState('')
  const [recording, setRecording] = useState(null)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const conversation = useRef(null)
  const photoPicker = useRef(null)
  const [error, setError] = useState('')
  const [review, setReview] = useState(false)
  const [photos, setPhotos] = useState([])
  const [progress, setProgress] = useState('')
  const [approved, setApproved] = useState(null)
  const [canApprove, setCanApprove] = useState(false)
  const [file, setFile] = useState(null)
  const [downloadUrl, setDownloadUrl] = useState('')
  const route = `/api/projects/${encodeURIComponent(projectId)}/field-assistant/concrete`

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${route}/approved?date=${date}`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Could not check approval status.')
        setApproved(data.approved)
        setCanApprove(data.canApprove)
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [route, date])

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setDownloadUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  async function approve() {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${route}/approved`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, content: draft.log }),
      })
      const data = await response.json()
      if (data.approved) setApproved(data.approved)
      if (!response.ok) throw new Error(data.error || 'Could not approve the log.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  async function preparePdf() {
    setBusy(true)
    setError('')
    try {
      const { createConcreteLogPdf } = await import('@/lib/concrete-log-pdf')
      setFile(await createConcreteLogPdf(approved))
    } catch {
      setError('Could not prepare the PDF.')
    } finally {
      setBusy(false)
    }
  }

  async function share() {
    try {
      await navigator.share({ files: [file] })
    } catch (failure) {
      if (failure.name !== 'AbortError') setError('Sharing was unavailable. Download the PDF and upload it from Drive.')
    }
  }

  useEffect(() => {
    try {
      const cached = sessionStorage.getItem(key)
      if (cached) setDraft(JSON.parse(cached))
    } catch {
      // The draft is still usable without browser storage.
    }
  }, [key])

  useEffect(() => {
    const thread = conversation.current
    if (thread) thread.scrollTop = thread.scrollHeight
  }, [draft.turns, busy, review])

  function save(next) {
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Leave the current draft visible if browser storage is unavailable.
    }
    setDraft(next)
  }

  async function send(input, files = [], preserveMessage = false) {
    if (sending.current || (!input.trim() && files.length === 0)) return
    sending.current = true
    setBusy(true)
    setError('')
    let next = draft
    let offset = 0
    let processed = 0
    let pendingNote = input
    const unreadable = []
    if (files.length) setProgress(`Preparing ${files.length} photos…`)
    else setProgress('')
    try {
      do {
        const selected = files.slice(offset, offset + batchSize)
        const body = new FormData()
        body.set('date', date)
        body.set('log', next.log)
        body.set('followUp', next.turns.at(-1)?.reply || '')
        body.set('note', pendingNote)
        const uploaded = []
        for (const file of selected) {
          try {
            const image = await ticketPhoto(file)
            body.append('photo', image, file.name)
            uploaded.push(file)
          } catch {
            if (!unreadable.includes(file)) unreadable.push(file)
          }
        }
        if (uploaded.length || pendingNote.trim()) {
          if (files.length) {
            setProgress(`Reading photos ${offset + 1}–${offset + selected.length} of ${files.length}…`)
          }
          const response = await fetch(route, { method: 'POST', body, signal: AbortSignal.timeout(70000) })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(data.error || 'Could not update this concrete log.')
          const summary = [pendingNote.trim(), uploaded.length ? `Photos: ${uploaded.map(photo => photo.name).join(', ')}` : '']
            .filter(Boolean).join('\n')
          next = { log: data.log, turns: [...next.turns, { note: summary, reply: data.reply }].slice(-60) }
          save(next)
          processed += uploaded.length
          pendingNote = ''
          if (!preserveMessage) setNote(current => current === input ? '' : current)
        }
        offset += selected.length
        setPhotos([...unreadable, ...files.slice(offset)])
      } while (offset < files.length)
      if (files.length) setProgress(`Processed ${processed} of ${files.length} selected photos. Review the log for extracted details.`)
      if (unreadable.length) {
        setError(`Could not open ${unreadable.map(photo => photo.name).join(', ')}. Try replacing those files with JPEG photos or screenshots.`)
      }
    } catch (failure) {
      setPhotos([...new Set([...unreadable, ...files.slice(offset)])])
      if (files.length) setProgress(`Processed ${processed} of ${files.length} selected photos. Remaining photos are ready to retry.`)
      setError(failure.name === 'TimeoutError' ? 'Photo processing timed out. Tap Retry photos to continue.' : failure.message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-label="Concrete Placement Log">
      <h2>Concrete Placement Log</h2>
      {approved && <div className={styles.draft}>
        <h3>Approved concrete log</h3>
        <p className={styles.concreteText}>{approved.content}</p>
        <div className={styles.reviewActions}>
          <button type="button" disabled={busy} onClick={preparePdf}>Prepare PDF</button>
          {file && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) &&
            <button type="button" onClick={share}>Share to Drive</button>}
          {file && downloadUrl && <a href={downloadUrl} download={file.name}>Download PDF</a>}
        </div>
      </div>}
      {!approved && !review && <>
        <div ref={conversation} className={`${styles.conversation} ${styles.concreteConversation}`}
          role="log" aria-label="Concrete log conversation" tabIndex={0}>
          <p className={styles.assistant}>Tell me what you want to log, or add a photo of a ticket or test sheet.</p>
          {draft.turns.map((turn, index) => (
            <div className={styles.exchange} key={index}>
              <p className={styles.inspector}>{turn.note}</p>
              <p className={styles.assistant}>{turn.reply}</p>
            </div>
          ))}
          {busy && <p className={styles.assistant}>Updating the log…</p>}
        </div>
        <form className={styles.concreteComposer} onSubmit={event => { event.preventDefault(); void send(note) }}>
          <textarea aria-label="Message Field Assistant" placeholder="Message Field Assistant…" rows={2} maxLength={4000}
            value={note} onChange={event => setNote(event.target.value)} />
          <div className={styles.concreteTools}>
            <input ref={photoPicker} type="file" accept="image/*" multiple hidden disabled={busy || voiceBusy}
              onChange={event => {
                const selection = Array.from(event.target.files)
                event.target.value = ''
                if (!selection.length) return
                const queued = [...photos, ...selection]
                setPhotos(queued)
                void send('', queued, true)
              }} />
            <button type="button" disabled={busy || voiceBusy} onClick={() => photoPicker.current?.click()}>Add photos</button>
            <ReportVoiceNote conversation className={styles.concreteVoice}
              note={recording} setNote={setRecording} onBusyChange={setVoiceBusy} disabled={busy}
              onUseText={transcript => {
                setRecording(null)
                setNote(current => [current.trimEnd(), transcript.trim()].filter(Boolean).join(' ').slice(0, 4000))
              }} />
            <button type="submit" className={styles.primary} disabled={busy || voiceBusy || !note.trim()}>Send</button>
          </div>
          {progress && <p role="status">{progress}</p>}
          {!busy && photos.length > 0 && <div className={styles.concreteTools}>
            <span>{photos.length} photos remaining</span>
            <button type="button" disabled={voiceBusy} onClick={() => void send('', photos, true)}>Retry photos</button>
            <button type="button" onClick={() => setPhotos([])}>Clear photos</button>
          </div>}
        </form>
      </>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!approved && (draft.log || review) && (
        <div className={styles.draft}>
          <label htmlFor={review ? 'concrete-review' : undefined}>{review ? 'Review and edit' : 'Current concrete log'}</label>
          {review ? (
            <textarea id="concrete-review" rows={16} maxLength={16000} value={draft.log}
              onChange={event => save({ ...draft, log: event.target.value })} />
          ) : <details className={styles.concretePreview}>
            <summary>View running log</summary>
            <p className={styles.concreteText}>{draft.log}</p>
          </details>}
          <button type="button" disabled={busy || voiceBusy || Boolean(note.trim()) || photos.length > 0}
            onClick={() => setReview(!review)}>{review ? 'Back to conversation' : 'Review concrete log'}</button>
          {review && canApprove && <button type="button" className={styles.primary}
            disabled={busy || !draft.log.trim()} onClick={approve}>{busy ? 'Saving…' : 'Approve and save'}</button>}
        </div>
      )}
      {!approved && <p className={styles.local}>The concrete draft is kept in this browser tab until approved.</p>}
    </section>
  )
}
