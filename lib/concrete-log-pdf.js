import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

export async function createConcreteLogPdf(approved) {
  const pdf = await PDFDocument.create()
  const normal = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const supported = new Set(normal.getCharacterSet())
  const safe = value => [...value.normalize('NFC')].map(char => supported.has(char.codePointAt(0)) ? char : '?').join('')
  const headings = /^(Placement summary|Concrete quantities|Truckloads and field tests|Foundation completion|Observations)\s*:?$/i
  let page
  let y

  function nextPage() {
    page = pdf.addPage([612, 792])
    page.drawText('CONCRETE PLACEMENT LOG', { x: 42, y: 738, size: 19, font: bold, color: rgb(0.1, 0.2, 0.36) })
    const heading = safe(`${approved.project_name}  |  ${approved.work_date}`)
    page.drawText(heading.slice(0, 84), { x: 42, y: 715, size: 11, font: normal, maxWidth: 528 })
    page.drawText(`Page ${pdf.getPageCount()}`, { x: 42, y: 27, size: 9, font: normal })
    y = 682
  }

  nextPage()
  for (const row of approved.content.split(/\r?\n/)) {
    if (!row.trim()) {
      y -= 8
      continue
    }
    const font = headings.test(row.trim()) ? bold : normal
    const size = font === bold ? 12 : 10
    const width = 528
    let line = ''
    const lines = []
    for (const character of safe(row)) {
      if (font.widthOfTextAtSize(line + character, size) > width) {
        const space = line.lastIndexOf(' ')
        const split = space > 0 ? space : line.length
        lines.push(line.slice(0, split))
        line = line.slice(split).trimStart()
      }
      line += character
    }
    lines.push(line)
    if (font === bold && y < 75) nextPage()
    for (const value of lines) {
      if (y < 51) nextPage()
      page.drawText(value, { x: 42, y, size, font })
      y -= 15
    }
  }
  const project = approved.project_name.replace(/[^a-z0-9 -]/gi, '').slice(0, 60).trim() || 'Project'
  return new File([await pdf.save()], `${approved.work_date} - ${project} - Concrete Placement Log.pdf`, { type: 'application/pdf' })
}
