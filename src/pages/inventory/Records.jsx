import { useEffect, useMemo, useState } from 'react'
import { ClipboardCheck, Download, History, QrCode } from 'lucide-react'
import { Button, Card, EmptyState, Field, FilterBar, LoadingState, SearchInput, Select, StatusBadge } from '../../components/ui'
import { supabase } from '../../supabase'
import { activeMembers } from '../../utils/members'
import { toast } from '../../utils/toast'
import { QrScanner } from './QrTools'
import { MOVE_LABEL, USED_KINDS, addDays, catLabel, fmtDate, fmtTime, rm, saveStockTake, todayIso, ITEM_STATUS } from './invModel'

const initials = n => String(n || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()

// ── Movement log ────────────────────────────────────────────
export function MoveLog({ data, ui }) {
  const [what, setWhat] = useState('')
  const [site, setSite] = useState('')
  const [who, setWho] = useState('')
  const [q, setQ] = useState('')
  const item = id => data.items.find(i => i.id === id)
  const cons = id => data.consumables.find(c => c.id === id)
  const name = id => data.members.find(m => m.id === id)?.full_name
  const sites = [...new Set(data.moves.map(m => m.site_id).filter(Boolean))].map(id => data.siteMap.get(id)).filter(Boolean)

  const rows = data.moves.filter(m =>
    (!what || (what === 'eq' ? !!m.item_id : !!m.consumable_id)) && (!site || m.site_id === site)
    && (!who || m.member_id === who || m.by_id === who)
    && (!q || `${item(m.item_id)?.tag || ''} ${item(m.item_id)?.name || ''} ${cons(m.consumable_id)?.name || ''} ${m.note || ''}`.toLowerCase().includes(q.toLowerCase())))

  return (
    <>
      <FilterBar>
        <SearchInput value={q} onChange={setQ} placeholder="Search item or note…" />
        <Select value={what} onChange={setWhat} active={!!what} options={[{ value: '', label: 'Equipment & consumables' }, { value: 'eq', label: 'Equipment only' }, { value: 'cons', label: 'Consumables only' }]} />
        <Select value={site} onChange={setSite} active={!!site} options={[{ value: '', label: 'Any site' }, ...sites.map(s => ({ value: s.id, label: s.site_name }))]} />
        <Select value={who} onChange={setWho} active={!!who} options={[{ value: '', label: 'Anyone' }, ...activeMembers(data.members).map(m => ({ value: m.id, label: m.full_name }))]} />
      </FilterBar>
      {rows.length === 0 ? <EmptyState icon={History} title="No movements">Check-outs, returns and stock use show up here.</EmptyState> : (
        <div className="iv-log">
          {rows.map(m => {
            const it = item(m.item_id), c = cons(m.consumable_id)
            const dir = ['out', 'issue', 'used', 'site_used', 'repair_out', 'lost'].includes(m.kind) ? 'out' : 'in'
            return (
              <div key={m.id} className="iv-logrow">
                <span className="iv-av" title={name(m.by_id || m.member_id)}>{initials(name(m.by_id || m.member_id))}</span>
                <div className="iv-logrow-b">
                  <b>
                    <span className={`iv-dir ${dir}`}>{MOVE_LABEL[m.kind] || m.kind}</span>{' '}
                    {it ? <button type="button" className="iv-link" onClick={() => ui.drawer(it.id)}>{it.tag} {it.name}</button>
                      : c ? <button type="button" className="iv-link" onClick={() => ui.cons(c.id)}>{Number(m.qty)} {c.unit} {c.name}</button> : 'Deleted item'}
                    {m.site_id && <> · {data.siteMap.get(m.site_id)?.site_name || 'site'}</>}
                  </b>
                  <small>
                    {fmtTime(m.created_at)}
                    {m.member_id && m.member_id !== m.by_id ? ` · ${name(m.member_id) || ''}` : ''}
                    {m.by_id ? ` · logged by ${name(m.by_id) || ''}` : ''}
                    {m.condition && m.condition !== 'ok' ? ` · ${m.condition}` : ''}
                    {m.note ? ` · "${m.note}"` : ''}
                  </small>
                </div>
                {m.photo_url && <a href={m.photo_url} target="_blank" rel="noreferrer"><img src={m.photo_url} alt="" className="iv-thumb" /></a>}
              </div>
            )
          })}
          <p className="iv-mut" style={{ padding: '10px 16px' }}>Latest {data.moves.length} movements. Use Reports for longer periods.</p>
        </div>
      )}
    </>
  )
}

// ── Stock take ──────────────────────────────────────────────
export function StockTake({ data, memberId, onChanged }) {
  const [counting, setCounting] = useState(false)
  const [found, setFound] = useState(new Set())
  const [counts, setCounts] = useState({})
  const [markLost, setMarkLost] = useState(false)
  const [note, setNote] = useState('')
  const [scan, setScan] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [history, setHistory] = useState(null)

  useEffect(() => {
    supabase.from('inv_stocktakes').select('*').order('done_on', { ascending: false }).limit(12)
      .then(({ data: rows }) => setHistory(rows || []))
  }, [counting])

  const expected = data.items.filter(i => i.status === 'store')
  const missing = expected.filter(i => !found.has(i.id))
  const toggle = id => setFound(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })

  function onScan(tag) {
    const it = data.items.find(i => i.tag === tag)
    const c = !it && data.consumables.find(x => x.code && x.code.toUpperCase() === tag)
    if (c) return toast(`${c.name}: type how many you counted under Consumables count below`, { tone: 'warn' })
    if (!it) return toast(`No item ${tag}`, { tone: 'err' })
    if (it.status !== 'store') toast(`${tag} is recorded as ${ITEM_STATUS[it.status]?.label.toLowerCase()} — check its record`, { tone: 'warn' })
    else { setFound(p => new Set(p).add(it.id)); toast(`${tag} found`, { ms: 1200 }) }
  }

  async function save() {
    setBusy(true); setError(null)
    try {
      await saveStockTake({ found: [...found], missing: missing.map(i => i.id), counts, consumables: data.consumables, note, markLost, byId: memberId })
      toast('Stock take saved')
      setCounting(false); setFound(new Set()); setCounts({}); setNote(''); setMarkLost(false)
      onChanged()
    } catch (err) { setError(err.message) }
    setBusy(false)
  }

  if (!counting) {
    return (
      <div className="iv-care">
        <div className="iv-care-top">
          <p className="iv-mut" style={{ margin: 0 }}>Walk the store, tick or scan every item you see, and count consumables. Anything not found is listed.</p>
          <Button variant="primary" icon={ClipboardCheck} onClick={() => setCounting(true)}>Start stock take</Button>
        </div>
        <Card title="Past stock takes">
          {history === null ? <LoadingState rows={3} /> : history.length === 0 ? <EmptyState icon={ClipboardCheck} title="No stock take yet" /> : (
            <div className="x-table-wrap">
              <table className="x-dt iv-dt">
                <thead><tr><th>Date</th><th>By</th><th className="x-num">Found</th><th className="x-num">Missing</th><th className="iv-hide-sm">Note</th></tr></thead>
                <tbody>{history.map(h => (
                  <tr key={h.id}>
                    <td>{fmtDate(h.done_on, true)}</td>
                    <td>{data.members.find(m => m.id === h.by_id)?.full_name || '—'}</td>
                    <td className="x-num">{h.found?.length || 0}</td>
                    <td className="x-num" title={(h.missing || []).map(id => data.items.find(i => i.id === id)?.tag).filter(Boolean).join(', ')}>
                      {h.missing?.length ? <StatusBadge tone="danger">{h.missing.length}</StatusBadge> : 0}
                    </td>
                    <td className="iv-hide-sm">{h.note || ''}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    )
  }

  return (
    <div className="iv-care">
      <div className="iv-care-top">
        <b>{found.size} of {expected.length} found</b>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button icon={QrCode} onClick={() => setScan(true)}>Scan labels</Button>
          <Button onClick={() => setFound(new Set(expected.map(i => i.id)))}>Tick all</Button>
          <Button onClick={() => setCounting(false)}>Cancel</Button>
        </div>
      </div>
      <div className="iv-st">
        <Card title="Equipment in store">
          <div className="iv-picklist tall">
            {expected.map(i => (
              <label key={i.id} className={`iv-check${found.has(i.id) ? ' ok' : ''}`}>
                <input type="checkbox" checked={found.has(i.id)} onChange={() => toggle(i.id)} />
                <b>{i.tag}</b> {i.name} <small>{i.store_spot || catLabel(i.category)}</small>
              </label>
            ))}
            {expected.length === 0 && <p className="iv-mut">No items recorded as in store.</p>}
          </div>
        </Card>
        <Card title="Consumables count">
          <div className="iv-counts">
            {data.consumables.map(c => (
              <label key={c.id}>
                <span>{c.name}<small>{catLabel(c.category)} · system {Number(c.qty)} {c.unit}</small></span>
                <input className="x-control" type="number" min="0" step="any" placeholder={String(Number(c.qty))} value={counts[c.id] ?? ''} onChange={e => setCounts(p => ({ ...p, [c.id]: e.target.value }))} />
              </label>
            ))}
            {data.consumables.length === 0 && <p className="iv-mut">No consumables.</p>}
          </div>
          <p className="iv-mut" style={{ padding: '0 16px 12px' }}>Leave empty if the count matches. Differences are saved as adjustments.</p>
        </Card>
      </div>
      <Card padded>
        {missing.length > 0 && <p style={{ margin: '0 0 8px' }}><b>Not found ({missing.length}):</b> {missing.map(i => i.tag).join(', ')}</p>}
        {missing.length > 0 && <label className="iv-check"><input type="checkbox" checked={markLost} onChange={e => setMarkLost(e.target.checked)} /> Mark items not found as lost</label>}
        <Field label="Note"><input className="x-control" value={note} onChange={e => setNote(e.target.value)} /></Field>
        <div className="iv-savebar">
          {error && <span className="iv-ferr">{error}</span>}
          <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save stock take'}</Button>
        </div>
      </Card>
      {scan && <QrScanner keepOpen title="Scan store items" onResult={onScan} onClose={() => setScan(false)} />}
    </div>
  )
}

// ── Reports ─────────────────────────────────────────────────
const OPEN_KINDS = ['out', 'issue']
const CLOSE_KINDS = ['in', 'return', 'lost', 'repair_out']

export function Reports({ data }) {
  const [days, setDays] = useState('90')
  const [loaded, setLoaded] = useState({ from: null, moves: [], logs: [] })
  const [nowMs] = useState(() => Date.now())
  const today = todayIso()
  const from = addDays(today, -Number(days))
  const ready = loaded.from === from
  const moves = ready ? loaded.moves : null
  const logs = ready ? loaded.logs : null

  useEffect(() => {
    let alive = true
    Promise.all([
      supabase.from('inv_moves').select('*').gte('created_at', `${from}T00:00:00`).order('created_at').limit(10000),
      supabase.from('inv_service_logs').select('*').gte('done_on', from).limit(5000),
    ]).then(([m, l]) => { if (alive) setLoaded({ from, moves: m.data || [], logs: l.data || [] }) })
    return () => { alive = false }
  }, [from])

  const report = useMemo(() => {
    if (!moves || !logs) return null
    const start = new Date(`${from}T00:00:00`).getTime()
    const now = nowMs
    const span = (now - start) / 86400000
    const usage = data.items.filter(i => i.status !== 'retired').map(i => {
      const list = moves.filter(m => m.item_id === i.id && [...OPEN_KINDS, ...CLOSE_KINDS].includes(m.kind))
      let open = null, ms = 0
      const sites = new Set()
      list.forEach((m, idx) => {
        const t = new Date(m.created_at).getTime()
        if (OPEN_KINDS.includes(m.kind)) { if (open == null) open = t; if (m.site_id) sites.add(m.site_id) }
        else { if (open == null && idx === 0) open = start; if (open != null) { ms += t - open; open = null } }
      })
      if (open != null) ms += now - open
      else if (!list.length && (i.status === 'site' || i.status === 'issued')) {
        ms += now - Math.max(start, new Date(i.out_since || from).getTime())
        if (i.site_id) sites.add(i.site_id)
      }
      const d = ms / 86400000
      const cost = logs.filter(l => l.item_id === i.id).reduce((s, l) => s + Number(l.cost || 0), 0)
      return { i, days: Math.round(d * 10) / 10, pct: Math.min(1, d / span), sites: sites.size, cost }
    }).sort((a, b) => b.days - a.days)

    const consBySite = new Map()
    moves.filter(m => USED_KINDS.includes(m.kind) && m.consumable_id).forEach(m => {
      const c = data.consumables.find(x => x.id === m.consumable_id)
      const key = `${m.site_id || 'none'}|${m.consumable_id}`
      const cur = consBySite.get(key) || { site: m.site_id ? data.siteMap.get(m.site_id)?.site_name || 'Site' : 'No site', name: c?.name || 'Deleted', unit: c?.unit || '', qty: 0, cost: 0 }
      cur.qty += Number(m.qty); cur.cost += Number(m.qty) * Number(c?.unit_cost || 0)
      consBySite.set(key, cur)
    })
    const consRows = [...consBySite.values()].sort((a, b) => a.site.localeCompare(b.site) || b.cost - a.cost)
    const totalCons = consRows.reduce((s, r) => s + r.cost, 0)
    const totalService = logs.reduce((s, l) => s + Number(l.cost || 0), 0)
    return { usage, consRows, totalCons, totalService, idle: usage.filter(u => u.days === 0 && u.i.status === 'store') }
  }, [moves, logs, data, from, nowMs])

  async function exportExcel() {
    if (!report) return
    const { default: ExcelJS } = await import('exceljs')
    const wb = new ExcelJS.Workbook()
    const head = ws => { ws.getRow(1).font = { bold: true }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F7' } } }
    const u = wb.addWorksheet('Equipment usage')
    u.columns = [{ header: 'Tag', key: 'tag', width: 10 }, { header: 'Item', key: 'name', width: 30 }, { header: 'Category', key: 'cat', width: 20 },
      { header: 'Days out', key: 'days', width: 10 }, { header: 'Use %', key: 'pct', width: 8 }, { header: 'Sites', key: 'sites', width: 7 }, { header: 'Service & repair RM', key: 'cost', width: 18 }, { header: 'Status now', key: 'st', width: 12 }]
    report.usage.forEach(r => u.addRow({ tag: r.i.tag, name: r.i.name, cat: catLabel(r.i.category), days: r.days, pct: Math.round(r.pct * 100), sites: r.sites, cost: r.cost, st: ITEM_STATUS[r.i.status]?.label }))
    head(u)
    const c = wb.addWorksheet('Consumables by site')
    c.columns = [{ header: 'Site', key: 'site', width: 32 }, { header: 'Consumable', key: 'name', width: 30 }, { header: 'Qty', key: 'qty', width: 8 }, { header: 'Unit', key: 'unit', width: 8 }, { header: 'Cost RM', key: 'cost', width: 12 }]
    report.consRows.forEach(r => c.addRow({ ...r, cost: Math.round(r.cost * 100) / 100 }))
    head(c)
    const s = wb.addWorksheet('Service & repair')
    s.columns = [{ header: 'Date', key: 'd', width: 12 }, { header: 'Tag', key: 'tag', width: 10 }, { header: 'Item', key: 'name', width: 28 }, { header: 'Type', key: 'k', width: 12 }, { header: 'Work', key: 't', width: 32 }, { header: 'Vendor', key: 'v', width: 20 }, { header: 'Cost RM', key: 'c', width: 10 }]
    logs.forEach(l => { const it = data.items.find(i => i.id === l.item_id); s.addRow({ d: l.done_on, tag: it?.tag, name: it?.name, k: l.kind, t: l.title, v: l.vendor, c: Number(l.cost || 0) }) })
    head(s)
    const r = wb.addWorksheet('Register')
    r.columns = [{ header: 'Tag', key: 'tag', width: 10 }, { header: 'Item', key: 'name', width: 28 }, { header: 'Category', key: 'cat', width: 18 }, { header: 'Brand', key: 'brand', width: 14 }, { header: 'Model', key: 'model', width: 14 },
      { header: 'Serial', key: 'sn', width: 16 }, { header: 'Status', key: 'st', width: 12 }, { header: 'Where', key: 'w', width: 26 }, { header: 'Condition', key: 'cd', width: 12 }, { header: 'Registered to Xradar', key: 'pd', width: 14 }, { header: 'Cost RM', key: 'pp', width: 10 }]
    data.items.forEach(i => r.addRow({ tag: i.tag, name: i.name, cat: catLabel(i.category), brand: i.brand, model: i.model, sn: i.serial_no, st: ITEM_STATUS[i.status]?.label,
      w: i.status === 'site' ? data.siteMap.get(i.site_id)?.site_name : i.store_spot, cd: i.condition, pd: i.registered_on, pp: i.purchase_price != null ? Number(i.purchase_price) : null }))
    head(r)
    const buf = await wb.xlsx.writeBuffer()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    a.download = `Inventory report ${from} to ${today}.xlsx`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  return (
    <div className="iv-care">
      <div className="iv-care-top">
        <Select value={days} onChange={setDays} options={[{ value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: '180', label: 'Last 6 months' }, { value: '365', label: 'Last 12 months' }]} />
        <Button icon={Download} disabled={!report} onClick={exportExcel}>Export to Excel</Button>
      </div>
      {!report ? <Card><LoadingState rows={6} /></Card> : (
        <>
          <div className="iv-kpis">
            <div><small>Service &amp; repair spend</small><b>{rm(Math.round(report.totalService))}</b></div>
            <div><small>Consumables used</small><b>{rm(Math.round(report.totalCons))}</b></div>
            <div><small>Busiest item</small><b>{report.usage[0]?.days ? `${report.usage[0].i.tag} · ${report.usage[0].days} d` : '—'}</b></div>
            <div><small>Idle the whole period</small><b>{report.idle.length} items</b></div>
          </div>
          <div className="iv-rep">
            <Card title="Equipment use" action={<span className="iv-mut">days out of store</span>}>
              <div className="iv-use">
                {report.usage.slice(0, 15).map(r => (
                  <div key={r.i.id} className="iv-use-row" title={`${r.i.tag} ${r.i.name}: ${r.days} days, ${r.sites} site(s), ${rm(r.cost)} service`}>
                    <span><b>{r.i.tag}</b> {r.i.name}</span>
                    <div className="iv-bar w"><i style={{ width: `${r.pct * 100}%`, background: 'var(--x-info)' }} /></div>
                    <em>{r.days} d</em>
                  </div>
                ))}
                {report.usage.length === 0 && <p className="iv-mut">No equipment yet.</p>}
              </div>
            </Card>
            <Card title="Consumables by site" action={<span className="iv-mut">{rm(Math.round(report.totalCons))}</span>}>
              {report.consRows.length === 0 ? <p className="iv-mut" style={{ padding: 16 }}>Nothing used in this period.</p> : (
                <div className="x-table-wrap"><table className="x-dt iv-dt">
                  <thead><tr><th>Site</th><th>Item</th><th className="x-num">Qty</th><th className="x-num">Cost</th></tr></thead>
                  <tbody>{report.consRows.slice(0, 40).map((r, i) => <tr key={i}><td>{r.site}</td><td>{r.name}</td><td className="x-num">{r.qty} {r.unit}</td><td className="x-num">{rm(Math.round(r.cost * 100) / 100)}</td></tr>)}</tbody>
                </table></div>
              )}
            </Card>
          </div>
          {report.idle.length > 0 && (
            <Card title="Not used in this period" action={<span className="iv-mut">stayed in store — sell, lend or retire?</span>} padded>
              <div className="iv-idle">{report.idle.map(r => <span key={r.i.id}><b>{r.i.tag}</b> {r.i.name}</span>)}</div>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
