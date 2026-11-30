// Inventory PDFs: QR label sheets laid out on A4, and the printable inventory list.
// Loaded on demand (import('./printPdf')) so pdf-lib stays out of the main bundle.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { sanitize, wrap } from '../../utils/mileagePdf'

const MM = 72 / 25.4          // points per mm
const PT_MM = 25.4 / 72       // mm per point
const A4 = { w: 210, h: 297 } // mm

const INK = rgb(0.08, 0.12, 0.2)
const GREY = rgb(0.4, 0.44, 0.5)
const LINE = rgb(0.78, 0.81, 0.86)
const NAVY = rgb(0.08, 0.13, 0.24)
const BAND = rgb(0.92, 0.94, 0.97)
const ZEBRA = rgb(0.975, 0.98, 0.99)
const WHITE = rgb(1, 1, 1)

export function downloadPdf(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

// ── QR labels ──────────────────────────────────────────────
// Size of one label and how many fit on an A4 sheet (all in mm, font sizes in pt)
export function labelGeometry(sizeMm) {
  const margin = 8, gap = 3, pad = 2
  const qr = sizeMm - 2 * pad
  const tag = sizeMm / 3.4
  const small = Math.max(6, sizeMm / 6)
  const h = pad + qr + 1 + tag * 1.2 * PT_MM + small * 1.3 * PT_MM * 2 + pad
  const cols = Math.max(1, Math.floor((A4.w - 2 * margin + gap) / (sizeMm + gap)))
  const rows = Math.max(1, Math.floor((A4.h - 2 * margin + gap) / (h + gap)))
  return { w: sizeMm, h, margin, gap, pad, qr, tag, small, cols, rows, perPage: cols * rows }
}

// labels: [{ tag, name, line3 (S/N or consumable info), png (data URL) }]
export async function buildLabelsPdf(labels, sizeMm) {
  const pdf = await PDFDocument.create()
  pdf.setTitle('QR labels')
  const [reg, bold, mono] = await Promise.all(['Helvetica', 'HelveticaBold', 'CourierBold'].map(f => pdf.embedFont(StandardFonts[f])))
  const g = labelGeometry(sizeMm)
  const gridW = g.cols * g.w + (g.cols - 1) * g.gap
  const gridH = g.rows * g.h + (g.rows - 1) * g.gap
  const left = (A4.w - gridW) / 2
  const top = Math.max(g.margin, (A4.h - gridH) / 2)
  const pageY = mmFromTop => (A4.h - mmFromTop) * MM

  let page = null
  for (let n = 0; n < labels.length; n++) {
    const slot = n % g.perPage
    if (slot === 0) page = pdf.addPage([A4.w * MM, A4.h * MM])
    const l = labels[n]
    const x = left + (slot % g.cols) * (g.w + g.gap)
    const y = top + Math.floor(slot / g.cols) * (g.h + g.gap)

    // Cut line
    page.drawRectangle({ x: x * MM, y: pageY(y + g.h), width: g.w * MM, height: g.h * MM, borderColor: LINE, borderWidth: 0.5, borderDashArray: [3, 2] })
    // QR
    const img = await pdf.embedPng(l.png)
    page.drawImage(img, { x: (x + g.pad) * MM, y: pageY(y + g.pad + g.qr), width: g.qr * MM, height: g.qr * MM })

    // Tag, name, serial — centred, cut to the label width
    const maxW = (g.w - 2 * g.pad) * MM
    let ty = y + g.pad + g.qr + 1 + g.tag * 0.95 * PT_MM
    centre(page, fit(l.tag, bold, g.tag, maxW), x, g.w, pageY(ty), bold, g.tag, INK)
    ty += g.small * 1.3 * PT_MM + g.tag * 0.25 * PT_MM
    centre(page, fit(l.name, reg, g.small, maxW), x, g.w, pageY(ty), reg, g.small, GREY)
    if (l.line3) {
      ty += g.small * 1.3 * PT_MM
      const sn = l.line3.startsWith('S/N')
      centre(page, fit(l.line3, sn ? mono : reg, g.small, maxW), x, g.w, pageY(ty), sn ? mono : reg, g.small, sn ? INK : GREY)
    }
  }
  return pdf.save()
}

function fit(text, font, size, maxW) { return wrap(text, maxW, font, size, 1)[0] || '' }
function centre(page, text, xMm, wMm, y, font, size, color) {
  const tw = font.widthOfTextAtSize(text, size)
  page.drawText(text, { x: xMm * MM + (wMm * MM - tw) / 2, y, font, size, color })
}

// ── Inventory list ─────────────────────────────────────────
// sections: [{ heading, cols: [{ label, w (weight), align?, box? }], rows: [ { group } | [cell, …] ] }]
// A4 landscape, header repeated on every page, page numbers at the bottom.
export async function buildListPdf({ title, subtitle, summary, sections, signOff }) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  const [reg, bold] = await Promise.all([pdf.embedFont(StandardFonts.Helvetica), pdf.embedFont(StandardFonts.HelveticaBold)])
  const W = A4.h * MM, H = A4.w * MM, M = 28
  const TW = W - 2 * M
  const FS = 8, LH = 10, PAD = 4
  const printed = sanitize(new Date().toLocaleString('en-MY', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))
  const pages = []
  let page, y

  const newPage = () => {
    page = pdf.addPage([W, H]); pages.push(page)
    page.drawText(sanitize(title), { x: M, y: H - M - 12, font: bold, size: 15, color: INK })
    if (subtitle) page.drawText(sanitize(subtitle), { x: M, y: H - M - 26, font: reg, size: 9, color: GREY })
    const p = `Printed ${printed}`
    page.drawText(p, { x: W - M - reg.widthOfTextAtSize(p, 8.5), y: H - M - 12, font: reg, size: 8.5, color: GREY })
    page.drawLine({ start: { x: M, y: H - M - 34 }, end: { x: W - M, y: H - M - 34 }, thickness: 0.8, color: INK })
    y = H - M - 48
  }
  const room = need => { if (y - need < M + 24) { newPage(); return true } return false }

  newPage()
  if (summary) {
    page.drawText(sanitize(summary), { x: M, y, font: bold, size: 9.5, color: INK })
    y -= 18
  }

  for (const s of sections) {
    const total = s.cols.reduce((a, c) => a + c.w, 0)
    const ws = s.cols.map(c => (c.w / total) * TW)
    const xs = ws.map((_, i) => M + ws.slice(0, i).reduce((a, b) => a + b, 0))

    const head = () => {
      page.drawRectangle({ x: M, y: y - 16, width: TW, height: 16, color: NAVY })
      s.cols.forEach((c, i) => cell(page, c.label, xs[i], ws[i], y - 11, bold, FS, WHITE, c.align))
      y -= 16
    }
    room(60)
    page.drawText(sanitize(s.heading), { x: M, y, font: bold, size: 11.5, color: INK })
    y -= 10
    head()

    let zebra = false
    for (const r of s.rows) {
      if (!Array.isArray(r)) {
        if (room(16 + 18)) head()
        page.drawRectangle({ x: M, y: y - 15, width: TW, height: 15, color: BAND })
        page.drawText(sanitize(r.group), { x: M + PAD, y: y - 10.5, font: bold, size: 8.5, color: INK })
        y -= 15; zebra = false
        continue
      }
      const lines = r.map((v, i) => (s.cols[i].box ? [''] : wrap(v ?? '', ws[i] - 2 * PAD, reg, FS, 2)))
      const h = Math.max(...lines.map(l => l.length)) * LH + 2 * PAD - 2
      if (room(h)) head()
      if (zebra) page.drawRectangle({ x: M, y: y - h, width: TW, height: h, color: ZEBRA })
      zebra = !zebra
      lines.forEach((ls, i) => {
        if (s.cols[i].box) {
          page.drawRectangle({ x: xs[i] + ws[i] / 2 - 4.5, y: y - PAD - 9, width: 9, height: 9, borderColor: GREY, borderWidth: 0.7 })
          return
        }
        ls.forEach((t, k) => cell(page, t, xs[i], ws[i], y - PAD - 6.5 - k * LH, i === 1 ? bold : reg, FS, INK, s.cols[i].align))
      })
      page.drawLine({ start: { x: M, y: y - h }, end: { x: W - M, y: y - h }, thickness: 0.4, color: LINE })
      y -= h
    }
    if (!s.rows.length) {
      page.drawText('Nothing to list.', { x: M + PAD, y: y - 13, font: reg, size: FS, color: GREY })
      y -= 18
    }
    y -= 20
  }

  if (signOff) {
    room(50)
    y -= 10
    const parts = ['Checked by', 'Signature', 'Date']
    const pw = TW / parts.length
    parts.forEach((p, i) => {
      const x = M + i * pw
      page.drawText(`${p}:`, { x, y, font: bold, size: 9, color: INK })
      page.drawLine({ start: { x: x + 58, y: y - 2 }, end: { x: x + pw - 20, y: y - 2 }, thickness: 0.6, color: GREY })
    })
  }

  pages.forEach((p, i) => {
    const t = `Page ${i + 1} of ${pages.length}`
    p.drawText(t, { x: W - M - reg.widthOfTextAtSize(t, 7.5), y: M - 6, font: reg, size: 7.5, color: GREY })
    p.drawText('Generated by Xyte', { x: M, y: M - 6, font: reg, size: 7.5, color: GREY })
  })
  return pdf.save()
}

function cell(page, text, x, w, y, font, size, color, align) {
  const t = sanitize(text)
  const tw = font.widthOfTextAtSize(t, size)
  const tx = align === 'right' ? x + w - 4 - tw : align === 'center' ? x + (w - tw) / 2 : x + 4
  page.drawText(t, { x: tx, y, font, size, color })
}
