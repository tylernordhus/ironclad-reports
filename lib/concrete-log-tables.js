const clean = (value) => (value || '').replace(/\*\*|\\(?=[*|])/g, '').trim()
const blank = (value) => /^[-–—]*$/.test(clean(value)) ? '' : clean(value)
const columnNames = {
  load: /^(?:load|truckload)(?: (?:no|number))?$/,
  truck: /^truck(?: (?:id|no|number))?$/,
  ticket: /^(?:ticket|batch ticket)(?: (?:id|no|number))?$/,
  quantity: /^(?:cy|yards|yardage|quantity(?: cy)?)$/,
  batch: /^(?:batch(?: time| load)?|load time|loading time)$/,
  arrival: /^(?:arrival(?: time)?|arrived)$/,
  start: /^(?:start(?: time)?|placement start)$/,
  finish: /^(?:finish(?: time)?|placement finish)$/,
  foundations: /^(?:foundation(?:s| served)?|placement location)$/,
  foundation: /^(?:foundation|foundation id)$/,
  neat: /^(?:theoretical )?neat(?: volume)?(?: cy)?$/,
  completed: /^(?:placement completed|completed(?: local)?|completion(?: time)?)$/,
  slump: /^slump(?: in)?$/,
  air: /^air(?: content)?$/,
  temperature: /^(?:temp|temperature|concrete temp|concrete temperature)(?: f)?$/,
  cylinders: /^cylinders(?: cast)?$/,
  water: /^water(?: added)?(?: gal)?$/,
}

function header(value) {
  return clean(value).toLowerCase().replace(/[¹²³]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

export function readConcreteTables(content) {
  const candidates = []
  let running = []
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim().replace(/&#124;|&vert;/g, '|')
    if (line.includes('|')) running.push(line.replace(/^\||\|$/g, '').split('|').map(blank))
    else if (running.length) { candidates.push(running); running = [] }
  }
  if (running.length) candidates.push(running)

  const result = { placement: [], tests: [], foundations: [], delivered: '', neat: '', metadata: {} }
  for (const [labels, ...rest] of candidates) {
    const names = labels.map(header)
    const body = rest.filter(row => !row.every(cell => /^:?-+:?$/.test(cell)))
    const index = (key) => names.findIndex(value => columnNames[key].test(value))
    const has = (...keys) => keys.every(key => index(key) >= 0)
    const value = (row, key) => row[index(key)] || ''
    if (names[0] === 'item' && names[1] === 'description') {
      for (const [label, data] of body) result.metadata[header(label)] = data
      continue
    }

    if (has('truck', 'ticket') && (has('load') || has('foundations'))) {
      for (const raw of body) {
        if (/^total(?: delivered)?$/i.test(raw[0])) {
          result.delivered = value(raw, 'quantity')
          continue
        }
        const row = [...raw]
        const yards = index('quantity')
        if (yards >= 0 && row.length === labels.length - 1 && index('batch') === yards + 1 && (!row[yards] || /^\d{1,2}:\d{2}/.test(row[yards]))) {
          // Some exported tables omitted the empty CY cell before batch time.
          row.splice(yards, 0, '')
        }
        if (row.length !== labels.length) return null
        const item = Object.fromEntries(
          ['load','truck','ticket','quantity','batch','arrival','start','finish','foundations'].map(key => [key,value(row,key)]),
        )
        if (!item.load && !item.ticket) continue
        result.placement.push(item)
      }
    } else if ((has('load') || has('ticket')) && (has('slump') || has('air') || has('temperature'))) {
      for (const row of body) {
        if (/^total$/i.test(row[0])) continue
        if (row.length !== labels.length) return null
        const item = Object.fromEntries(
          ['load','ticket','slump','air','temperature','cylinders','water'].map(key => [key,value(row,key)]),
        )
        if (item.load || item.ticket) result.tests.push(item)
      }
    } else if (has('foundation') && (has('neat') || has('completed'))) {
      for (const row of body) {
        const foundation = value(row, 'foundation')
        if (/^total$/i.test(foundation)) { result.neat = value(row, 'neat'); continue }
        if (foundation) result.foundations.push({ foundation, neat: value(row, 'neat'), completed: value(row, 'completed') })
      }
    }
  }
  if (!result.placement.length) return null
  const loadTickets = new Map()
  const tickets = new Set()
  for (const row of result.placement) {
    if ((row.load && loadTickets.has(row.load)) || (row.ticket && tickets.has(row.ticket))) return null
    if (row.load) loadTickets.set(row.load, row.ticket)
    if (row.ticket) tickets.add(row.ticket)
  }
  for (const row of result.tests) {
    const ticket = loadTickets.get(row.load)
    if (ticket && row.ticket && row.ticket !== ticket) return null
    if (!row.ticket) row.ticket = ticket || ''
  }
  return result
}
