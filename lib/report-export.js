export function approvedReportExportError(report, revision) {
  if (!report.inspector_approved_at) return 'Approve this report before exporting it.'
  if (revision !== String(report.report_revision)) return 'The report changed. Reload it before exporting.'
  return null
}

export function reportExportFilename({ projectName, reportDate, revision }, kind) {
  const project = String(projectName || 'Project').replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 90) || 'Project'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(reportDate || '') ? reportDate : 'Undated'
  const label = kind === 'audio' ? 'Private Voice Archive' : 'Daily Report'
  const extension = kind === 'audio' ? 'zip' : 'pdf'
  return `${date} - ${project} - ${label} - r${revision}.${extension}`
}

export function attachmentDisposition(filename) {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\%]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}
