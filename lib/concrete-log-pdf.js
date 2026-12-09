import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

const brand = "BROWN'S INSPECTION"
const color = {
  navy: rgb(.08, .17, .22), ink: rgb(.10, .17, .20), muted: rgb(.27, .35, .37),
  teal: rgb(.06, .37, .34), line: rgb(.8, .86, .85), wash: rgb(.93, .96, .95),
  stripe: rgb(.98, .985, .98), white: rgb(1, 1, 1),
}
const left = 42
const width = 528
const bottom = 61

function quantity(value) {
  const cleaned = value.replaceAll(',', '').trim().replace(/\s*(?:CY|cubic yards?)$/i, '').trim()
  return /^\d+(?:\.\d+)?$/.test(cleaned) && Number.isFinite(Number(cleaned)) ? Number(cleaned) : null
}

export async function createConcreteLogPdf(approved, data) {
  const pdf = await PDFDocument.create()
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const supported = new Set(regular.getCharacterSet())
  const clean = value => [...String(value ?? '').normalize('NFC')].map(char =>
    char === '\n' || supported.has(char.codePointAt(0)) ? char : '?').join('')
  const day = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })
    .format(new Date(approved.work_date + 'T00:00:00Z'))
  const datedPour = data.pourDate && data.pourDate !== approved.work_date
    ? '  /  Pour ' + new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
      .format(new Date(data.pourDate + 'T00:00:00Z'))
    : ''
  const pageTitle = 'Concrete Placement Report'
  let page
  let y

  function wrap(value, available, size, font = regular) {
    const result = []
    for (const paragraph of clean(value).split('\n')) {
      let line = ''
      for (const char of paragraph) {
        if (font.widthOfTextAtSize(line + char, size) > available) {
          const space = line.lastIndexOf(' ')
          const split = space > 0 ? space : line.length
          result.push(line.slice(0, split))
          line = line.slice(split).trimStart()
        }
        line += char
      }
      result.push(line)
    }
    return result
  }

  function text(value, x, at, size = 10, font = regular, ink = color.ink) {
    page.drawText(clean(value), { x, y: at, size, font, color: ink })
  }

  function bar(x, at, w, h, fill) {
    page.drawRectangle({ x, y: at, width: w, height: h, color: fill })
  }

  function line(at) {
    page.drawLine({ start: { x: left, y: at }, end: { x: left + width, y: at }, thickness: .6, color: color.line })
  }

  function newPage(title) {
    page = pdf.addPage([612, 792])
    const projectLines = wrap(approved.project_name + '  /  Log ' + day + datedPour, width, 11).slice(0, 3)
    const bandBottom = 668 - (projectLines.length - 1) * 14
    bar(0, bandBottom, 612, 792 - bandBottom, color.navy)
    bar(left, 762, 18, 3, rgb(.32, .72, .64))
    text(brand, left + 25, 754, 13, bold, color.white)
    if (approved.preview) text('DRAFT FOR REVIEW', 477, 754, 9, bold, color.white)
    text(title, left, 710, 28, bold, color.white)
    projectLines.forEach((value, index) => text(value, left, 686 - index * 14, 11, regular, color.white))
    y = bandBottom - 30
  }

  function section(title) {
    text(title, left, y, 15, bold, color.navy)
    y -= 17
  }

  function paragraph(value, size = 9, ink = color.muted) {
    for (const row of wrap(value, width, size)) {
      if (y < bottom) newPage('Field Tests & Completion')
      text(row, left, y, size, regular, ink)
      y -= size + 5
    }
  }

  function table(title, columns, entries, sectionPage) {
    function header(continued = false) {
      section(title + (continued ? ' (continued)' : ''))
      bar(left, y - 18, width, 23, color.teal)
      let x = left
      for (const [, label, w] of columns) {
        text(label, x + 7, y - 10, 8, bold, color.white)
        x += w
      }
      y -= 18
    }
    if (y < bottom + 68) newPage(sectionPage)
    header()
    entries.forEach((entry, i) => {
      const cells = columns.map(([key, , w]) => {
        const raw = String(entry[key] ?? '').slice(0, 160)
        const units = { quantity: /\s*(?:CY|yd(?:³|3)?|cubic yards?)$/i, neat: /\s*CY$/i, slump: /(?:\s*in(?:ches)?\.?|")$/i,
          air: /\s*%$/, temperature: /\s*°?F$/i, water: /\s*(?:gal(?:lons?)?|gl)\.?$/i }
        return wrap(units[key] ? raw.replace(units[key], '') : raw, w - 14, 8.5)
      })
      const rowHeight = 10 + Math.max(...cells.map(cell => cell.length)) * 10
      if (y - rowHeight < bottom) {
        newPage(sectionPage)
        header(true)
      }
      if (i % 2 === 0) bar(left, y - rowHeight, width, rowHeight, color.stripe)
      let x = left
      cells.forEach((cell, j) => {
        cell.forEach((value, k) => text(value, x + 7, y - 13 - k * 10, 8.5, j === 0 ? bold : regular))
        x += columns[j][2]
      })
      y -= rowHeight
      line(y)
    })
    y -= 22
  }

  newPage(pageTitle)
  const metadata = [['INSPECTOR', data.inspector], ['CONTRACTOR', data.contractor], ['SUPPLIER', data.supplier]]
  let metadataHeight = 0
  metadata.forEach(([label, value], index) => {
    const x = left + index * 179
    const values = wrap(String(value ?? '').slice(0, 180), 167, 10, bold)
    text(label, x, y, 8, bold, color.teal)
    values.forEach((row, index) => text(row, x, y - 16 - index * 12, 10, bold))
    metadataHeight = Math.max(metadataHeight, values.length * 12)
  })
  y -= metadataHeight + 23
  line(y)
  y -= 19
  text('PLACEMENT', left, y, 8, bold, color.teal)
  y -= 16
  const mix = [data.mix && 'Mix ' + data.mix, data.strength, data.started && 'Start ' + data.started,
    data.finished && 'Finish ' + data.finished].filter(Boolean).join('  /  ')
  if (mix) paragraph(mix, 10, color.ink)
  y -= 4

  const delivered = quantity(data.delivered)
  const neat = quantity(data.neat)
  const difference = delivered !== null && neat !== null ? delivered - neat : null
  const variance = difference === null ? '' : (Math.abs(difference) < 0.05 ? 0 : difference).toFixed(1) + ' CY' +
    (neat > 0 ? '  /  ' + (difference / neat * 100).toFixed(1) + '%' : '')
  const metrics = [['DELIVERED', delivered === null ? '' : delivered.toFixed(1) + ' CY'],
    ['THEORETICAL NEAT', neat === null ? '' : neat.toFixed(1) + ' CY'],
    [difference !== null && difference < 0 ? 'EST. VARIANCE' : 'EST. OVERAGE', variance]]
  metrics.forEach(([label, value], i) => {
    const x = left + i * 179
    bar(x, y - 53, 170, 53, color.wash)
    text(label, x + 12, y - 17, 8, bold, color.teal)
    text(value, x + 12, y - 38, 16, bold, color.navy)
  })
  y -= 68
  if (difference !== null) paragraph('Estimated variance is delivered minus theoretical neat volume. Actual waste was not measured.', 8.5)
  y -= 14
  table('Truck tickets and placement', [
    ['load', 'Load', 35], ['truck', 'Truck', 44], ['ticket', 'Ticket number', 81], ['quantity', 'CY', 39],
    ['batch', 'Batch / load', 76], ['arrival', 'Arrived', 47], ['start', 'Start', 45],
    ['finish', 'Finish', 45], ['foundations', 'Foundations', 116],
  ], data.placement, pageTitle)
  paragraph('Times are local. Blank cells indicate unavailable data.', 8.5)

  newPage('Field Tests & Completion')
  const limits = [data.slumpSpec && 'Specified slump ' + data.slumpSpec, data.airSpec && 'Specified air ' + data.airSpec]
    .filter(Boolean).join('  /  ')
  if (limits) { paragraph(limits, 9); y -= 6 }
  table('Fresh concrete tests by load', [
    ['load', 'Load', 43], ['ticket', 'Ticket number', 100], ['slump', 'Slump (in.)', 75], ['air', 'Air (%)', 61],
    ['temperature', 'Temp. (°F)', 77], ['cylinders', 'Cylinders', 83], ['water', 'Water (gal.)', 89],
  ], data.tests, 'Field Tests & Completion')
  table('Foundation completion', [
    ['foundation', 'Foundation', 176], ['neat', 'Theoretical neat (CY)', 176], ['completed', 'Completed (local)', 176],
  ], data.foundations, 'Field Tests & Completion')

  const pages = pdf.getPages()
  pages.forEach((item, index) => {
    page = item
    line(45)
    const footer = brand + '  /  ' + approved.work_date + (approved.revision ? '  /  REVISION ' + approved.revision : '')
    text(footer, left, 29, 8, bold, color.muted)
    const counter = (index + 1) + ' / ' + pages.length
    text(counter, left + width - regular.widthOfTextAtSize(counter, 8), 29, 8, regular, color.muted)
  })
  pdf.setTitle(pageTitle + ' | ' + brand)
  return pdf.save()
}
