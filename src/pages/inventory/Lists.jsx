import { useMemo, useState } from 'react'
import { Boxes, ChevronRight, Minus, Pencil, Plus, QrCode, SlidersHorizontal } from 'lucide-react'
import { Button, EmptyState, FilterBar, SearchInput, Select, StatusBadge } from '../../components/ui'
import { Thumb } from './Board'
import {
  ITEM_STATUS, USED_KINDS, catLabel, catOptions, consOutOf, fmtDate, isLow, isOverdue, lateText, planState, rm, todayIso,
} from './invModel'

const PAGE = 60

// Equipment register — every item as a table; click a row for the detail panel
// phone: cards instead of the table, search + status only
export function Register({ data, ui, init, phone }) {
  const [q, setQ] = useState(init?.q || '')
  const [cat, setCat] = useState('')
  const [status, setStatus] = useState(init?.status || 'active')
  const [site, setSite] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [sel, setSel] = useState(new Set())
  const today = todayIso()

  const nextDue = useMemo(() => {
    const m = new Map()
    data.plans.forEach(p => {
      const item = data.items.find(i => i.id === p.item_id)
      const st = planState(p, item, today)
      const cur = m.get(p.item_id)
      if (!cur || (p.next_due && (!cur.p.next_due || p.next_due < cur.p.next_due))) m.set(p.item_id, { p, st })
    })
    return m
  }, [data, today])

  const rows = data.items.filter(i =>
    (status === 'active' ? i.status !== 'retired' : status === 'all' || i.status === status)
    && (!cat || catLabel(i.category) === cat) && (!site || i.site_id === site)
    && (!q || `${i.tag} ${i.name} ${i.serial_no || ''} ${i.brand || ''} ${i.model || ''} ${i.store_spot || ''} ${i.notes || ''}`.toLowerCase().includes(q.toLowerCase())))
  const sitesInUse = [...new Set(data.items.map(i => i.site_id).filter(Boolean))].map(id => data.siteMap.get(id)).filter(Boolean)
  const member = id => data.members.find(m => m.id === id)?.full_name
  const allSel = rows.length > 0 && rows.every(r => sel.has(r.id))
  const toggle = id => setSel(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })

  return (
    <>
      <FilterBar>
        <SearchInput value={q} onChange={setQ} placeholder={phone ? 'Search name, tag or serial…' : 'Search Product ID, description, serial, location…'} />
        {!phone && <Select value={cat} onChange={setCat} active={!!cat} options={[{ value: '', label: 'All categories' }, ...catOptions()]} />}
        <Select value={status} onChange={setStatus} active={status !== 'active'} options={[{ value: 'active', label: 'In use (not retired)' }, { value: 'all', label: 'Everything' }, ...Object.entries(ITEM_STATUS).map(([k, v]) => ({ value: k, label: v.label }))]} />
        {!phone && sitesInUse.length > 0 && <Select value={site} onChange={setSite} active={!!site} options={[{ value: '', label: 'Any location' }, ...sitesInUse.map(s => ({ value: s.id, label: s.site_name }))]} />}
        {!phone && sel.size > 0 && <Button size="sm" icon={QrCode} onClick={() => ui.labels(data.items.filter(i => sel.has(i.id)))}>Labels ({sel.size})</Button>}
      </FilterBar>
      {rows.length === 0 ? (
        <EmptyState icon={Boxes} title={data.items.length ? 'Nothing matches' : 'No equipment yet'}
          actions={!data.items.length && !phone && <Button variant="primary" icon={Plus} onClick={() => ui.form({ type: 'item' })}>Add equipment</Button>}>
          {data.items.length ? 'Try another search or filter.' : 'Add your machines, scanners, vehicles and PPE to start tracking them.'}
        </EmptyState>
      ) : phone ? (
        <div className="iv-plist">
          {rows.slice(0, limit).map(i => {
            const late = isOverdue(i, today)
            const where = i.status === 'site' ? `${data.siteMap.get(i.site_id)?.site_name || 'Site'}${i.holder_id ? ` · ${member(i.holder_id)}` : ''}`
              : i.status === 'issued' ? `With ${member(i.holder_id) || '—'}`
                : i.status === 'store' ? `In store${i.store_spot ? ` · ${i.store_spot}` : ''}` : ITEM_STATUS[i.status]?.label || i.status
            return (
              <button key={i.id} type="button" className="iv-pcard" onClick={() => ui.drawer(i.id)}>
                <Thumb src={i.photo_url} category={i.category} />
                <span className="iv-pcard-t">
                  <code>{i.tag}</code>
                  <b>{i.name}</b>
                  <em className={`iv-pwhere ${late ? 'repair' : i.status}`}>{late ? `${lateText(i, today)} · ${where}` : where}</em>
                </span>
                <ChevronRight size={16} className="iv-pcard-go" />
              </button>
            )
          })}
          {rows.length > limit && <Button onClick={() => setLimit(l => l + PAGE)}>Show more ({rows.length - limit})</Button>}
        </div>
      ) : (
        <div className="x-table-wrap">
          <table className="x-dt iv-dt">
            <thead><tr>
              <th style={{ width: 34 }}><input type="checkbox" aria-label="Select all" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(rows.map(r => r.id)))} /></th>
              <th>Item</th><th>Status</th><th>Where</th><th className="iv-hide-sm">Next service / expiry</th><th className="iv-hide-sm">Category</th><th className="iv-hide-md">Condition</th>
            </tr></thead>
            <tbody>
              {rows.slice(0, limit).map(i => {
                const nd = nextDue.get(i.id)
                return (
                  <tr key={i.id} className="x-click" onClick={() => ui.drawer(i.id)}>
                    <td onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${i.tag}`} checked={sel.has(i.id)} onChange={() => toggle(i.id)} /></td>
                    <td><div className="ivb-cell"><Thumb src={i.photo_url} category={i.category} size="sm" /><div><span className="x-t">{i.name}</span><span className="x-m">{i.tag}{i.serial_no ? ` · SN ${i.serial_no}` : ''}</span></div></div></td>
                    <td>{isOverdue(i, today) ? <StatusBadge tone="danger">{lateText(i, today)}</StatusBadge> : <StatusBadge map={ITEM_STATUS} value={i.status} />}</td>
                    <td><span className="x-t">{i.status === 'site' ? data.siteMap.get(i.site_id)?.site_name || 'Site' : i.status === 'issued' ? member(i.holder_id) : i.status === 'store' ? (i.store_spot || 'Store') : '—'}</span>
                      {(i.status === 'site') && <span className="x-m">{member(i.holder_id)}{i.out_since ? ` · since ${fmtDate(i.out_since)}` : ''}</span>}</td>
                    <td className="iv-hide-sm">{nd ? <span className={`iv-due ${nd.st.state}`}>{nd.p.title} · {fmtDate(nd.p.next_due)}<small>{nd.st.text}</small></span> : <span className="iv-mut">—</span>}</td>
                    <td className="iv-hide-sm">{catLabel(i.category)}</td>
                    <td className={`iv-hide-md iv-cond${i.condition === 'Needs repair' ? ' bad' : ''}`}>{i.condition || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {rows.length > limit && <div className="x-pager"><span>Showing {limit} of {rows.length}</span><span className="x-sp" /><Button size="sm" onClick={() => setLimit(l => l + PAGE)}>Show more</Button></div>}
        </div>
      )}
    </>
  )
}

// Consumables — stock with reorder bar and use / restock / adjust
export function Consumables({ data, ui, phone }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  // Sorted by ID (code) like the equipment register; items without a code go last
  const rows = data.consumables
    .filter(c => (!cat || catLabel(c.category) === cat) && (!lowOnly || isLow(c)) && (!q || `${c.code || ''} ${c.name}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (!a.code) - (!b.code) || String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' }) || a.name.localeCompare(b.name))

  // Used per site over the loaded log (last 300 movements)
  const usedBySite = useMemo(() => {
    const m = new Map()
    data.moves.filter(x => USED_KINDS.includes(x.kind) && x.consumable_id).forEach(x => {
      const c = data.consumables.find(y => y.id === x.consumable_id)
      const key = x.site_id || 'none'
      const cur = m.get(key) || { qty: 0, cost: 0, lines: 0 }
      cur.lines++; cur.cost += Number(x.qty) * Number(c?.unit_cost || 0)
      m.set(key, cur)
    })
    return [...m.entries()].map(([id, v]) => ({ id, name: id === 'none' ? 'No site / office' : data.siteMap.get(id)?.site_name || 'Site', ...v })).sort((a, b) => b.cost - a.cost).slice(0, 8)
  }, [data])

  return (
    <div className="iv-cons">
      <div>
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Search Product ID, description…" />
          {!phone && <Select value={cat} onChange={setCat} active={!!cat} options={[{ value: '', label: 'All categories' }, ...catOptions()]} />}
          <button type="button" className={`iv-chipbtn${lowOnly ? ' on' : ''}`} onClick={() => setLowOnly(v => !v)}>Low stock only</button>
          {!phone && rows.some(c => c.code) && <Button size="sm" icon={QrCode} title="QR labels for the consumables listed (those with a Product ID)" onClick={() => ui.consLabels(rows)}>Labels ({rows.filter(c => c.code).length})</Button>}
        </FilterBar>
        {rows.length === 0 ? (
          <EmptyState icon={Boxes} title={data.consumables.length ? 'Nothing matches' : 'No consumables yet'}
            actions={!data.consumables.length && !phone && <Button variant="primary" icon={Plus} onClick={() => ui.form({ type: 'consumable' })}>Add consumable</Button>}>
            {data.consumables.length ? 'Try another search.' : 'Core bits, blades, diamond wire, gloves, marking spray, fuel…'}
          </EmptyState>
        ) : phone ? (
          <div className="iv-plist">
            {rows.map(c => {
              const low = isLow(c)
              const pct = Math.min(1, Number(c.qty) / Math.max(1, Number(c.reorder_level || 0) * 2))
              const outQty = Math.round(consOutOf(data, c.id).reduce((s, o) => s + o.qty, 0) * 100) / 100
              return (
                <button key={c.id} type="button" className="iv-pcard" onClick={() => ui.cons(c.id)}>
                  <Thumb src={c.photo_url} category={c.category} />
                  <span className="iv-pcard-t">
                    {c.code && <code>{c.code}</code>}
                    <b>{c.name}</b>
                    <span className="iv-pstock"><b>{Number(c.qty)} {c.unit}</b>{low && <StatusBadge tone="danger">Low</StatusBadge>}{outQty > 0 && <small>+{outQty} on sites</small>}</span>
                    <span className="iv-bar"><i style={{ width: `${pct * 100}%`, background: low ? 'var(--x-danger)' : pct < 0.75 ? 'var(--x-warning)' : 'var(--x-success)' }} /></span>
                  </span>
                  <ChevronRight size={16} className="iv-pcard-go" />
                </button>
              )
            })}
          </div>
        ) : (
          <div className="x-table-wrap">
            <table className="x-dt iv-dt">
              <thead><tr><th>Item</th><th>In stock</th><th className="iv-hide-sm">Reorder at</th><th className="iv-hide-md x-num">Unit cost</th><th /></tr></thead>
              <tbody>
                {rows.map(c => {
                  const low = isLow(c)
                  const pct = Math.min(1, Number(c.qty) / Math.max(1, Number(c.reorder_level || 0) * 2))
                  const out = consOutOf(data, c.id)
                  const outQty = Math.round(out.reduce((s, o) => s + o.qty, 0) * 100) / 100
                  return (
                    <tr key={c.id} className="x-click" onClick={() => ui.cons(c.id)}>
                      <td><div className="ivb-cell"><Thumb src={c.photo_url} category={c.category} size="sm" /><div><span className="x-t">{c.name}</span><span className="x-m">{c.code ? `${c.code} · ` : ''}{catLabel(c.category)}{c.store_spot ? ` · ${c.store_spot}` : ''}{c.supplier ? ` · ${c.supplier}` : ''}</span></div></div></td>
                      <td>
                        <div className="iv-stock"><b>{Number(c.qty)} {c.unit}</b>{low && <StatusBadge tone="danger">Low</StatusBadge>}</div>
                        <div className="iv-bar"><i style={{ width: `${pct * 100}%`, background: low ? 'var(--x-danger)' : pct < 0.75 ? 'var(--x-warning)' : 'var(--x-success)' }} /></div>
                        {outQty > 0 && <small className="iv-mut" style={{ display: 'block', marginTop: 3 }} title={out.map(o => `${data.siteMap.get(o.site_id)?.site_name || 'Site'}: ${o.qty}`).join('\n')}>+{outQty} {c.unit} on {out.length} site{out.length === 1 ? '' : 's'}</small>}
                      </td>
                      <td className="iv-hide-sm">{Number(c.reorder_level)} {c.unit}</td>
                      <td className="iv-hide-md x-num">{rm(c.unit_cost)}</td>
                      <td className="iv-row-acts" onClick={e => e.stopPropagation()}>
                        <Button size="sm" icon={Minus} onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'used' })}>Use</Button>
                        <Button size="sm" icon={Plus} onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'restock' })}>Restock</Button>
                        <Button size="sm" iconOnly icon={SlidersHorizontal} title="Adjust count" aria-label="Adjust count" onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'adjust' })} />
                        <Button size="sm" iconOnly icon={Pencil} title="Edit" aria-label="Edit" onClick={() => ui.form({ type: 'consumable', consumable: c })} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {!phone && <aside className="iv-side">
        <h3>Cost used by site</h3>
        <p className="iv-mut">From recent movements, at unit cost</p>
        {usedBySite.length === 0 && <p className="iv-mut">Nothing used yet.</p>}
        {usedBySite.map(s => (
          <div key={s.id} className="iv-siterow"><span>{s.name}</span><b>{rm(Math.round(s.cost * 100) / 100)}</b></div>
        ))}
      </aside>}
    </div>
  )
}
