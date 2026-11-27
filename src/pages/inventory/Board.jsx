import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownLeft, ChevronDown, ChevronRight, Plus, User, Warehouse, Wrench, AlertOctagon, Building2 } from 'lucide-react'
import { FilterBar, SearchInput, Select } from '../../components/ui'
import { addDays, catLabel, catOptions, fmtDate, isOut, isOverdue, planState, todayIso } from './invModel'

// Layout B — one column per place: Store, each site, people, repair, lost.
// Drag a card to another column to move it (opens the matching dialog to confirm).
export default function Board({ data, ui }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [problems, setProblems] = useState(false)
  const [openKits, setOpenKits] = useState({})
  const [dragId, setDragId] = useState(null)
  const [over, setOver] = useState(null)
  const today = todayIso()

  // Flags per item: overdue return, service due, open fault, next booking
  const flags = useMemo(() => {
    const m = new Map()
    for (const i of data.items) {
      const f = { late: isOverdue(i, today) }
      const states = data.plans.filter(p => p.item_id === i.id).map(p => planState(p, i, today).state)
      f.service = states.includes('overdue') ? 'overdue' : states.includes('soon') ? 'soon' : null
      f.fault = data.logs.some(l => l.item_id === i.id && l.status === 'open')
      f.booking = data.bookings.filter(b => b.item_id === i.id && b.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null
      f.problem = f.late || !!f.service || f.fault
      m.set(i.id, f)
    }
    return m
  }, [data, today])

  const shown = data.items.filter(i => i.status !== 'retired'
    && (!cat || catLabel(i.category) === cat)
    && (!problems || flags.get(i.id)?.problem)
    && (!q || `${i.tag} ${i.name} ${i.serial_no || ''} ${i.brand || ''}`.toLowerCase().includes(q.toLowerCase())))

  const member = id => data.members.find(m => m.id === id)
  const firstName = id => { const m = member(id); return m ? (m.short_name || m.full_name.split(' ')[0]) : '—' }

  // Site columns: every site with something out, then ongoing sites (drop targets), then upcoming sites with bookings
  const siteLanes = useMemo(() => {
    const ids = new Set(shown.filter(i => i.status === 'site').map(i => i.site_id))
    data.activeSites.filter(s => s.site_status === 'ongoing').forEach(s => ids.add(s.id))
    data.bookings.filter(b => b.site_id && b.start_date <= addDays(today, 14)).forEach(b => ids.add(b.site_id))
    return [...ids].map(id => data.siteMap.get(id)).filter(Boolean)
      .sort((a, b) => (b.site_status === 'ongoing') - (a.site_status === 'ongoing') || String(a.scheduled_date).localeCompare(String(b.scheduled_date)))
  }, [shown, data, today])

  const store = shown.filter(i => i.status === 'store')
  const issued = shown.filter(i => i.status === 'issued')
  const repair = shown.filter(i => i.status === 'repair')
  const lost = shown.filter(i => i.status === 'lost')

  function drop(target) {
    const item = data.items.find(i => i.id === dragId)
    setDragId(null); setOver(null)
    if (!item) return
    if (target.type === 'site') {
      if (item.status === 'site' && item.site_id === target.siteId) return
      if (['repair', 'lost'].includes(item.status)) return ui.warn(`${item.tag} is ${item.status === 'repair' ? 'at repair' : 'lost'} — bring it back to store first`)
      return ui.move({ mode: 'out', itemIds: [item.id], siteId: target.siteId })
    }
    if (target.type === 'person') {
      if (['repair', 'lost'].includes(item.status)) return ui.warn(`${item.tag} is not available`)
      return ui.move({ mode: 'out', itemIds: [item.id], person: true })
    }
    if (target.type === 'store') {
      if (isOut(item)) return ui.move({ mode: 'in', itemIds: [item.id] })
      if (item.status === 'repair' || item.status === 'lost') return ui.drawer(item.id)
      return
    }
    if (target.type === 'repair' && item.status !== 'repair') return ui.form({ type: 'fault', item, toRepair: true })
  }

  const laneProps = key => ({
    onDragOver: e => { if (dragId) { e.preventDefault(); setOver(key.id) } },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => (o === key.id ? null : o)) },
    onDrop: e => { e.preventDefault(); drop(key) },
  })

  const card = i => {
    const f = flags.get(i.id) || {}
    const sub = i.status === 'site' ? `${firstName(i.holder_id)} · since ${fmtDate(i.out_since)}`
      : i.status === 'issued' ? `since ${fmtDate(i.out_since)}`
        : i.status === 'repair' ? (data.logs.find(l => l.item_id === i.id && l.status === 'open')?.title || 'At repair')
          : i.store_spot || ''
    return (
      <button key={i.id} type="button" draggable onDragStart={e => { setDragId(i.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', i.tag) }}
        onDragEnd={() => { setDragId(null); setOver(null) }} onClick={() => ui.drawer(i.id)}
        className={`iv-it${f.late || f.service === 'overdue' || f.fault ? ' bad' : f.service === 'soon' ? ' warn' : ''}${dragId === i.id ? ' drag' : ''}`}>
        <span className="iv-it-t"><b>{i.name}</b><code>{i.tag}</code></span>
        <span className="iv-it-m">
          <span className="iv-it-sub">{sub}</span>
          {f.late && <em className="x-badge x-tone-danger">Due {fmtDate(i.due_back)}</em>}
          {!f.late && f.fault && <em className="x-badge x-tone-danger">Fault</em>}
          {!f.late && !f.fault && f.service === 'overdue' && <em className="x-badge x-tone-danger">Service overdue</em>}
          {!f.late && !f.fault && f.service === 'soon' && <em className="x-badge x-tone-warning">Service soon</em>}
          {!f.late && !f.fault && !f.service && f.booking && i.status === 'store' && <em className="x-badge x-tone-info">Booked {fmtDate(f.booking.start_date)}</em>}
        </span>
      </button>
    )
  }

  // Store: kits first (collapsed), then loose items
  const storeKits = data.kits.map(k => ({ k, items: store.filter(i => i.kit_id === k.id) })).filter(g => g.items.length)
  const loose = store.filter(i => !i.kit_id || !storeKits.some(g => g.k.id === i.kit_id))

  const people = groupBy(issued, i => i.holder_id)

  return (
    <div className="iv-board-wrap">
      <FilterBar>
        <SearchInput value={q} onChange={setQ} placeholder="Search tag, name, serial…" />
        <Select value={cat} onChange={setCat} active={!!cat} options={[{ value: '', label: 'All categories' }, ...catOptions()]} />
        <button type="button" className={`iv-chipbtn${problems ? ' on' : ''}`} onClick={() => setProblems(p => !p)}>Needs attention</button>
        <span className="iv-hint-inline">Drag a card to another column to move it</span>
      </FilterBar>

      <div className="iv-board">
        <section {...laneProps({ id: 'store', type: 'store' })} className={`iv-lane store ${over === 'store' ? 'over' : ''}`}>
          <header><Warehouse size={16} /><b>Store</b><i>{store.length}</i></header>
          {storeKits.map(({ k, items }) => (
            <div key={k.id} className="iv-kitcard">
              <button type="button" className="iv-kit-h" onClick={() => setOpenKits(p => ({ ...p, [k.id]: !p[k.id] }))}>
                {openKits[k.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span className="iv-kit">KIT</span><b>{k.name}</b><small>{items.length}/{data.items.filter(i => i.kit_id === k.id).length} in store</small>
              </button>
              {openKits[k.id] && <div className="iv-kit-b">{items.map(card)}</div>}
              <div className="iv-kit-f">
                <button type="button" onClick={() => ui.move({ mode: 'out', itemIds: items.map(i => i.id) })}>Check out whole kit</button>
                <button type="button" onClick={() => ui.form({ type: 'kit', kit: k })}>Edit kit</button>
              </div>
            </div>
          ))}
          {loose.map(card)}
          {store.length === 0 && <p className="iv-empty">Nothing in store{q || cat || problems ? ' matches' : ''}.</p>}
        </section>

        {siteLanes.map(s => {
          const items = shown.filter(i => i.status === 'site' && i.site_id === s.id)
          const booked = data.bookings.filter(b => b.site_id === s.id)
          const pic = (s.site_assignments || []).find(a => String(a.assignment_role).toLowerCase() === 'pic')?.member_id
          return (
            <section key={s.id} {...laneProps({ id: s.id, type: 'site', siteId: s.id })} className={`iv-lane ${over === s.id ? 'over' : ''}`}>
              <header>
                <Building2 size={16} />
                <Link to={`/sites/${s.id}`} className="iv-lane-name" title={s.site_name}>{s.site_name}</Link>
                <i>{items.length}</i>
              </header>
              <p className="iv-lane-sub">{s.site_status === 'ongoing' ? 'Ongoing' : 'Starts'} · {fmtDate(s.scheduled_date)}{s.end_date && s.end_date !== s.scheduled_date ? ` – ${fmtDate(s.end_date)}` : ''}{pic ? ` · PIC ${firstName(pic)}` : ''}</p>
              {items.map(card)}
              {booked.length > 0 && (
                <div className="iv-booked">
                  <small>Booked for this site</small>
                  {booked.map(b => { const it = data.items.find(i => i.id === b.item_id); return it ? <button key={b.id} type="button" onClick={() => ui.drawer(it.id)}><code>{it.tag}</code> {it.name} <em>{fmtDate(b.start_date)}</em></button> : null })}
                </div>
              )}
              <div className="iv-lane-acts">
                <button type="button" onClick={() => ui.move({ mode: 'out', siteId: s.id, itemIds: booked.map(b => b.item_id).filter(id => data.items.find(i => i.id === id)?.status === 'store') })}><Plus size={13} /> Send items</button>
                {items.length > 0 && <button type="button" onClick={() => ui.move({ mode: 'in', itemIds: items.map(i => i.id) })}><ArrowDownLeft size={13} /> Return all</button>}
              </div>
            </section>
          )
        })}

        <section {...laneProps({ id: 'people', type: 'person' })} className={`iv-lane people ${over === 'people' ? 'over' : ''}`}>
          <header><User size={16} /><b>With people</b><i>{issued.length}</i></header>
          <p className="iv-lane-sub">PPE, tablets and tools issued to a person</p>
          {[...people.entries()].map(([id, items]) => (
            <div key={id} className="iv-person">
              <small>{member(id)?.full_name || 'Unknown'}</small>
              {items.map(card)}
            </div>
          ))}
          {issued.length === 0 && <p className="iv-empty">Nothing issued.</p>}
        </section>

        <section {...laneProps({ id: 'repair', type: 'repair' })} className={`iv-lane shop ${over === 'repair' ? 'over' : ''}`}>
          <header><Wrench size={16} /><b>Repair</b><i>{repair.length}</i></header>
          {repair.map(card)}
          {repair.length === 0 && <p className="iv-empty">Nothing at repair.</p>}
        </section>

        {lost.length > 0 && (
          <section className="iv-lane lost">
            <header><AlertOctagon size={16} /><b>Lost</b><i>{lost.length}</i></header>
            {lost.map(card)}
          </section>
        )}
      </div>
    </div>
  )
}

function groupBy(list, key) {
  const m = new Map()
  list.forEach(x => { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x) })
  return m
}
