import { useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { Modal } from '../../components/ui'
import { toast } from '../../utils/toast'
import { catOptions, categories, importStock, rm } from './invModel'
import { FormFoot } from './Forms'
import { parseStockcard } from './stockcard'

// Import the stockcard Excel. Each row becomes either one piece of equipment (tracked by site,
// gets a QR label) or a stock line (counted: batteries, spray paint…).

export default function ImportStock({ data, memberId, onClose, onSaved }) {
  const [rows, setRows] = useState(null)
  const [fileName, setFileName] = useState('')
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const taken = new Set([...data.items.map(i => i.tag), ...data.consumables.map(c => c.code).filter(Boolean)])

  async function pick(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setReading(true); setError(null)
    try {
      const list = await parseStockcard(file)
      if (!list.length) setError('No rows found. The sheet needs a header row with PRODUCT ID and DESCRIPTION.')
      setRows(list.map(r => ({ ...r, on: !taken.has(r.code) })))
      setFileName(file.name)
    } catch (err) {
      setError(`Could not read that file: ${err.message}`)
    }
    setReading(false)
  }

  const patch = (i, p) => setRows(list => list.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const chosen = (rows || []).filter(r => r.on && !taken.has(r.code))
  const nItems = chosen.filter(r => r.kind === 'item').reduce((s, r) => s + Math.max(1, Math.round(r.qty ?? 1)), 0)
  const nStock = chosen.filter(r => r.kind === 'stock').length

  async function save(e) {
    e.preventDefault()
    if (!chosen.length) return setError('Nothing ticked to import.')
    setBusy(true); setError(null)
    try {
      await importStock(chosen, memberId)
      toast(`Imported ${nItems} equipment and ${nStock} stock line${nStock === 1 ? '' : 's'}`)
      onSaved()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  return (
    <Modal title="Import from Excel" size="xl" onClose={onClose}
      footer={rows && <FormFoot error={error} busy={busy} onCancel={onClose} disabled={!chosen.length}
        label={`Import ${nItems} equipment · ${nStock} stock`} />}>
      <form id="iv-form" onSubmit={save} className="iv-form">
        <div className="iv-imp-pick">
          <label className="x-btn x-btn-secondary">
            <FileSpreadsheet />{reading ? 'Reading…' : rows ? 'Choose another file' : 'Choose Excel file (.xlsx)'}
            <input type="file" accept=".xlsx" hidden onChange={pick} disabled={reading} />
          </label>
          <span className="iv-hint">{fileName || 'e.g. XRADAR ASIA INVENTORY.xlsx: the sheet with PRODUCT ID, DESCRIPTION, SERIAL NO., LOCATION, QTY, COST'}</span>
        </div>
        {!rows && error && <p className="iv-ferr">{error}</p>}

        {rows && (
          <>
            <p className="iv-hint">
              <b>Equipment</b> is tracked one by one: which site it is at, service, QR label (a row with QTY 3 makes 3, numbered -1, -2, -3).
              <b> Stock</b> is counted: batteries, chargers, spray paint, gloves. Change the guess on any row before importing.
            </p>
            <div className="iv-imp-wrap">
              <table className="x-table iv-imp">
                <thead><tr><th /><th>Product ID · Description</th><th>Import as</th><th>Category</th><th className="x-num">Qty</th><th className="iv-hide-sm">Location</th><th className="x-num iv-hide-sm">Cost</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => {
                    const dup = taken.has(r.code)
                    return (
                      <tr key={`${r.code}-${i}`} className={dup ? 'dup' : r.on ? '' : 'off'}>
                        <td><input type="checkbox" checked={r.on && !dup} disabled={dup} onChange={e => patch(i, { on: e.target.checked })} aria-label={`Import ${r.code}`} /></td>
                        <td>
                          <span className="x-t">{r.name}</span>
                          <span className="x-m">{r.code}{r.serial ? ` · SN ${r.serial}` : ''}{r.remarks ? ` · ${r.remarks}` : ''}{r.renamed ? ` · ${r.renamed} is used twice in the sheet, so this one becomes ${r.code}` : ''}{dup ? ' · already in Inventory' : ''}</span>
                        </td>
                        <td>
                          <select className="x-select iv-imp-sel" value={r.kind} disabled={dup}
                            onChange={e => patch(i, { kind: e.target.value })}>
                            <option value="item">Equipment</option>
                            <option value="stock">Stock</option>
                          </select>
                        </td>
                        <td>
                          <select className="x-select iv-imp-sel" value={r.cat} disabled={dup} onChange={e => patch(i, { cat: e.target.value })}>
                            {catOptions(r.cat).map(o => <option key={o.value} value={o.value}>{o.label}{categories().some(c => c.name === o.value) ? '' : ' (new)'}</option>)}
                          </select>
                        </td>
                        <td className="x-num">{r.qty ?? '—'}{r.kind === 'stock' && r.reorder ? <span className="x-m">reorder ≤ {r.reorder}</span> : null}</td>
                        <td className="iv-hide-sm">{r.location || '—'}</td>
                        <td className="x-num iv-hide-sm">{rm(r.cost)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </form>
    </Modal>
  )
}
