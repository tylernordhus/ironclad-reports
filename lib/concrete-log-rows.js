const blank = value => /^(?:[-–—]+|unknown|unavailable|n\/a)?$/i.test(value.trim())
const valueOf = value => blank(value || '') ? '' : value.trim()

function entries(content, section) {
  const start = content.search(new RegExp('^' + section + '\\s*:?$', 'im'))
  if (start < 0) return []
  return content.slice(start).split(/\r?\n/).slice(1)
    .reduce((out, line) => {
      if (!out.ended) {
        if (/^\s*(?:Foundation completion|Observations|Placement summary|Concrete quantities)\s*:?\s*$/i.test(line)) out.ended = true
        else if (line.trim()) out.lines.push(line.trim())
      }
      return out
    }, { lines: [], ended: false }).lines
}

function segment(parts, label) {
  const pattern = new RegExp('^(?:' + label + ')(?:\\s*:\\s*|\\s+|$)', 'i')
  const match = parts.find(part => pattern.test(part))
  return valueOf(match?.replace(pattern, '') || '')
}

export function readLabeledConcreteRows(content) {
  const source = entries(content, 'Truckloads and field tests')
  if (!source.length) return null
  const placement = []
  const tests = []
  const loads = new Set()
  const tickets = new Set()
  for (const row of source) {
    const parts = row.split(/\s+[—–]\s+/).map(part => part.trim())
    const load = row.match(/\b(?:truck|load)\s*#\s*(\d{1,4})\b/i)?.[1]
    if (!load || parts.length < 4 || loads.has(load)) return null
    const ticket = segment(parts, 'ticket(?: number| no\\.?)?')
    const ticketKey = ticket.replace(/[^a-z0-9]/gi, '').toUpperCase()
    if (ticket && (!/\d/.test(ticket) || tickets.has(ticketKey))) return null
    loads.add(load)
    if (ticketKey) tickets.add(ticketKey)
    const loading = segment(parts, '(?:printed )?loading time|load time')
    const batch = segment(parts, 'batch time|batch/loading time') || (loading ? loading + ' (load)' : '')
    const arrival = segment(parts, 'arrival(?: time)?|arrived') || parts[0].match(/\b(\d{1,2}:\d{2}(?:\s*[AP]M)?)$/i)?.[1] || ''
    placement.push({
      load,
      ticket,
      truck: segment(parts, 'truck id|truck number') || row.match(/\btruck\s+(\d{3,})\b/i)?.[1] || '',
      quantity: segment(parts, 'yards|quantity|delivered yards'),
      batch,
      arrival,
      start: segment(parts, 'placement start|pour start|start'),
      finish: segment(parts, 'placement finish|pour finish|finish'),
      foundations: segment(parts, 'foundations?').replace(/\s*\(placement confirmed[^)]*\)$/i, ''),
    })
    const added = segment(parts, '(?:onsite )?water added')
    const ticketWater = segment(parts, 'actual water|ticket water')
    const test = {
      load, ticket,
      slump: segment(parts, 'slump'),
      air: segment(parts, 'air(?: content)?'),
      temperature: segment(parts, 'temp(?:erature)?|concrete temp(?:erature)?'),
      cylinders: segment(parts, 'cylinders(?: cast)?'),
      water: added || (ticketWater ? 'Ticket ' + ticketWater : ''),
    }
    if ([test.slump, test.air, test.temperature, test.cylinders, test.water].some(Boolean)) tests.push(test)
  }
  return { placement, tests }
}

export function documentedPourDate(content) {
  const match = content.match(/\b(?:placed|placement date|pour date)\s*:?\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/i)
  if (!match) return ''
  const [, month, day, year] = match
  const date = `${year.length === 2 ? '20' + year : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  const parsed = new Date(date)
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date ? date : ''
}

export function readLabeledFoundations(content) {
  return entries(content, 'Foundation completion').flatMap(line => {
    const foundation = line.match(/^([a-z]+[- ]?\d+[a-z]?)\b/i)?.[1]
    if (!foundation) return []
    const parts = line.split(/\s+[—–]\s+/).map(part => part.trim())
    const neat = segment(parts, '(?:theoretical )?neat(?: volume)?')
    const completed = line.match(/\b(?:completed|complete)\s*(?:at|:)?\s*(\d{1,2}:\d{2}(?:\s*[AP]M)?)/i)?.[1] || ''
    return [{ foundation, neat, completed }]
  })
}
