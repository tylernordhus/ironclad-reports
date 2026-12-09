import { readLabeledConcreteRows } from './concrete-log-rows.js'

const ticketPattern = /\bticket(?:\s+(?:number|no\.?))?\s*[:#]?\s*(\d{6,14})\b/i
const rowPattern = /^([^\r\n]*\btruck\s*#\s*\d+[^\r\n]*)$/gim
const questionKey = value => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function confirmTicketPlacement(previous, note) {
  const match = note.match(/^(?:confirm(?:ed)?\s*[: ]\s*)?(?:truck\s+\d{2,8}\s*,?\s+)?ticket\s*#?\s*(\d{6,14})\s*,?\s+(?:(?:was\s+)?placed(?:\s+concrete)?\s+(?:in|at)|went\s+to|served)\s+(?:both\s+)?(?:foundations?\s+)?([a-z]+\d+[a-z]?(?:\s*(?:,\s*(?:and\s+)?|and\s+)[a-z]+\d+[a-z]?)*)(?:\s*[.!])?\s*$/i)
  if (!match || !readLabeledConcreteRows(previous)) return null
  const [, ticket, placement] = match
  const foundations = placement.toUpperCase().split(/\s*,\s*(?:AND\s+)?|\s+AND\s+/).join(', ')
  let changed = false
  const log = previous.replace(rowPattern, row => {
    if (row.match(ticketPattern)?.[1] !== ticket) return row
    changed = true
    return /\s+[—–]\s+foundations?\s*:/i.test(row)
      ? row.replace(/(\s+[—–]\s+foundations?\s*:\s*)(.*?)(?=\s+[—–]\s+|$)/i, '$1' + foundations)
      : row + ' — foundations: ' + foundations
  })
  if (!changed) return null
  const recap = `Ticket ${ticket} is confirmed for ${foundations}.`
  return { log, recap, question: '', reply: recap }
}

export function concreteQuestion(question, log, previousQuestion, note) {
  if (!question.trim()) return ''
  const normalized = questionKey(question)
  const previous = questionKey(previousQuestion)
  const answered = /^(?:yes|no|confirmed|correct|leave (?:it|that) blank|unknown|i (?:do not|don't) know)\b/i.test(note.trim())
  if (answered && normalized === previous) return ''
  const locationQuestion = /\bwhich\b.*\b(?:foundation|area|location)\b|\bwhere\b.*\b(?:placed|went|pour)/i.test(question)
  const ticket = question.match(ticketPattern)?.[1]
  if (locationQuestion && ticket &&
      readLabeledConcreteRows(log)?.placement.some(row => row.ticket === ticket && row.foundations && !/unknown|unconfirmed|pending/i.test(row.foundations))) return ''
  return question
}

export function retainRecordedLoads(previous, updated) {
  const before = readLabeledConcreteRows(previous)
  if (!before) return updated
  const after = readLabeledConcreteRows(updated)
  const represented = new Set(after?.placement.map(row => row.ticket || 'load:' + row.load))
  const originals = [...previous.matchAll(rowPattern)].map(match => match[0])
  const missing = before.placement
    .filter(row => !represented.has(row.ticket || 'load:' + row.load))
    .map(row => originals.find(line => row.ticket
      ? line.match(ticketPattern)?.[1] === row.ticket
      : line.match(/\btruck\s*#\s*(\d+)\b/i)?.[1] === row.load))
    .filter(Boolean)
  if (!missing.length) return updated
  if (!after) throw new Error('Could not retain previously recorded loads')
  const finalSection = /^\s*(?:Foundation completion|Observations)\s*:?\s*$/im.exec(updated)
  const insert = finalSection?.index ?? updated.length
  const retained = updated.slice(0, insert).trimEnd() + '\n' + missing.join('\n') + '\n\n' + updated.slice(insert).trimStart()
  if (retained.length > 16000 || !readLabeledConcreteRows(retained)) throw new Error('Could not reconcile existing loads')
  return retained
}
