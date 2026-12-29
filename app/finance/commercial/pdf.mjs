import { formatCents as money } from '../../../lib/finance/money.mjs'
import { businessZone } from '../../../lib/finance/expenses.mjs'

const shortDate = new Intl.DateTimeFormat('en-US', { timeZone: businessZone, dateStyle: 'medium' })
export const day = iso => shortDate.format(new Date(iso))
const paymentNames = { purchase: 'Hour Bank', session: 'Checkout', payment: 'Balance', tip: 'Tip', deposit: 'Deposit',
  correction: 'Correction', refund: 'Refund' }

export function studioReceipt(row, version) {
  const credit = row.amountCents < 0
  return {
    kind: 'receipt', number: `ST-${row.id.slice(0, 8).toUpperCase()}`, created: row.created,
    issuer: credit ? row.artistName : row.studioName, customer: credit ? row.studioName : row.artistName,
    title: `${credit ? 'Studio credit' : 'Studio settlement'} · Agreement v${version}`,
    memo: 'Recorded by the artist. This document does not initiate a transfer.',
    settlement: row,
  }
}

export function sections(d) {
  if (d.settlement) {
    const { openingCents, method, amountCents } = d.settlement
    return [['Settlement', [
      ['Opening balance', Math.abs(openingCents)],
      [`Payment recorded · ${method}`, Math.abs(amountCents), true],
      ['Balance after payment', Math.abs(openingCents - amountCents)],
    ]]]
  }
  const rows = [
    ['Services', d.items.map(i => [i.label, i.amountCents])],
    ['Summary', [
      ['Subtotal', d.subtotalCents], ['Discount', -d.discountCents || 0], ['Tax', d.taxCents],
      ['Tips', d.tipCents], ['Total', d.totalCents, true],
    ]],
  ]
  if (d.sessions.length) rows.push(['Work delivered', d.sessions.map(s => [
    `${day(s.created)} · ${s.kind === 'completion' ? 'Completion' : `${s.billableMinutes} min`}`, s.earnedCents,
  ])])
  rows.push(['Applied from prior payments', [
    ['Deposit applied', d.depositAppliedCents], [`Hour Bank · ${d.usedMinutes} min`, d.bankAppliedCents],
  ]])
  rows.push(['Payment history', [
    ...d.payments.map(p => [`${day(p.created)} · ${paymentNames[p.kind] || p.kind} · ${p.method}`, p.cashCents]),
    ['Net paid', d.paidCents, true],
    ['Delivered work outstanding', d.outstandingCents],
    [d.creditCents ? 'Project credit' : 'Project balance', d.creditCents || d.dueCents, true],
  ]])
  return rows
}

async function wordmark(doc) {
  if (typeof Image === 'undefined') return
  const image = new Image()
  image.src = '/brand/wordmark.svg'
  try {
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 522
    canvas.height = 120
    canvas.getContext('2d').drawImage(image, 0, 0, 522, 120)
    return await doc.embedPng(canvas.toDataURL())
  } catch {
    return null // Offline or blocked image: use a text masthead.
  }
}

export async function documentPDF(d) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const [regular, bold, logo] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold), wordmark(doc),
  ])
  const number = d.number || 'DRAFT'
  const title = `${d.kind === 'receipt' ? 'Receipt' : 'Invoice'}   /   ${number}`
  doc.setTitle(title)
  doc.setAuthor(d.issuer)
  const ink = rgb(.08, .08, .08), grey = rgb(.33, .33, .32), paper = rgb(.98, .975, .96)
  const accent = rgb(1, .38, .28)
  let page, y
  function type(value, x, top, size, font = regular, color = ink, right = false) {
    page.drawText(value, { x: right ? x - font.widthOfTextAtSize(value, size) : x, y: top, size, font, color })
  }
  function next() {
    page = doc.addPage([612, 792])
    page.drawRectangle({ x: 0, y: 710, width: 612, height: 82, color: ink })
    page.drawRectangle({ x: 0, y: 707, width: 612, height: 3, color: accent })
    if (logo) page.drawImage(logo, { x: 40, y: 736, width: 135, height: 31 })
    else type('Backpiece', 40, 742, 21, bold, paper)
    type(title.toUpperCase(), 572, 754, 13, bold, paper, true)
    type(d.created ? day(d.created) : 'Preview only', 572, 734, 10, regular, paper, true)
    type(`BACKPIECE    /    USD${d.settlement ? '' : '    /    Applied amounts are included in payment history.'}`, 40, 30, 8, regular, grey)
    type(`${doc.getPageCount()}`, 572, 30, 9, bold, grey, true)
    y = 676
  }
  function space(height) {
    if (y - height < 42) next()
  }
  // Standard PDF fonts are WinAnsi. Render unsupported names in the local
  // browser font, never send a customer's name to a font or PDF service.
  async function line(label, value, strong = false, width = 380) {
    const font = strong ? bold : regular
    const clean = label.replace(/\s+/g, ' ').trim()
    const size = 11
    const text = Array.from(clean, ch => {
      try { font.encodeText(ch); return ch } catch { return '?' }
    }).join('')
    const fallback = text !== clean && typeof document !== 'undefined'
    const canvas = fallback && document.createElement('canvas')
    const ctx = canvas && canvas.getContext('2d')
    if (ctx) {
      canvas.width = width * 3
      canvas.height = 54
      ctx.font = `${strong ? 'bold ' : ''}33px sans-serif`
    }
    const measure = str => ctx ? ctx.measureText(str).width / 3 : font.widthOfTextAtSize(str, size)
    const parts = ['']
    for (const ch of ctx ? clean : text) {
      if (measure(parts.at(-1) + ch) > width) parts.push('')
      parts[parts.length - 1] += ch
    }
    space(parts.length * 16 + 6)
    if (strong && value !== undefined) page.drawRectangle({ x: 36, y: y - 6, width: 540, height: 20, color: paper })
    if (value !== undefined) type(money(value), 568, y, size, font, ink, true)
    for (const part of parts) {
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.fillText(part, 0, 38)
        page.drawImage(await doc.embedPng(canvas.toDataURL()), { x: 44, y: y - 5, width, height: 18 })
      } else type(part, 44, y, size, font)
      y -= 16
    }
    y -= 4
  }
  next()
  await line(`From    /    ${d.issuer}${d.location ? ` · ${d.location}` : ''}`, undefined, true, 520)
  await line(`For       /    ${d.customer}`, undefined, false, 520)
  await line(`Project    /    ${d.title}`, undefined, false, 520)
  for (const [heading, rows] of sections(d)) {
    space(58)
    y -= 8
    type(heading.toUpperCase(), 44, y, 9, bold, grey)
    type('USD', 568, y, 9, bold, grey, true)
    y -= 21
    for (const row of rows) await line(...row)
  }
  if (d.memo) await line(d.memo, undefined, false, 520)
  return doc.save()
}
