import { useEffect, useRef, useState } from 'react'
import { Camera, Printer } from 'lucide-react'
import { Button, Modal } from '../../components/ui'
import { findQr } from '../../utils/qrCrop'
import { itemLink, tagFromScan } from './invModel'

// Camera QR reader. Calls onResult(tag) once per code; keeps scanning when `keepOpen`
// (adding several items to a check-out), otherwise the caller closes it.
// With `confirm(tag)` the scan is shown first — photo, name, where it is — and only goes
// through when the person taps Add. Scanning pauses while the card is up.
// confirm returns null (unknown code) or { thumb, title, sub, status, warn, canAdd }.
export function QrScanner({ onResult, onClose, title = 'Scan QR label', keepOpen = false, confirm }) {
  const videoRef = useRef(null)
  const [error, setError] = useState(null)
  const [last, setLast] = useState('')
  const [manual, setManual] = useState('')
  const [found, setFound] = useState(null) // { tag, info } waiting for Add / Cancel
  const [diag, setDiag] = useState('') // small "still scanning" line, so a stall can be seen
  const lastRef = useRef({ text: '', at: 0 })
  const pausedRef = useRef(false)
  const resultRef = useRef(onResult)
  const handleRef = useRef(null)
  useEffect(() => { resultRef.current = onResult }, [onResult])

  // Every code — camera, photo or typed — comes through here
  function handle(tag) {
    if (!tag) return
    setLast(tag)
    if (!confirm) { resultRef.current(tag); return }
    let info
    try { info = confirm(tag) } catch (err) { info = { title: tag, warn: `Couldn't read this item: ${err.message || err}`, canAdd: false } }
    pausedRef.current = true
    setFound({ tag, info })
  }
  useEffect(() => { handleRef.current = handle })

  function dismiss(add) {
    if (add && found) resultRef.current(found.tag)
    // the label is probably still in front of the camera — don't pop it up again straight away
    lastRef.current = { text: found?.tag || '', at: Date.now() }
    setFound(null)
    pausedRef.current = false
  }

  useEffect(() => {
    let stream, timer, stopped = false, n = 0
    let lastTime = -1, stuckSince = 0, restarting = false, everMoved = false
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    // Ask for a sharp picture: small labels need the pixels
    async function openCamera() {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      if (stopped) { s.getTracks().forEach(t => t.stop()); return }
      stream?.getTracks().forEach(t => t.stop())
      stream = s
      try { await s.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }) } catch { /* phone decides focus */ }
      const v = videoRef.current
      v.srcObject = s
      await v.play()
      lastTime = -1; stuckSince = 0; everMoved = false
    }

    // iPhone Safari can pause or freeze the camera picture (e.g. after a tap). A frozen picture
    // keeps showing the label just added, so nothing new is ever read — wake it, or reopen it.
    async function keepAlive(v) {
      const track = stream?.getVideoTracks()[0]
      const now = Date.now()
      if (v.paused) v.play().catch(() => {})
      if (v.currentTime !== lastTime) { if (lastTime >= 0) everMoved = true; lastTime = v.currentTime; stuckSince = 0; return true }
      if (!everMoved) return true // this browser doesn't move the clock on a live camera — can't tell, so just read
      if (!stuckSince) stuckSince = now
      if (!restarting && (track?.readyState === 'ended' || now - stuckSince > 1500)) {
        restarting = true
        try { await openCamera() } catch { /* tried; next tick tries again */ }
        restarting = false
      }
      return false
    }

    async function start() {
      try {
        await openCamera()
        if (stopped) return
        const v = videoRef.current

        // The phone's own QR reader (Android Chrome) is far quicker and surer; jsQR is the fallback (iPhone)
        let detector = null
        try { if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }) } catch { detector = null }
        const jsQR = detector ? null : (await import('jsqr')).default

        // jsQR (iPhone) reads one area per try, in turn: the white square, a small square in the
        // middle, then the whole picture. The small one matters most: it holds just the label being
        // aimed at (jsQR reads nothing when two codes are in view, e.g. a sheet of labels) and keeps
        // full detail when the phone is held back 20–30 cm — iPhone Pro cameras can't focus closer.
        const AREAS = [0.7, 0.38, 0.38, 1]
        const readJs = () => {
          const vw = v.videoWidth, vh = v.videoHeight
          const part = AREAS[n % AREAS.length]
          let sx = 0, sy = 0, sw = vw, sh = vh
          if (part < 1) { const side = Math.round(Math.min(vw, vh) * part); sx = Math.round((vw - side) / 2); sy = Math.round((vh - side) / 2); sw = sh = side }
          const scale = Math.min(1, 900 / Math.max(sw, sh))
          canvas.width = Math.round(sw * scale)
          canvas.height = Math.round(sh * scale)
          ctx.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
          return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })?.data
        }

        // a slow native read must never hang the loop
        const detect = () => Promise.race([detector.detect(v), new Promise(r => setTimeout(() => r([]), 800))])

        // Whatever happens inside, the next check is always booked
        const tick = async () => {
          if (stopped) return
          try {
            const live = await keepAlive(v)
            if (live && v.videoWidth && !pausedRef.current) {
              n++
              if (n % 8 === 0) setDiag(`${detector ? 'Phone reader' : 'Web reader'} · ${n} checks`)
              let text
              try { text = detector ? (await detect())[0]?.rawValue : readJs() } catch { text = null }
              if (text && !stopped && !pausedRef.current) {
                const tag = tagFromScan(text)
                const now = Date.now()
                // the same label stays in view for a while — only count it again after 3 s
                if (tag && (tag !== lastRef.current.text || now - lastRef.current.at > 3000)) {
                  lastRef.current = { text: tag, at: now }
                  navigator.vibrate?.(60)
                  handleRef.current(tag)
                }
              }
            }
          } catch { /* keep scanning */ }
          if (!stopped) timer = setTimeout(tick, 120)
        }
        tick()
      } catch (err) {
        setError(err?.name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera, or type the tag below.' : 'No camera available here. Take a photo of the label or type the tag below.')
      }
    }
    start()
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()) }
  }, [])

  async function fromPhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const qr = await findQr(file)
    if (qr?.text) handle(tagFromScan(qr.text))
    else setError('No QR code found in that photo. Try again closer, or type the tag.')
  }

  const info = found?.info
  return (
    <Modal title={title} onClose={onClose} footer={<Button onClick={onClose}>{keepOpen ? 'Done' : 'Cancel'}</Button>}>
      <div className="iv-scan">
        {!error && <video ref={videoRef} playsInline muted />}
        {!error && <span className="iv-scan-box" aria-hidden="true"><i /></span>}
        {!error && !found && <span className="iv-scan-tip">One label in the middle · hold 20–30 cm away</span>}
        {error && <p className="iv-scan-err">{error}</p>}
        {found && (
          <div className="iv-scan-hit" role="dialog" aria-label={`Scanned ${found.tag}`}>
            <div className="iv-scan-hit-row">
              <span className="iv-scan-hit-ph">{info?.thumb}</span>
              <div className="iv-scan-hit-t">
                <span className="iv-scan-hit-tag">{found.tag}</span>
                <b>{info ? info.title : 'Not in inventory'}</b>
                {info?.sub && <small>{info.sub}</small>}
                {info?.status && <small className="iv-scan-hit-st">{info.status}</small>}
              </div>
            </div>
            {(!info || info.warn) && <p className="iv-scan-hit-warn">{info ? info.warn : `No item or consumable has the code ${found.tag}.`}</p>}
            <div className="iv-scan-hit-btns">
              <Button onClick={() => dismiss(false)}>{info?.canAdd ? 'Cancel' : 'OK, scan next'}</Button>
              {info?.canAdd && <Button variant="primary" onClick={() => dismiss(true)}>Add</Button>}
            </div>
          </div>
        )}
      </div>
      {(last || diag) && !found && <p className="iv-scan-last">{last && <>Read: <b>{last}</b></>}<span className="iv-scan-diag">{diag}</span></p>}
      <div className="iv-scan-alt">
        <label className="x-btn x-btn-secondary"><Camera />Photo of label<input type="file" accept="image/*" capture="environment" hidden onChange={fromPhoto} /></label>
        <form onSubmit={e => { e.preventDefault(); if (manual.trim()) { handle(manual.trim().toUpperCase()); setManual('') } }} style={{ display: 'flex', gap: 8, flex: 1 }}>
          <input className="x-control" placeholder="or type tag, e.g. CD-03" value={manual} onChange={e => setManual(e.target.value)} />
          <Button type="submit">Add</Button>
        </form>
      </div>
    </Modal>
  )
}

// Third label line: serial number for equipment, unit / store spot for consumables
const line3 = it => (it.serial_no ? `S/N: ${it.serial_no}` : it.extra || '')

// QR labels as an A4 PDF: each holds a link to the item (equipment or consumable), its tag, name and serial number.
// The chosen size decides how many fit across and down the sheet.
const LABEL_MM = { s: 30, m: 45, l: 62 }
export function QrLabels({ items, onClose }) {
  const [codes, setCodes] = useState({})
  const [size, setSize] = useState('m')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [geo, setGeo] = useState(null)

  useEffect(() => {
    let alive = true
    import('qrcode').then(async ({ default: QRCode }) => {
      const out = {}
      for (const it of items) out[it.id] = await QRCode.toDataURL(itemLink(it.tag), { margin: 1, width: 600, errorCorrectionLevel: 'M' })
      if (alive) setCodes(out)
    })
    return () => { alive = false }
  }, [items])

  useEffect(() => {
    let alive = true
    import('./printPdf').then(m => { if (alive) setGeo(m.labelGeometry(LABEL_MM[size])) })
    return () => { alive = false }
  }, [size])

  async function makePdf() {
    setBusy(true); setErr('')
    try {
      const { buildLabelsPdf, downloadPdf } = await import('./printPdf')
      const bytes = await buildLabelsPdf(items.map(it => ({ tag: it.tag, name: it.name, line3: line3(it), png: codes[it.id] })), LABEL_MM[size])
      downloadPdf(bytes, `QR-labels-${LABEL_MM[size]}mm-${items.length}.pdf`)
    } catch (e) {
      setErr(`Could not make the PDF: ${e.message || e}`)
    } finally { setBusy(false) }
  }

  const ready = items.every(it => codes[it.id])
  const pages = geo ? Math.ceil(items.length / geo.perPage) : 0
  return (
    <Modal title={`QR labels · ${items.length} item${items.length === 1 ? '' : 's'}`} size="lg" onClose={onClose}
      footer={<>
        {err && <span className="iv-err-inline">{err}</span>}
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" icon={Printer} disabled={!ready || busy} onClick={makePdf}>{!ready ? 'Making codes…' : busy ? 'Making PDF…' : 'Download PDF'}</Button>
      </>}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, color: 'var(--x-ink-3)' }}>Label size</span>
        {[['s', 'Small 30 mm'], ['m', 'Medium 45 mm'], ['l', 'Large 62 mm']].map(([k, l]) => (
          <button key={k} type="button" className={`iv-chipbtn${size === k ? ' on' : ''}`} onClick={() => setSize(k)}>{l}</button>
        ))}
      </div>
      {geo && (
        <p className="iv-label-fit">
          A4 sheet: <b>{geo.cols} across × {geo.rows} down = {geo.perPage} labels per page</b> · {items.length} label{items.length === 1 ? '' : 's'} → <b>{pages} page{pages === 1 ? '' : 's'}</b>.
          Print at <b>100% / Actual size</b> (not "Fit to page") so labels come out exactly {LABEL_MM[size]} mm.
        </p>
      )}
      <div className="iv-labels">
        {items.map(it => (
          <div key={it.id} className="iv-label">
            {codes[it.id] ? <img src={codes[it.id]} alt={`QR for ${it.tag}`} /> : <div className="x-skel" style={{ aspectRatio: '1', height: 'auto' }} />}
            <b>{it.tag}</b><span>{it.name}</span>
            {line3(it) && <span className={it.serial_no ? 'iv-label-sn' : ''}>{line3(it)}</span>}
          </div>
        ))}
      </div>
    </Modal>
  )
}
