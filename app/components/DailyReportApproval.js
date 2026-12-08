'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function DailyReportApproval({ id, revision, approved, canApprove, reportText }) {
  const router = useRouter()
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [selectCopy, setSelectCopy] = useState(false)

  async function approve() {
    setSaving(true)
    setMessage('')
    try {
      const response = await fetch(`/api/reports/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Approval failed.')
      router.refresh()
    } catch (error) {
      setMessage(error.message)
    } finally {
      setSaving(false)
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(reportText)
      setSelectCopy(false)
      setMessage('Copied for Procore.')
    } catch {
      setSelectCopy(true)
      setMessage('Select and copy the report text below.')
    }
  }

  return (
    <section aria-label="Inspector approval" style={{ marginTop: '1.2rem' }}>
      <p>{approved ? 'Inspector approved' : 'Awaiting inspector approval'}</p>
      {!approved && canApprove && (
        <button type="button" onClick={approve} disabled={saving}>{saving ? 'Approving…' : 'Approve daily report'}</button>
      )}
      {approved && <button type="button" onClick={copy}>Copy for Procore</button>}
      {message && <p role="status">{message}</p>}
      {approved && selectCopy && <textarea aria-label="Procore report text" readOnly value={reportText} rows={10} style={{ width: '100%' }} />}
    </section>
  )
}
