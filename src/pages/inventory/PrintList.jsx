import { useState } from 'react'
import { Download, QrCode } from 'lucide-react'
import { Button, Modal, Select } from '../../components/ui'
import { ITEM_STATUS, catLabel, catOptions, fmtDate, isLow } from './invModel'

const STATUS_PICK = [['', 'All'], ['store', 'In store'], ['site', 'At sites'], ['issued', 'With people'], ['repair', 'Repair'], ['lost', 'Lost']]

// Print the inventory as a PDF (A4 landscape): equipment and / or consumables, filtered and grouped,
// optionally with tick boxes and a sign-off line for a physical stock check.
export default function PrintList({ data, onClose, onLabels, onConsLabels }) {
  const [eq, setEq] = useState(true)
  const [cons, setCons] = useState(true)
  const [status, setStatus] = useState('')
  const [cat, setCat] = useState('')
  const [group, setGroup] = useState('category')
  const [check, setCheck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const siteName = id => data.siteMap.get(id)?.site_name || 'Site'
  const person = id => { const m = data.members.find(x => x.id === id); return m ? m.full_name : '—' }
  const where = i => i.status === 'site' ? siteName(i.site_id) : i.status === 'issued' ? person(i.holder_id) : ITEM_STATUS[i.status]?.label || i.status

  const items = data.items
    .filter(i => i.status !== 'retired' && (!status || i.status === status) && (!cat || catLabel(i.category) === cat))
  const consumables = data.consumables.filter(c => !cat || catLabel(c.category) === cat)
  const outQty = id => (data.consOut || []).filter(o => o.consumable_id === id).reduce((a, o) => a + Number(o.qty || 0), 0)

  const groupKey = i => group === 'status' ? ITEM_STATUS[i.status]?.label || i.status
    : group === 'location' ? where(i) : catLabel(i.category)

  async function make() {
    if (!eq && !cons) return setErr('Tick Equipment or Consumables')
    setBusy(true); setErr('')
    try {
      const { buildListPdf, downloadPdf } = await import('./printPdf')
      const sections = []

      if (eq) {
        const cols = [
          { label: 'No', w: 3, align: 'center' }, { label: 'Product ID', w: 10 }, { label: 'Name', w: 18 },
          { label: 'Category', w: 10 }, { label: 'Brand / Model', w: 12 }, { label: 'Serial No', w: 11 },
          { label: 'Status', w: 7 }, { label: 'Location / Holder', w: 14 }, { label: 'Since', w: 7 },
          ...(check ? [{ label: 'Found', w: 5, align: 'center', box: true }, { label: 'Remarks', w: 12 }] : []),
        ]
        const sorted = [...items].sort((a, b) => (group === 'none' ? 0 : groupKey(a).localeCompare(groupKey(b)))
          || String(a.tag).localeCompare(String(b.tag), undefined, { numeric: true }))
        const rows = []
        let last = null, n = 0
        sorted.forEach(i => {
          if (group !== 'none' && groupKey(i) !== last) {
            last = groupKey(i)
            rows.push({ group: `${last} (${sorted.filter(x => groupKey(x) === last).length})` })
          }
          rows.push([
            String(++n), i.tag, i.name, catLabel(i.category), [i.brand, i.model].filter(Boolean).join(' ') || '-',
            i.serial_no || '-', ITEM_STATUS[i.status]?.label || i.status, where(i),
            ['site', 'issued', 'repair'].includes(i.status) && i.out_since ? fmtDate(i.out_since, true) : '-',
            ...(check ? ['', ''] : []),
          ])
        })
        sections.push({ heading: `Equipment (${items.length})`, cols, rows })
      }

      if (cons) {
        const cols = [
          { label: 'No', w: 3, align: 'center' }, { label: 'Code', w: 10 }, { label: 'Name', w: 22 }, { label: 'Category', w: 12 },
          { label: 'Unit', w: 6 }, { label: 'In store', w: 7, align: 'right' }, { label: 'Min', w: 6, align: 'right' },
          { label: 'On sites', w: 7, align: 'right' }, { label: 'Stock', w: 6 },
          ...(check ? [{ label: 'Counted', w: 8 }, { label: 'Remarks', w: 12 }] : []),
        ]
        const sorted = [...consumables].sort((a, b) => catLabel(a.category).localeCompare(catLabel(b.category)) || a.name.localeCompare(b.name))
        const rows = []
        let last = null, n = 0
        sorted.forEach(c => {
          if (catLabel(c.category) !== last) {
            last = catLabel(c.category)
            rows.push({ group: `${last} (${sorted.filter(x => catLabel(x.category) === last).length})` })
          }
          const out = outQty(c.id)
          rows.push([
            String(++n), c.code || '-', c.name, catLabel(c.category), c.unit || '-', fmt(c.qty), fmt(c.reorder_level),
            out ? fmt(out) : '-', isLow(c) ? 'LOW' : 'OK', ...(check ? ['', ''] : []),
          ])
        })
        sections.push({ heading: `Consumables (${consumables.length})`, cols, rows })
      }

      const count = k => items.filter(i => i.status === k).length
      const summary = [
        eq && `Equipment ${items.length}: in store ${count('store')}, at sites ${count('site')}, with people ${count('issued')}, repair ${count('repair')}${count('lost') ? `, lost ${count('lost')}` : ''}`,
        cons && `Consumables ${consumables.length} (${consumables.filter(isLow).length} low)`,
      ].filter(Boolean).join('   |   ')
      const subtitle = [
        status ? STATUS_PICK.find(s => s[0] === status)[1] : 'All status',
        cat || 'All categories',
        group !== 'none' && `grouped by ${group}`,
        check && 'stock check sheet',
      ].filter(Boolean).join(' - ')

      const bytes = await buildListPdf({ title: check ? 'Inventory Stock Check' : 'Inventory List', subtitle, summary, sections, signOff: check })
      const d = new Date()
      downloadPdf(bytes, `Inventory-${check ? 'stock-check' : 'list'}-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.pdf`)
    } catch (e) {
      setErr(`Could not make the PDF: ${e.message || e}`)
    } finally { setBusy(false) }
  }

  return (
    <Modal title="Print inventory" size="md" onClose={onClose}
      footer={<>
        {err && <span className="iv-err-inline">{err}</span>}
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" icon={Download} disabled={busy} onClick={make}>{busy ? 'Making PDF…' : 'Download PDF'}</Button>
      </>}>
      <div className="iv-print-opts">
        <div>
          <h4>Include</h4>
          <div className="iv-print-row">
            <label className="iv-print-check"><input type="checkbox" checked={eq} onChange={e => setEq(e.target.checked)} />Equipment ({items.length})</label>
            <label className="iv-print-check"><input type="checkbox" checked={cons} onChange={e => setCons(e.target.checked)} />Consumables ({consumables.length})</label>
          </div>
        </div>
        {eq && (
          <div>
            <h4>Equipment status</h4>
            <div className="iv-print-row">
              {STATUS_PICK.map(([k, l]) => (
                <button key={k} type="button" className={`iv-chipbtn${status === k ? ' on' : ''}`} onClick={() => setStatus(k)}>{l}</button>
              ))}
            </div>
          </div>
        )}
        <div className="iv-print-row">
          <Select value={cat} onChange={setCat} active={!!cat} options={[{ value: '', label: 'All categories' }, ...catOptions()]} />
          {eq && <Select value={group} onChange={setGroup} options={[
            { value: 'category', label: 'Group by: Category' }, { value: 'status', label: 'Group by: Status' },
            { value: 'location', label: 'Group by: Location / holder' }, { value: 'none', label: 'No grouping' },
          ]} />}
        </div>
        <label className="iv-print-check">
          <input type="checkbox" checked={check} onChange={e => setCheck(e.target.checked)} />
          Stock check sheet — add Found / Counted and Remarks columns, and a sign-off line
        </label>
        <p className="iv-print-note">A4 landscape PDF. Open it and print, or send it as it is.</p>
        {((eq && items.length > 0) || (cons && consumables.some(c => c.code))) && (
          <div className="iv-print-row">
            {eq && items.length > 0 && <Button icon={QrCode} onClick={() => onLabels(items)}>QR labels · {items.length} equipment</Button>}
            {cons && consumables.some(c => c.code) && <Button icon={QrCode} onClick={() => onConsLabels(consumables)}>QR labels · {consumables.filter(c => c.code).length} consumables</Button>}
          </div>
        )}
      </div>
    </Modal>
  )
}

const fmt = v => (v == null || v === '' ? '-' : String(Math.round(Number(v) * 100) / 100))
