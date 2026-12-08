import { createClient } from '@supabase/supabase-js'
import Link from 'next/link'
import DailyReportApproval from '@/app/components/DailyReportApproval'
import DailyReportExports from '@/app/components/DailyReportExports'
import { notFound } from 'next/navigation'
import { voiceBucket } from '@/lib/report-voice'
import { getUserId } from '@/lib/get-user-id'
import { getAccessibleReportById } from '@/lib/report-access'
import { fieldVoiceNoteFields } from '@/lib/field-voice-notes'

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY
)

export const revalidate = 0

function formatDate(dateStr) {
  if (!dateStr) return '-'
  const [year, month, day] = dateStr.split('-')
  return month + '-' + day + '-' + year
}

export default async function ReportDetail({ params }) {
  const userId = await getUserId()
  const { report } = await getAccessibleReportById(supabase, { reportId: params.id, userId })
  if (!report) notFound()

  const archive = report.user_id === userId && report.project_id
    ? await supabase.from('field_voice_notes').select(fieldVoiceNoteFields)
      .eq('report_id', report.id).eq('inspector_user_id', userId).not('stored_at', 'is', null)
      .order('created_at')
    : { data: [] }

  const voiceUrl = report.voice_audio_path
    ? (await supabase.storage.from(voiceBucket).createSignedUrl(report.voice_audio_path, 900)).data?.signedUrl
    : null

  const reportText = [
    ['Project', report.project_name],
    ['Report date', report.report_date],
    ['Inspector', report.submitted_by],
    ['Crew count', report.crew_count],
    ['Weather', report.weather],
    ['Weather delay', report.weather_delay ? (report.weather_delay_hours ? `${report.weather_delay_hours} hours` : 'Yes') : 'No'],
    ['Schedule', report.on_schedule === false ? 'Behind Schedule' : 'On Schedule'],
    ['Work completed', report.work_completed],
    ['Equipment used', report.equipment_used],
    ['Safety / issues', report.safety_issues],
  ].filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n\n')

  return (
    <main style={{ maxWidth: '700px', margin: '0 auto', padding: '2rem' }}>
      <div style={{ marginBottom: '1.5rem' }}>
        <Link href="/reports" style={{ color: '#cc3300', textDecoration: 'none', fontSize: '.9rem' }}>
          Back to Reports
        </Link>
      </div>

      <div style={{ background: 'white', borderRadius: '8px', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
        <div style={{ background: '#cc3300', padding: '1.5rem 2rem' }}>
          <h1 style={{ color: 'white', fontSize: '1.5rem', margin: 0 }}>{report.project_name}</h1>
          <p style={{ color: 'rgba(255,255,255,0.8)', margin: '.4rem 0 0', fontSize: '.9rem' }}>
            {formatDate(report.report_date)} · Submitted by {report.submitted_by}
          </p>
        </div>

        <div style={{ padding: '2rem' }}>
          <Field label="Crew Count on Site" value={report.crew_count} />
          <Field label="Weather Conditions" value={report.weather} />
          {report.weather_delay && (
            <Field
              label="Weather Delay"
              value={report.weather_delay_hours ? `${report.weather_delay_hours} hrs lost` : 'Yes'}
              highlight="red"
            />
          )}
          <Field
            label="Schedule Status"
            value={report.on_schedule == null ? null : report.on_schedule ? 'On Schedule' : 'Behind Schedule'}
            highlight={report.on_schedule === false ? 'red' : 'green'}
          />
          <Field label="Work Completed Today" value={report.work_completed} multiline />
          {report.voice_audio_path && (
            <details style={{ marginBottom: '1.2rem' }}>
              <summary>Original voice note and AI drafts</summary>
              {voiceUrl ? <audio controls preload="none" src={voiceUrl} style={{ width: '100%' }} /> : <p>Recording unavailable.</p>}
              {report.voice_transcript && <Field label="Original transcript" value={report.voice_transcript} />}
              {report.voice_ai_rewrite && <Field label="AI rewrite" value={report.voice_ai_rewrite} />}
            </details>
          )}
          {archive.data?.length > 0 && (
            <section aria-label="Private voice notes" style={{ marginBottom: '1.2rem' }}>
              <h2 style={{ fontSize: '1rem' }}>Private voice notes</h2>
              {archive.data.map(note => (
                <details key={note.id}>
                  <summary><time dateTime={note.created_at}>{formatDate(note.work_date)} · {note.created_at.slice(11, 16)} UTC</time></summary>
                  <audio controls preload="none" src={`/api/projects/${note.project_id}/voice-notes/${note.id}/audio`} style={{ width: '100%' }} />
                  <p style={{ whiteSpace: 'pre-wrap' }}>{note.transcript || 'Transcription pending.'}</p>
                </details>
              ))}
            </section>
          )}
          <Field label="Equipment Used" value={report.equipment_used} />
          <Field label="Safety / Issues" value={report.safety_issues} />

          {report.photo_urls && report.photo_urls.length > 0 && (
            <div style={{ marginBottom: '1.2rem', paddingBottom: '1.2rem', borderBottom: '1px solid #f0f0f0' }}>
              <div style={{ fontSize: '.75rem', fontWeight: '700', color: '#999', textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: '.75rem' }}>
                Photos
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '.75rem' }}>
                {report.photo_urls.map((url, i) => {
                  const label = report.photo_labels?.[i]
                  return (
                    <div key={i}>
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        <img
                          src={url}
                          alt={label || `Photo ${i + 1}`}
                          style={{ width: '100%', height: '140px', objectFit: 'cover', borderRadius: '6px', display: 'block' }}
                        />
                      </a>
                      {label && (
                        <div style={{ fontSize: '.78rem', color: '#555', marginTop: '.3rem', lineHeight: '1.4' }}>{label}</div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {report.report_revision != null && (
            <DailyReportApproval
              key={`${report.report_revision}-${Boolean(report.inspector_approved_at)}`}
              id={report.id}
              revision={report.report_revision}
              approved={Boolean(report.inspector_approved_at)}
              canApprove={report.user_id === userId}
              reportText={reportText}
            />
          )}

          {report.inspector_approved_at && (
            <DailyReportExports
              key={report.report_revision}
              id={report.id}
              revision={report.report_revision}
              projectName={report.project_name}
              reportDate={report.report_date}
              canArchiveVoice={Boolean(archive.data?.length)}
            />
          )}

          <div style={{ display: 'flex', gap: '1rem', marginTop: '2rem', flexWrap: 'wrap' }}>
            <a href={'/api/pdf/' + report.id} target="_blank" rel="noopener noreferrer" style={{
              flex: 1,
              minWidth: '140px',
              padding: '.8rem 1rem',
              background: '#cc3300',
              color: 'white',
              borderRadius: '6px',
              textDecoration: 'none',
              fontWeight: '600',
              fontSize: '.9rem',
              textAlign: 'center'
            }}>
              View PDF
            </a>
            <Link href={'/reports/' + report.id + '/edit'} style={{
              flex: 1,
              minWidth: '140px',
              padding: '.8rem 1rem',
              background: '#1a1a1a',
              color: 'white',
              borderRadius: '6px',
              textDecoration: 'none',
              fontWeight: '600',
              fontSize: '.9rem',
              textAlign: 'center'
            }}>
              Edit Report
            </Link>
          </div>
        </div>
      </div>
    </main>
  )
}

function Field({ label, value, highlight, multiline }) {
  const color = highlight === 'red' ? '#cc3300' : highlight === 'green' ? '#2a7a2a' : '#1a1a1a'
  return (
    <div style={{ marginBottom: '1.2rem', paddingBottom: '1.2rem', borderBottom: '1px solid #f0f0f0' }}>
      <div style={{ fontSize: '.75rem', fontWeight: '700', color: '#999', textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: '.3rem' }}>
        {label}
      </div>
      <div style={{ fontSize: '1rem', color, fontWeight: highlight ? '600' : '400', lineHeight: '1.6' }}>
        {value || '-'}
      </div>
    </div>
  )
}
