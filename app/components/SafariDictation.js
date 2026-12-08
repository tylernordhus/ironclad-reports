'use client'

import { useEffect, useRef, useState } from 'react'
import VoiceMicrophone from './VoiceMicrophone'

export function safariSpeechRecognition() {
  if (typeof window === 'undefined' || !window.isSecureContext) return null
  const agent = window.navigator.userAgent
  if (!/Safari\//.test(agent) || /(?:Chrome|Chromium|CriOS|FxiOS|EdgiOS|OPiOS)\//.test(agent)) return null
  return window.webkitSpeechRecognition || window.SpeechRecognition || null
}

export default function SafariDictation({ className, disabled, onBusyChange, onUseText, onUseRecorder }) {
  const active = useRef(null)
  const [phase, setPhase] = useState('')
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')

  useEffect(() => () => {
    if (!active.current) return
    const { recognizer, timer } = active.current
    active.current = null
    clearTimeout(timer)
    recognizer.abort()
  }, [])

  function start() {
    if (active.current) return
    const Recognition = safariSpeechRecognition()
    if (!Recognition) {
      onUseRecorder()
      return
    }
    const recognizer = new Recognition()
    recognizer.lang = 'en-US'
    // Safari can finish an utterance after a pause. Treat each activation as a note.
    recognizer.continuous = false
    recognizer.interimResults = true
    let finalText = ''
    let failure = ''
    setError('')
    setInterim('')
    setPhase('starting')
    onBusyChange(true)

    function finish() {
      if (active.current?.recognizer !== recognizer) return
      clearTimeout(active.current.timer)
      active.current = null
      setPhase('')
      setInterim('')
      onBusyChange(false)
      if (finalText) onUseText(finalText)
      else if (failure === 'not-allowed' || failure === 'service-not-allowed') {
        setError('Allow microphone access in Safari and check that Siri is enabled. You can also dictate into the note box with your iPhone keyboard.')
      } else {
        setError('No speech came through. Try again or use the microphone on your iPhone keyboard.')
      }
    }

    recognizer.onstart = () => setPhase('listening')
    recognizer.onresult = event => {
      const results = Array.from(event.results)
      finalText = results.filter(result => result.isFinal).map(result => result[0].transcript.trim()).filter(Boolean).join(' ')
      setInterim(results.filter(result => !result.isFinal).map(result => result[0].transcript.trim()).filter(Boolean).join(' '))
    }
    recognizer.onerror = event => {
      failure = event.error
      finish()
    }
    recognizer.onend = finish
    active.current = { recognizer, timer: setTimeout(() => {
      recognizer.abort()
      finish()
    }, 60000) }
    try {
      recognizer.start()
    } catch {
      finish()
    }
  }

  function stop() {
    if (!active.current) return
    setPhase('finishing')
    active.current.recognizer.stop()
  }

  return (
    <div className={className}>
      {phase ? (
        <button type="button" disabled={phase !== 'listening'} onClick={stop}>Finish speaking</button>
      ) : (
        <button type="button" aria-label="Tap to speak" disabled={disabled} onClick={start}><VoiceMicrophone /></button>
      )}
      {phase && <p role="status">{phase === 'starting' ? 'Waiting for microphone…' : phase === 'finishing' ? 'Finishing…' : 'Listening…'}</p>}
      {interim && <p>{interim}</p>}
      {error && <p role="alert">{error}</p>}
      {error && !phase && <button type="button" onClick={onUseRecorder}>Use audio recorder</button>}
      <small>Speech recognition by Safari</small>
    </div>
  )
}
