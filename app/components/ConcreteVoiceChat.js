'use client'

import { useEffect, useRef, useState } from 'react'
import { voiceExtension, voiceMaxBytes } from '@/lib/report-voice'
import styles from './FieldAssistant.module.css'

const silenceMs = 1250
const waitForSpeechMs = 25000
const maxTurnMs = 45000

function listen(session) {
  const { analyser, stream, signal } = session
  const mimeType = ['audio/mp4', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type))
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 })
  const samples = new Float32Array(analyser.fftSize)
  const chunks = []
  return new Promise((resolve, reject) => {
    const started = performance.now()
    let lastSpeech = 0
    let voicedFrames = 0
    let timer

    function cleanup() {
      clearInterval(timer)
      signal.removeEventListener('abort', cancel)
    }

    function finish() {
      cleanup()
      if (recorder.state !== 'inactive') recorder.stop()
    }

    function cancel() {
      finish()
      resolve(null)
    }

    recorder.ondataavailable = event => {
      if (event.data.size) chunks.push(event.data)
    }
    recorder.onerror = () => {
      cleanup()
      reject(new Error('The microphone stopped responding. Start voice chat again.'))
    }
    recorder.onstop = () => {
      cleanup()
      if (signal.aborted || voicedFrames < 3) return resolve(null)
      const type = chunks[0]?.type || recorder.mimeType
      const extension = voiceExtension(type)
      const audio = new File(chunks, `concrete-note.${extension || 'audio'}`, { type })
      if (!extension || !audio.size || audio.size > voiceMaxBytes) {
        return reject(new Error('Could not read this recording. Try a shorter reply.'))
      }
      resolve(audio)
    }
    if (signal.aborted) return resolve(null)
    signal.addEventListener('abort', cancel, { once: true })
    recorder.start()
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
      const now = performance.now()
      if (rms >= 0.018) {
        voicedFrames += 1
        lastSpeech = now
      }
      if ((voicedFrames >= 3 && now - lastSpeech >= silenceMs) ||
          (voicedFrames < 3 && now - started >= waitForSpeechMs) ||
          now - started >= maxTurnMs) finish()
    }, 60)
  })
}

function say(text, signal) {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'en-US'
    const timer = setTimeout(() => {
      finish()
      speechSynthesis.cancel()
      reject(new Error('The spoken reply did not play. You can read it in the chat.'))
    }, 22000)
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
    function cancel() {
      finish()
      speechSynthesis.cancel()
      resolve()
    }
    utterance.onend = () => { finish(); resolve() }
    utterance.onerror = () => {
      finish()
      if (signal.aborted) resolve()
      else reject(new Error('The spoken reply did not play. You can read it in the chat.'))
    }
    signal.addEventListener('abort', cancel, { once: true })
    speechSynthesis.speak(utterance)
  })
}

function closeSession(session) {
  if (!session) return
  session.controller.abort()
  session.stream?.getTracks().forEach(track => track.stop())
  if (session.context?.state !== 'closed') session.context?.close().catch(() => {})
}

export default function ConcreteVoiceChat({ disabled, active, setActive, onTurn }) {
  const current = useRef(null)
  const latestTurn = useRef(onTurn)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  useEffect(() => { latestTurn.current = onTurn }, [onTurn])

  function stop() {
    const session = current.current
    current.current = null
    closeSession(session)
    setActive(false)
    setStatus('')
  }

  useEffect(() => {
    function onVisibility() {
      if (document.hidden && current.current) {
        closeSession(current.current)
        current.current = null
        setActive(false)
        setStatus('')
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      closeSession(current.current)
      current.current = null
      setActive(false)
    }
  }, [setActive])

  async function start() {
    if (current.current) return
    setError('')
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!Audio || !window.MediaRecorder || !navigator.mediaDevices?.getUserMedia || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setError('Voice chat needs a browser with microphone and speech playback support. You can still send a message in the chat.')
      return
    }
    const controller = new AbortController()
    const session = { controller, signal: controller.signal }
    current.current = session
    setActive(true)
    setStatus('Opening microphone…')
    try {
      session.context = new Audio()
      const resume = session.context.resume()
      const greeting = say('I’m listening. Tell me about the pour.', session.signal)
      const microphone = navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      }).then(stream => {
        if (session.signal.aborted) stream.getTracks().forEach(track => track.stop())
        else session.stream = stream
      })
      await Promise.all([resume, microphone, greeting])
      if (session.signal.aborted) return

      session.analyser = session.context.createAnalyser()
      session.analyser.fftSize = 1024
      session.source = session.context.createMediaStreamSource(session.stream)
      session.source.connect(session.analyser)
      while (!session.signal.aborted) {
        setStatus('Listening…')
        const audio = await listen(session)
        if (session.signal.aborted) return
        if (!audio) {
          setStatus('Voice chat paused after silence.')
          break
        }
        setStatus('Turning speech into a message…')
        const form = new FormData()
        form.set('audio', audio)
        const response = await fetch('/api/reports/transcribe', { method: 'POST', body: form, signal: session.signal })
        const result = await response.json().catch(() => ({}))
        if (session.signal.aborted) return
        if (response.status === 422) continue
        if (!response.ok || !result.text?.trim()) throw new Error(result.error || 'Could not transcribe your reply.')
        setStatus('Field Assistant is replying…')
        const answer = await latestTurn.current(result.text.trim().slice(0, 4000), session.signal)
        if (session.signal.aborted) return
        if (!answer) {
          setStatus('Voice chat paused. You can retry the message in the chat.')
          break
        }
        setStatus('Field Assistant is speaking…')
        await say(answer, session.signal)
      }
    } catch (failure) {
      if (!session.signal.aborted) {
        setError(failure.name === 'NotAllowedError' ? 'Allow microphone access to start voice chat.' : failure.message)
        setStatus('')
      }
    } finally {
      if (current.current === session) {
        current.current = null
        closeSession(session)
        setActive(false)
      }
    }
  }

  return (
    <div className={styles.concreteVoiceChat}>
      <button type="button" disabled={!active && disabled} onClick={active ? stop : start}>
        {active ? 'Stop voice chat' : 'Start voice chat'}
      </button>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
