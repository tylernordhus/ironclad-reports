'use client'

import { useEffect, useRef, useState } from 'react'
import ConcreteVoiceChat from './ConcreteVoiceChat'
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

export default function ConcreteFieldLog({ projectId, userId, date, today, onDateChange, visible }) {
  const key = `ironclad-concrete:${userId}:${projectId}:${date}`
  const [draft, setDraft] = useState(empty)
  const [note, setNote] = useState('')
  const [pendingMessage, setPendingMessage] = useState('')
  const [failedMessage, setFailedMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [voiceActive, setVoiceActive] = useState(false)
  const sending = useRef(false)
  const conversation = useRef(null)
  const photoPicker = useRef(null)
  const messageBox = useRef(null)
  const [error, setError] = useState('')
  const [review, setReview] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [photos, setPhotos] = useState([])
  const [progress, setProgress] = useState('')
  const [approved, setApproved] = useState(null)
  const [revisionView, setRevisionView] = useState(null)
  const [editing, setEditing] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [loadingRevision, setLoadingRevision] = useState(false)
  const [canApprove, setCanApprove] = useState(false)
  const [preparingPdf, setPreparingPdf] = useState(false)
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
    if (sending.current || !draft.log.trim() || draft.log.length > 16000) return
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

  async function openRevision(revision) {
    setFile(null)
    setError('')
    if (revision === approved.revision) {
      setRevisionView(null)
      return
    }
    setLoadingRevision(true)
    try {
      const response = await fetch(`${route}/approved?date=${date}&revision=${revision}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not open that revision.')
      setRevisionView(data.approved)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setLoadingRevision(false)
    }
  }

  async function saveRevision() {
    if (!confirming || sending.current || !editing?.trim() || editing.length > 16000) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${route}/approved`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, content: editing, expectedRevision: approved.revision, confirmed: true }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not save the revision.')
      setApproved(data.approved)
      setRevisionView(null)
      setFile(null)
      setEditing(null)
      setConfirming(false)
    } catch (failure) {
      setError(failure.message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const displayedLog = revisionView || approved

  async function preparePdf() {
    if (preparingPdf) return
    setPreparingPdf(true)
    setError('')
    try {
      const response = await fetch(`${route}/approved?date=${encodeURIComponent(displayedLog.work_date)}&revision=${displayedLog.revision}&format=pdf`)
      if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
        const failure = await response.json().catch(() => ({}))
        throw new Error(failure.error || 'Could not prepare the PDF.')
      }
      const project = displayedLog.project_name.replace(/[^a-z0-9 -]/gi, '').slice(0, 60).trim() || 'Project'
      setFile(new File([await response.blob()], `${displayedLog.work_date} - ${project} - Concrete Placement Report - R${displayedLog.revision}.pdf`, {
        type: 'application/pdf',
      }))
    } catch (failure) {
      setError(failure.message || 'Could not prepare the PDF.')
    } finally {
      setPreparingPdf(false)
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
  }, [draft.turns, busy, review, pendingMessage, failedMessage])

  function save(next) {
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Leave the current draft visible if browser storage is unavailable.
    }
    setDraft(next)
  }

  async function send(input, files = [], signal) {
    if (sending.current || (!input.trim() && files.length === 0)) return
    sending.current = true
    setBusy(true)
    setError('')
    const message = input.trim()
    if (message) {
      setPendingMessage(message)
      setFailedMessage('')
      setNote(current => current === input ? '' : current)
    }
    let spokenReply = ''
    let next = draft
    let offset = 0
    let processed = 0
    let pendingNote = message
    const unreadable = []
    if (files.length) setProgress(`Preparing ${files.length} photos…`)
    else setProgress('')
    try {
      do {
        const selected = files.slice(offset, offset + batchSize)
        const body = new FormData()
        body.set('date', date)
        body.set('log', next.log)
        const previousTurn = next.turns.at(-1)
        body.set('followUp', previousTurn?.question ?? previousTurn?.reply ?? '')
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
          const timeout = AbortSignal.timeout(70000)
          const response = await fetch(route, {
            method: 'POST', body, signal: signal && AbortSignal.any ? AbortSignal.any([timeout, signal]) : signal || timeout,
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(data.error || 'Could not update this concrete log.')
          if (signal?.aborted) return
          spokenReply = [data.recap ?? data.reply, data.question].filter(Boolean).join(' ')
          const summary = [pendingNote.trim(), uploaded.length ? `Photos: ${uploaded.map(photo => photo.name).join(', ')}` : '']
            .filter(Boolean).join('\n')
          next = { log: data.log, turns: [...next.turns, { note: summary, reply: data.recap ?? data.reply, question: data.question }].slice(-60) }
          save(next)
          processed += uploaded.length
          pendingNote = ''
          setPendingMessage('')
        }
        offset += selected.length
        setPhotos([...unreadable, ...files.slice(offset)])
      } while (offset < files.length)
      if (files.length) setProgress(`Processed ${processed} of ${files.length} selected photos. Review the log for extracted details.`)
      if (unreadable.length) {
        setError(`Could not open ${unreadable.map(photo => photo.name).join(', ')}. Try replacing those files with JPEG photos or screenshots.`)
      }
      return spokenReply
    } catch (failure) {
      if (signal?.aborted) return
      if (pendingNote) setFailedMessage(pendingNote)
      setPhotos([...new Set([...unreadable, ...files.slice(offset)])])
      if (files.length) setProgress(`Processed ${processed} of ${files.length} selected photos. Remaining photos are ready to retry.`)
      setError(failure.name === 'TimeoutError' ? 'Photo processing timed out. Tap Retry photos to continue.' : failure.message)
    } finally {
      setPendingMessage('')
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-label="Concrete Placement Log">
      <h2>Concrete Placement Log</h2>
      <label htmlFor="concrete-work-date">Pour date</label>{' '}
      <input id="concrete-work-date" type="date" value={date} max={today}
        disabled={busy || voiceActive || editing !== null || preparingPdf || loadingRevision}
        onChange={event => { if (event.target.value) onDateChange(event.target.value) }} />
      {approved && <div className={styles.draft}>
        <h3>Approved concrete log · Revision {displayedLog.revision}</h3>
        {editing !== null ? <>
          <label htmlFor="edit-approved-concrete">Correct the approved log</label>
          <textarea id="edit-approved-concrete" rows={16} value={editing} disabled={busy || confirming}
            onChange={event => setEditing(event.target.value)} />
          {editing.length > 16000 && <p role="alert">Shorten the log to 16,000 characters before saving.</p>}
          {confirming && <p role="status">Are you sure? This will approve revision {approved.revision + 1}. Earlier revisions will stay available.</p>}
          <div className={styles.reviewActions}>
            <button type="button" disabled={busy} onClick={() => {
              if (confirming) setConfirming(false)
              else { setEditing(null); setError('') }
            }}>{confirming ? 'Keep editing' : 'Cancel'}</button>
            <button type="button" className={styles.primary}
              disabled={busy || !editing.trim() || editing.trim() === approved.content.trim() || editing.length > 16000}
              onClick={confirming ? saveRevision : () => setConfirming(true)}>
              {busy ? 'Saving…' : confirming ? 'Confirm and save' : 'Save as new revision'}
            </button>
          </div>
        </> : <>
          {approved.revision > 1 && <>
            <label htmlFor="concrete-revision">View revision</label>
            <select id="concrete-revision" disabled={loadingRevision || preparingPdf}
              value={displayedLog.revision} onChange={event => void openRevision(Number(event.target.value))}>
              {Array.from({ length: approved.revision }, (_, index) => approved.revision - index).map(revision =>
                <option key={revision} value={revision}>{revision}{revision === approved.revision ? ' (current)' : ''}</option>)}
            </select>
          </>}
          <p className={styles.concreteText}>{displayedLog.content}</p>
          <div className={styles.reviewActions}>
            {canApprove && !revisionView && <button type="button" disabled={loadingRevision || preparingPdf}
              onClick={() => { setError(''); setEditing(approved.content) }}>Edit approved log</button>}
            <button type="button" disabled={loadingRevision || preparingPdf} onClick={preparePdf}>
              {preparingPdf ? 'Preparing PDF…' : 'Prepare PDF'}
            </button>
            {file && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) &&
              <button type="button" onClick={share}>Share to Drive</button>}
            {file && downloadUrl && <a href={downloadUrl} download={file.name}>Download PDF</a>}
          </div>
        </>}
      </div>}
      {!approved && !review && <>
        <div ref={conversation} className={`${styles.conversation} ${styles.concreteConversation}`}
          role="log" aria-label="Concrete log conversation" tabIndex={0}>
          <p className={styles.assistant}>Tell me what you want to log, or add a photo of a ticket or test sheet.</p>
          {draft.turns.map((turn, index) => (
            <div className={styles.exchange} key={index}>
              <p className={styles.inspector}>{turn.note}</p>
              <div className={styles.assistant}>
                {turn.reply && <p>{turn.reply}</p>}
                {turn.question && <p className={styles.concreteQuestion}>{turn.question}</p>}
              </div>
            </div>
          ))}
          {pendingMessage && <p className={styles.inspector}>{pendingMessage}</p>}
          {busy && <p className={styles.assistant} role="status">{pendingMessage ? 'Field Assistant is replying…' : 'Reading photos…'}</p>}
          {failedMessage && <div className={styles.inspector}>
            <p>{failedMessage}</p>
            <div className={styles.concreteTools}>
              <button type="button" disabled={busy || voiceActive} onClick={() => void send(failedMessage)}>Retry message</button>
              <button type="button" disabled={busy || Boolean(note.trim())} onClick={() => {
                setNote(failedMessage)
                setFailedMessage('')
                messageBox.current?.focus()
              }}>Edit message</button>
            </div>
          </div>}
        </div>
        <form className={styles.concreteComposer} onSubmit={event => {
          event.preventDefault()
          if (!note.trim() || busy || voiceActive) return
          messageBox.current?.focus()
          void send(note)
        }}>
          <textarea ref={messageBox} aria-label="Message Field Assistant" aria-describedby="concrete-dictation"
            placeholder="Message Field Assistant…" rows={2} maxLength={4000}
            value={note} onChange={event => setNote(event.target.value)}
            onPaste={event => {
              const box = event.currentTarget
              const incoming = event.clipboardData.getData('text')
              if (note.length - (box.selectionEnd - box.selectionStart) + incoming.length <= 4000) return
              event.preventDefault()
              setError('This paste is too long for one message. Use Paste a complete log to keep all the text.')
            }} />
          <div className={styles.concreteTools}>
            <input ref={photoPicker} type="file" accept="image/*" multiple hidden disabled={busy || voiceActive}
              onChange={event => {
                const selection = Array.from(event.target.files)
                event.target.value = ''
                if (!selection.length) return
                const queued = [...photos, ...selection]
                setPhotos(queued)
                void send('', queued)
              }} />
            <button type="button" disabled={busy || voiceActive} onClick={() => photoPicker.current?.click()}>Add photos</button>
            {visible && <ConcreteVoiceChat disabled={busy || Boolean(note.trim())} active={voiceActive} setActive={setVoiceActive}
              onTurn={(transcript, signal) => send(transcript, [], signal)} />}
            <button type="submit" className={styles.primary} disabled={busy || voiceActive || !note.trim()}>Send</button>
          </div>
          <p id="concrete-dictation" className={styles.concreteHint}>To dictate on iPhone, tap the mic on your keyboard.</p>
          {progress && <p role="status">{progress}</p>}
          <button type="button" disabled={busy || voiceActive || photos.length > 0}
            onClick={() => { setError(''); setPasting(true); setReview(true) }}>Paste a complete log</button>
          {!busy && photos.length > 0 && <div className={styles.concreteTools}>
            <span>{photos.length} photos remaining</span>
            <button type="button" disabled={voiceActive} onClick={() => void send('', photos)}>Retry photos</button>
            <button type="button" onClick={() => setPhotos([])}>Clear photos</button>
          </div>}
        </form>
      </>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!approved && (draft.log || review) && (
        <div className={styles.draft}>
          <label htmlFor={review ? 'concrete-review' : undefined}>{review ? (pasting ? 'Paste or edit your complete concrete log' : 'Review and edit') : 'Current concrete log'}</label>
          {review ? (
            <textarea id="concrete-review" rows={16} value={draft.log}
              onChange={event => save({ ...draft, log: event.target.value })} />
          ) : <details className={styles.concretePreview}>
            <summary>View running log</summary>
            <p className={styles.concreteText}>{draft.log}</p>
          </details>}
          <button type="button" disabled={busy || voiceActive || (!review && (Boolean(note.trim()) || photos.length > 0))}
            onClick={() => { setPasting(false); setReview(!review) }}>{review ? 'Back to conversation' : 'Review concrete log'}</button>
          {review && draft.log.length > 16000 && <p role="alert">
            The log is {draft.log.length.toLocaleString()} characters. Shorten it to 16,000 characters to approve. Your text is still here.
          </p>}
          {review && canApprove && <button type="button" className={styles.primary}
            disabled={busy || !draft.log.trim() || draft.log.length > 16000} onClick={approve}>{busy ? 'Saving…' : 'Approve and save'}</button>}
        </div>
      )}
      {!approved && <p className={styles.local}>The concrete draft is kept in this browser tab until approved.</p>}
    </section>
  )
}
