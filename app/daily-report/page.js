'use client'

export const dynamic = 'force-dynamic'

import { Suspense, useState, useEffect, useRef } from 'react'
import ReportVoiceNote from '@/app/components/ReportVoiceNote'
import { useSearchParams, useRouter } from 'next/navigation'
import {
  FormBackLink,
  FormHero,
  FormPage,
  formFieldStyle as fieldStyle,
  formInputStyle as inputStyle,
  formLabelStyle as labelStyle,
  formSectionStyle,
  formSubmitButtonStyle,
  formTextAreaStyle,
} from '@/app/components/FormUi'

export default function DailyReport() {
  return (
    <Suspense>
      <DailyReportInner />
    </Suspense>
  )
}

function DailyReportInner() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const project_id = searchParams.get('project_id') || ''
  const project_name_param = searchParams.get('project_name') || ''

  const today = new Date().toISOString().split('T')[0]
  const [fields, setFields] = useState({
    project_name: project_name_param,
    report_date: today,
    crew_count: '',
    work_completed: '',
    equipment_used: '',
    safety_issues: '',
    weather: '',
    submitted_by: '',
    weather_delay: false,
    weather_delay_hours: '',
    on_schedule: true,
  })
  const [copyState, setCopyState] = useState('idle') // idle | loading | copied | none
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [weatherSource, setWeatherSource] = useState('')
  const [prefillLoading, setPrefillLoading] = useState(false)
  const [prefillNote, setPrefillNote] = useState('')
  const [polishState, setPolishState] = useState('idle') // idle | loading | done
  const [equipmentList, setEquipmentList] = useState([])
  const [newEquipment, setNewEquipment] = useState('')
  const [addingEquipment, setAddingEquipment] = useState(false)
  const [photoEntries, setPhotoEntries] = useState([{ id: 1, label: '' }])
  const [readingPhoto, setReadingPhoto] = useState(null)
  const [photoMessage, setPhotoMessage] = useState('')
  const [voiceNote, setVoiceNote] = useState(null)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const fileRefs = useRef({})
  const nextPhotoId = useRef(2)

  useEffect(() => {
    if (!project_id) router.replace('/select-project?for=daily-report')
  }, [project_id, router])

  async function fetchSmartPrefill() {
    if (!project_id || !fields.report_date) return

    setPrefillLoading(true)
    setWeatherLoading(true)
    setPrefillNote('')

    try {
      const reportQuery = new URLSearchParams({ before: fields.report_date }).toString()
      const previousReportPromise = fetch(`/api/reports/latest/${project_id}?${reportQuery}`)
        .then(r => r.json())
        .catch(() => ({ report: null }))

      const weatherPromise = new Promise((resolve) => {
        const fetchProjectWeather = () => {
          fetch(`/api/weather/${project_id}?date=${fields.report_date}`)
            .then(r => r.json())
            .then(data => resolve(data))
            .catch(() => resolve({ weather: null, source: null }))
        }

        if (typeof navigator === 'undefined' || !navigator.geolocation) {
          fetchProjectWeather()
          return
        }

        navigator.geolocation.getCurrentPosition(
          position => {
            const params = new URLSearchParams({
              date: fields.report_date,
              lat: String(position.coords.latitude),
              lon: String(position.coords.longitude),
            }).toString()

            fetch(`/api/weather/${project_id}?${params}`)
              .then(r => r.json())
              .then(data => resolve(data))
              .catch(() => fetchProjectWeather())
          },
          () => fetchProjectWeather(),
          {
            enableHighAccuracy: false,
            timeout: 5000,
            maximumAge: 10 * 60 * 1000,
          }
        )
      })

      const [{ report }, weatherData] = await Promise.all([previousReportPromise, weatherPromise])

      setFields(f => ({
        ...f,
        crew_count: f.crew_count || String(report?.crew_count ?? ''),
        equipment_used: f.equipment_used || report?.equipment_used || '',
        submitted_by: f.submitted_by || report?.submitted_by || '',
        weather: f.weather || weatherData?.weather || '',
      }))

      setWeatherSource(
        weatherData?.source === 'device'
          ? 'GPS weather'
          : weatherData?.source === 'project'
            ? 'Project weather'
            : ''
      )

      if (report?.report_date || weatherData?.weather) {
        const parts = []
        if (report?.report_date) parts.push(`Crew and submitter pulled from ${report.report_date}`)
        if (weatherData?.weather) parts.push(`Weather loaded from ${weatherData?.source === 'device' ? 'your location' : 'the project location'}`)
        setPrefillNote(parts.join(' · '))
      } else {
        setPrefillNote('No prior report or weather prefill was available for this date.')
      }
    } finally {
      setPrefillLoading(false)
      setWeatherLoading(false)
    }
  }

  useEffect(() => {
    if (!project_id || !fields.report_date) return
    fetchSmartPrefill()
  }, [project_id, fields.report_date])

  // Load project equipment list
  useEffect(() => {
    if (!project_id) return
    fetch(`/api/projects/${project_id}/equipment`)
      .then(r => r.json())
      .then(({ equipment_list }) => setEquipmentList(equipment_list || []))
      .catch(() => {})
  }, [project_id])

  async function handleAddEquipment() {
    if (!newEquipment.trim()) return
    setAddingEquipment(true)
    try {
      const res = await fetch(`/api/projects/${project_id}/equipment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: newEquipment.trim() }),
      })
      const { equipment_list } = await res.json()
      setEquipmentList(equipment_list || [])
      setNewEquipment('')
    } catch {}
    setAddingEquipment(false)
  }

  function set(field) {
    return (e) => setFields(f => ({ ...f, [field]: e.target.value }))
  }

  async function handleCopy() {
    setCopyState('loading')
    try {
      const res = await fetch(`/api/reports/latest/${project_id}`)
      const { report } = await res.json()
      if (!report) { setCopyState('none'); return }
      setFields(f => ({
        ...f,
        project_name: report.project_name || f.project_name,
        crew_count: String(report.crew_count ?? f.crew_count),
        work_completed: report.work_completed || '',
        equipment_used: report.equipment_used || '',
        safety_issues: report.safety_issues || '',
        weather: report.weather || '',
        submitted_by: report.submitted_by || '',
      }))
      setCopyState('copied')
    } catch {
      setCopyState('idle')
    }
  }

  async function handlePolish() {
    if (!fields.work_completed.trim()) return
    setPolishState('loading')
    try {
      const res = await fetch('/api/reports/polish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: fields.work_completed }),
      })
      const data = await res.json()
      if (data.polished) {
        setFields(f => ({ ...f, work_completed: data.polished }))
        setPolishState('done')
        setTimeout(() => setPolishState('idle'), 3000)
      } else {
        alert('AI Polish failed. Make sure ANTHROPIC_API_KEY is set in Vercel and redeploy.')
        setPolishState('idle')
      }
    } catch {
      alert('AI Polish failed. Check your network connection.')
      setPolishState('idle')
    }
  }

  async function readPhoto(entry) {
    const photo = fileRefs.current[entry.id]?.files?.[0]
    if (!photo || readingPhoto !== null) return
    setReadingPhoto(entry.id)
    setPhotoMessage('')
    try {
      const body = new FormData()
      body.append('photo', photo)
      const response = await fetch('/api/reports/read-photo', { method: 'POST', body })
      if (response.status === 413) throw new Error('Choose a photo under 4 MB to read it.')
      const result = await response.json()
      if (!response.ok || !result.text) throw new Error(result.error || 'Photo reading failed.')
      setFields(current => ({
        ...current,
        work_completed: [current.work_completed.trim(), result.text].filter(Boolean).join('\n\n'),
      }))
      setPhotoEntries(entries => entries.map(item => item.id === entry.id ? { ...item, extracted: true } : item))
      setPhotoMessage('Photo notes added. Check them against the original before approving.')
    } catch (error) {
      setPhotoMessage(error.message)
    } finally {
      setReadingPhoto(null)
    }
  }

  function addPhoto() {
    const id = nextPhotoId.current++
    setPhotoEntries(prev => [...prev, { id, label: '' }])
  }

  function removePhoto(id) {
    setPhotoEntries(prev => prev.filter(e => e.id !== id))
    delete fileRefs.current[id]
  }

  function setPhotoLabel(id, label) {
    setPhotoEntries(prev => prev.map(e => e.id === id ? { ...e, label } : e))
  }

  function toggleEquipment(item) {
    setFields(f => {
      const current = f.equipment_used ? f.equipment_used.split(', ').filter(Boolean) : []
      const next = current.includes(item)
        ? current.filter(e => e !== item)
        : [...current, item]
      return { ...f, equipment_used: next.join(', ') }
    })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (voiceBusy || readingPhoto !== null || submitting) return
    setSubmitting(true)

    const fd = new FormData()
    fd.append('project_id', project_id)
    fd.append('project_name', fields.project_name)
    fd.append('report_date', fields.report_date)
    fd.append('crew_count', fields.crew_count)
    fd.append('work_completed', fields.work_completed)
    fd.append('equipment_used', fields.equipment_used)
    fd.append('safety_issues', fields.safety_issues)
    fd.append('weather', fields.weather)
    fd.append('submitted_by', fields.submitted_by)
    fd.append('weather_delay', fields.weather_delay ? 'true' : 'false')
    fd.append('weather_delay_hours', fields.weather_delay ? fields.weather_delay_hours : '')
    fd.append('on_schedule', fields.on_schedule ? 'true' : 'false')

    if (voiceNote) {
      fd.append('voice_audio', voiceNote.audio)
      fd.append('voice_transcript', voiceNote.transcript)
      fd.append('voice_ai_rewrite', voiceNote.rewrite)
    }

    for (const entry of photoEntries) {
      const fileInput = fileRefs.current[entry.id]
      if (fileInput?.files?.[0]) {
        fd.append('photos', fileInput.files[0])
        fd.append('photo_labels', entry.label || '')
      }
    }

    try {
      const res = await fetch('/api/submit', { method: 'POST', body: fd })
      if (res.status === 413) throw new Error('This report is too large. Try fewer photos or a shorter recording.')
      if (!res.ok) throw new Error('The report could not be saved. Try again.')
      const data = await res.json()
      router.push(`/reports/${data.id}`)
    } catch (error) {
      alert(error.message)
      setSubmitting(false)
    }
  }

  return (
    <FormPage maxWidth="760px">
      <FormBackLink href={project_id ? `/projects/${project_id}` : '/'}>
        Back
      </FormBackLink>

      <FormHero
        title="Daily Report"
        subtitle={project_name_param}
        accent="#cc3300"
      />

      <details style={formSectionStyle}>
        <summary>Use previous report or refresh weather</summary>
        <p role="status">{prefillLoading ? 'Loading report details…' : prefillNote || weatherSource}</p>
        <div style={{ display: 'flex', gap: '.75rem', flexWrap: 'wrap' }}>
          <button type="button" onClick={fetchSmartPrefill} disabled={prefillLoading}>Refresh prefill</button>
          <button type="button" onClick={handleCopy} disabled={copyState === 'loading' || copyState === 'copied'}>
            {copyState === 'copied' ? 'Previous report copied' : 'Copy previous report'}
          </button>
        </div>
        {copyState === 'none' && <p role="status">No previous report found.</p>}
      </details>

        <form onSubmit={handleSubmit}>
          <ReportVoiceNote
            key={project_id}
            note={voiceNote}
            setNote={setVoiceNote}
            onBusyChange={setVoiceBusy}
            disabled={submitting}
            onUseText={text => setFields(current => ({
              ...current,
              work_completed: [current.work_completed.trim(), text].filter(Boolean).join('\n\n'),
            }))}
          />

          <details style={formSectionStyle}>
            <summary>Add photos or read a ticket</summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '.75rem' }}>
              {photoEntries.map((entry, idx) => (
                <div key={entry.id} style={{ background: '#f9f9f9', borderRadius: '6px', padding: '.75rem', display: 'flex', flexDirection: 'column', gap: '.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
                    <span style={{ fontSize: '.8rem', color: '#888', minWidth: '55px' }}>Photo {idx + 1}</span>
                    <input
                      type="file"
                      accept="image/*"
                      aria-label={`Choose photo ${idx + 1}`}
                      disabled={readingPhoto !== null || submitting}
                      onChange={event => {
                        const selected = event.target.files.length > 0
                        setPhotoEntries(entries => entries.map(item => item.id === entry.id ? { ...item, selected, extracted: false } : item))
                      }}

                      ref={el => { fileRefs.current[entry.id] = el }}
                      style={{ flex: 1, fontSize: '.85rem' }}
                    />
                    {photoEntries.length > 1 && (
                      <button
                        type="button"
                        disabled={readingPhoto !== null || submitting}
                        aria-label={`Remove photo ${idx + 1}`}
                        onClick={() => removePhoto(entry.id)}
                        style={{ background: 'none', border: 'none', color: '#cc3300', cursor: 'pointer', fontSize: '1.1rem', lineHeight: 1, padding: '0 .25rem' }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  {entry.selected && (
                    <button type="button" disabled={readingPhoto !== null || submitting || entry.extracted} onClick={() => readPhoto(entry)}>
                      {readingPhoto === entry.id ? 'Reading photo…' : entry.extracted ? 'Photo read' : 'Read ticket or form'}
                    </button>
                  )}
                  <input
                    type="text"
                    aria-label={`Label for photo ${idx + 1}`}
                    placeholder="Label (optional) — e.g. South wall framing, Footing pour A3"
                    value={entry.label}
                    onChange={e => setPhotoLabel(entry.id, e.target.value)}
                    style={{ ...inputStyle, fontSize: '.85rem', padding: '.45rem .75rem' }}
                  />
                </div>
              ))}
              <button
                type="button"
                disabled={submitting || readingPhoto !== null}
                onClick={addPhoto}
                style={{ padding: '.55rem', background: 'white', border: '1px dashed #ccc', borderRadius: '6px', fontSize: '.85rem', color: '#666', cursor: 'pointer' }}
              >
                + Add Another Photo
              </button>
            </div>
            {photoMessage && <p role="status">{photoMessage}</p>}
          </details>

          {!project_name_param && (
            <div style={fieldStyle}>
              <label htmlFor="daily-project-name" style={labelStyle}>Project name</label>
              <input id="daily-project-name" name="project_name" required style={inputStyle} value={fields.project_name} onChange={set('project_name')} />
            </div>
          )}
          <div style={fieldStyle}>
            <label style={labelStyle}>Report Date</label>
            <input name="report_date" type="date" required style={inputStyle} value={fields.report_date} onChange={set('report_date')} />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Crew Count on Site</label>
            <input name="crew_count" type="number" required style={inputStyle} value={fields.crew_count} onChange={set('crew_count')} placeholder="e.g. 8" />
          </div>

          {/* Work Completed — with AI Polish */}
          <div style={fieldStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '.4rem' }}>
              <label style={{ ...labelStyle, marginBottom: 0 }}>Work Completed Today</label>
              <button
                type="button"
                onClick={handlePolish}
                disabled={polishState === 'loading' || !fields.work_completed.trim()}
                style={{
                  padding: '.3rem .75rem',
                  background: polishState === 'done' ? '#e6f4ea' : '#f0f0f0',
                  color: polishState === 'done' ? '#2d7a3a' : '#555',
                  border: 'none', borderRadius: '6px', fontSize: '.75rem', fontWeight: '600',
                  cursor: polishState === 'loading' || !fields.work_completed.trim() ? 'default' : 'pointer',
                  opacity: !fields.work_completed.trim() ? 0.5 : 1,
                  whiteSpace: 'nowrap',
                }}
              >
                {polishState === 'loading' ? 'Polishing...' : polishState === 'done' ? 'Polished' : 'AI Polish'}
              </button>
            </div>
            <textarea
              name="work_completed"
              required
              style={{ ...formTextAreaStyle, minHeight: '150px' }}
              value={fields.work_completed}
              onChange={set('work_completed')}
              onInput={e => { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
              placeholder="Describe what got done today."
            />
          </div>

          <details style={formSectionStyle}>
            <summary>Equipment and schedule</summary>
          <div style={fieldStyle}>
            <label style={labelStyle}>Equipment Used</label>

            {equipmentList.length === 0 && (
              <p style={{ fontSize: '.85rem', color: '#888', marginBottom: '.6rem', marginTop: 0 }}>
                No equipment added yet — add items below to build this project's equipment list.
              </p>
            )}

            {equipmentList.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', marginBottom: '.75rem' }}>
                {equipmentList.map(item => {
                  const selected = fields.equipment_used.split(', ').filter(Boolean).includes(item)
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleEquipment(item)}
                      style={{
                        padding: '.35rem .85rem',
                        borderRadius: '20px',
                        border: selected ? 'none' : '1px solid #ddd',
                        background: selected ? '#cc3300' : 'white',
                        color: selected ? 'white' : '#333',
                        fontSize: '.85rem',
                        fontWeight: selected ? '600' : '400',
                        cursor: 'pointer',
                      }}
                    >
                      {item}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Add new equipment to project */}
            <div style={{ display: 'flex', gap: '.5rem', marginBottom: '.5rem' }}>
              <input
                type="text"
                value={newEquipment}
                onChange={e => setNewEquipment(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), handleAddEquipment())}
                placeholder="Add equipment to this project..."
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                type="button"
                onClick={handleAddEquipment}
                disabled={addingEquipment || !newEquipment.trim()}
                style={{ padding: '.75rem 1rem', background: '#1a1a1a', color: 'white', border: 'none', borderRadius: '6px', fontWeight: '600', fontSize: '.85rem', cursor: 'pointer', whiteSpace: 'nowrap', opacity: !newEquipment.trim() ? 0.5 : 1 }}
              >
                {addingEquipment ? '...' : '+ Add'}
              </button>
            </div>

            <input
              name="equipment_used"
              style={{ ...inputStyle, color: '#555', fontSize: '.9rem' }}
              value={fields.equipment_used}
              onChange={set('equipment_used')}
              placeholder="Selected equipment appears here..."
            />
          </div>
          {/* Weather Delay */}
          <div style={fieldStyle}>
            <label style={labelStyle}>Weather Delay</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', cursor: 'pointer', fontWeight: '400', color: '#333' }}>
                <input
                  type="checkbox"
                  checked={fields.weather_delay}
                  onChange={e => setFields(f => ({ ...f, weather_delay: e.target.checked, weather_delay_hours: e.target.checked ? f.weather_delay_hours : '' }))}
                  style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                />
                Work delayed due to weather
              </label>
              {fields.weather_delay && (
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={fields.weather_delay_hours}
                  onChange={e => setFields(f => ({ ...f, weather_delay_hours: e.target.value }))}
                  placeholder="Hours lost"
                  style={{ ...inputStyle, width: '130px' }}
                />
              )}
            </div>
          </div>

          {/* On Schedule */}
          <div style={fieldStyle}>
            <label style={labelStyle}>Project Schedule</label>
            <div style={{ display: 'flex', gap: '.75rem' }}>
              {[{ label: 'On Schedule', value: true }, { label: 'Behind Schedule', value: false }].map(opt => (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setFields(f => ({ ...f, on_schedule: opt.value }))}
                  style={{
                    flex: 1,
                    padding: '.65rem',
                    borderRadius: '8px',
                    border: fields.on_schedule === opt.value ? 'none' : '1px solid #ddd',
                    background: fields.on_schedule === opt.value ? (opt.value ? '#2a7a2a' : '#cc3300') : 'white',
                    color: fields.on_schedule === opt.value ? 'white' : '#555',
                    fontWeight: '600',
                    fontSize: '.9rem',
                    cursor: 'pointer',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          </details>
          <div style={fieldStyle}>
            <label style={labelStyle}>Safety / Issues</label>
            <input name="safety_issues" required style={inputStyle} value={fields.safety_issues} onChange={set('safety_issues')} placeholder="e.g. None, or describe any incidents" />
          </div>
          <div style={fieldStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '.4rem' }}>
              <label style={{ ...labelStyle, marginBottom: 0 }}>Weather Conditions</label>
              {weatherLoading && <span style={{ fontSize: '.75rem', color: '#aaa' }}>Fetching weather...</span>}
            </div>
            <input name="weather" required style={inputStyle} value={fields.weather} onChange={set('weather')} placeholder="e.g. Clear, 58°F" />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Submitted By</label>
            <input name="submitted_by" required style={inputStyle} value={fields.submitted_by} onChange={set('submitted_by')} placeholder="Your name" />
          </div>

          <button
            type="submit"
            disabled={submitting || voiceBusy || readingPhoto !== null}
            style={{
              ...formSubmitButtonStyle,
              opacity: submitting ? 0.7 : 1,
            }}
          >
            {submitting ? 'Saving…' : 'Save and review'}
          </button>
        </form>
    </FormPage>
  )
}
