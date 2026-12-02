import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ArrowDownLeft, ArrowRight, Bell, Building2, CalendarClock, ChevronDown, HardHat, MapPin, Package, Plus,
  Radar, Truck, Wrench, Zap,
} from 'lucide-react'
import { FilterBar, SearchInput, Select } from '../../components/ui'
import {
  MOVE_LABEL, addDays, catLabel, catOptions, daysBetween, fmtDate, fmtTime, isLow, isOut, isOverdue, lateText, planState, todayIso,
} from './invModel'

// Board — one screen of what matters: Store, At sites, Repair, Maintenance due, Low stock,
// then recent activity, alerts and an overview donut. Cards show the item's photo (photo_url) as a thumbnail.
// Drag an equipment card onto Store, a site or Repair to move it (opens the matching dialog to confirm).
// phone: only the search, the At Sites list and a short "needs attention" list; no drag & drop.
export default function Board({ data, ui, phone }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [status, setStatus] = useState('')
  const [site, setSite] = useState('')
  const [sort, setSort] = useState('updated')
  const [openSites, setOpenSites] = useState(null)
  const [dragId, setDragId] = useState(null)
  const [over, setOver] = useState(null)
  const today = todayIso()

  const member = id => data.members.find(m => m.id === id)
  const firstName = id => { const m = member(id); return m ? (m.short_name || m.full_name.split(' ')[0]) : '' }
  const openFault = id => data.logs.find(l => l.item_id === id && l.status === 'open')

  // Due maintenance per item, worst first
  const duePlans = useMemo(() => {
    const byId = new Map(data.items.map(i => [i.id, i]))
    return data.plans
      .map(p => ({ p, item: byId.get(p.item_id) }))
      .filter(x => x.item && !['retired', 'lost'].includes(x.item.status) && x.p.active !== false)
      .map(x => ({ ...x, st: planState(x.p, x.item, today) }))
      .filter(x => x.st.state !== 'ok')
      .sort((a, b) => String(a.p.next_due || '9').localeCompare(String(b.p.next_due || '9')))
  }, [data, today])

  const problemOf = useMemo(() => {
    const m = new Map()
    duePlans.forEach(x => { if (!m.has(x.item.id) || x.st.state === 'overdue') m.set(x.item.id, x.st.state === 'overdue' ? 'bad' : 'warn') })
    data.items.forEach(i => { if (isOverdue(i, today) || openFault(i.id)) m.set(i.id, 'bad') })
    return m
  }, [data, duePlans, today]) // eslint-disable-line react-hooks/exhaustive-deps

  const qq = q.trim().toLowerCase()
  const matchItem = i => i.status !== 'retired'
    && (!cat || catLabel(i.category) === cat)
    && (!status || (status === 'attention' ? problemOf.has(i.id) : !problemOf.has(i.id)))
    && (!qq || `${i.tag} ${i.name} ${i.serial_no || ''} ${i.brand || ''} ${i.model || ''} ${firstName(i.holder_id)} ${data.siteMap.get(i.site_id)?.site_name || ''}`.toLowerCase().includes(qq))
  const sorter = (a, b) => sort === 'name' ? a.name.localeCompare(b.name)
    : sort === 'tag' ? String(a.tag || a.code || '').localeCompare(String(b.tag || b.code || ''), undefined, { numeric: true })
      : String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || ''))
  const items = data.items.filter(matchItem).sort(sorter)

  const atSites = items.filter(i => i.status === 'site' && (!site || i.site_id === site))
  const siteGroups = (() => {
    const m = new Map()
    const group = id => { if (!m.has(id)) m.set(id, { id, site: data.siteMap.get(id), items: [], cons: [] }); return m.get(id) }
    atSites.forEach(i => group(i.site_id).items.push(i))
    // Consumables still out on each site (taken out, not yet returned / settled)
    ;(data.consOut || []).forEach(o => {
      const c = data.consumables.find(x => x.id === o.consumable_id)
      if (!c || (site && o.site_id !== site) || (cat && catLabel(c.category) !== cat) || status === 'attention') return
      if (qq && !`${c.code || ''} ${c.name} ${data.siteMap.get(o.site_id)?.site_name || ''}`.toLowerCase().includes(qq)) return
      group(o.site_id).cons.push({ ...o, c })
    })
    const out = [...m.values()].map(g => ({ ...g, state: 'out' }))
      .sort((a, b) => (b.items.length + b.cons.length) - (a.items.length + a.cons.length))

    // Returns in the last 7 days, per site (what came back, when, by whom)
    const backBySite = new Map()
    const since = `${addDays(today, -7)}T00:00:00`
    data.moves.forEach(mv => {
      if (!mv.site_id || !['in', 'return', 'site_used'].includes(mv.kind) || String(mv.created_at) < since) return
      const g = backBySite.get(mv.site_id) || { at: mv.created_at, by: mv.by_id, rows: [] }
      g.rows.push(mv)
      backBySite.set(mv.site_id, g)
    })
    out.forEach(g => { g.back = backBySite.get(g.id) })

    const shown = id => (!site || id === site) && (!qq || String(data.siteMap.get(id)?.site_name || '').toLowerCase().includes(qq))
    const extra = []
    // Sites working today with nothing out yet — someone may have forgotten to check out
    if (!cat) data.activeSites.forEach(s => {
      if (m.has(s.id) || !worksToday(s, today) || !shown(s.id)) return
      extra.push({ id: s.id, site: s, items: [], cons: [], state: backBySite.has(s.id) ? 'back' : 'none', back: backBySite.get(s.id) })
    })
    // Everything came back from these sites
    if (!cat && status !== 'attention') backBySite.forEach((b, id) => {
      if (m.has(id) || extra.some(g => g.id === id) || !shown(id)) return
      extra.push({ id, site: data.siteMap.get(id), items: [], cons: [], state: 'back', back: b })
    })
    if (status === 'attention') return [...extra.filter(g => g.state === 'none'), ...out]
    return [...extra.filter(g => g.state === 'none'), ...out, ...extra.filter(g => g.state === 'back')]
  })()
  const openSet = openSites || new Set()
  const toggleSite = id => setOpenSites(() => { const n = new Set(openSet); n.has(id) ? n.delete(id) : n.add(id); return n })

  const repair = items.filter(i => i.status === 'repair')
  const maint = duePlans.filter(x => matchItem(x.item))
  const low = data.consumables.filter(c => isLow(c)
    && (!cat || catLabel(c.category) === cat)
    && (!qq || `${c.code || ''} ${c.name}`.toLowerCase().includes(qq)))
    .sort((a, b) => Number(a.qty) / Math.max(1, Number(a.reorder_level)) - Number(b.qty) / Math.max(1, Number(b.reorder_level)))

  const sitesInUse = [...new Set([...data.items.filter(i => i.status === 'site').map(i => i.site_id), ...(data.consOut || []).map(o => o.site_id),
    ...data.activeSites.filter(s => worksToday(s, today)).map(s => s.id)])].map(id => data.siteMap.get(id)).filter(Boolean)

  // ── drag & drop ─────────────────────────────────────────
  function drop(target) {
    const item = data.items.find(i => i.id === dragId)
    setDragId(null); setOver(null)
    if (!item) return
    if (target.type === 'site') {
      if (item.status === 'site' && item.site_id === target.siteId) return
      if (['repair', 'lost'].includes(item.status)) return ui.warn(`${item.tag} is ${item.status === 'repair' ? 'at repair' : 'lost'} — bring it back to store first`)
      return ui.move({ mode: 'out', itemIds: [item.id], siteId: target.siteId })
    }
    if (target.type === 'store') {
      if (isOut(item)) return ui.move({ mode: 'in', itemIds: [item.id] })
      if (item.status === 'repair' || item.status === 'lost') return ui.drawer(item.id)
      return
    }
    if (target.type === 'repair' && item.status !== 'repair') return ui.form({ type: 'fault', item, toRepair: true })
  }
  const dropZone = (id, target) => phone ? {} : ({
    onDragOver: e => { if (dragId) { e.preventDefault(); setOver(id) } },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => (o === id ? null : o)) },
    onDrop: e => { e.preventDefault(); drop(target) },
  })
  const dragProps = item => phone ? {} : ({
    draggable: true,
    onDragStart: e => { setDragId(item.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.tag) },
    onDragEnd: () => { setDragId(null); setOver(null) },
  })

  return (
    <div className={`iv-board-wrap${phone ? ' ivb-phone' : ''}`}>
      <FilterBar>
        <SearchInput value={q} onChange={setQ} placeholder={phone ? 'Search item, site or person…' : 'Search item, site, person or serial number…'} />
        {!phone && <>
        <Select value={cat} onChange={setCat} active={!!cat} options={[{ value: '', label: 'All categories' }, ...catOptions()]} />
        <Select value={status} onChange={setStatus} active={!!status} options={[{ value: '', label: 'All status' }, { value: 'attention', label: 'Needs attention' }, { value: 'ok', label: 'No issues' }]} />
        <Select value={site} onChange={setSite} active={!!site} options={[{ value: '', label: 'All sites' }, ...sitesInUse.map(s => ({ value: s.id, label: s.site_name }))]} />
        <Select value={sort} onChange={setSort} options={[{ value: 'updated', label: 'View by: Latest update' }, { value: 'name', label: 'View by: Name' }, { value: 'tag', label: 'View by: Product ID' }]} />
        </>}
      </FilterBar>

      <div className="ivb-lanes">
        {/* At sites */}
        <Lane tone="sites" icon={MapPin} title="At Sites" sub="Out now · working today · returned this week" count={siteGroups.length}
          foot={<button type="button" onClick={() => ui.list({ status: 'site' })}>View all at sites <ArrowRight size={13} /></button>}>
          {siteGroups.map(g => {
            const open = openSet.has(g.id)
            return (
              <div key={g.id} className={`ivb-site${open ? ' open' : ''}${over === g.id ? ' over' : ''}`} {...dropZone(g.id, { type: 'site', siteId: g.id })}>
                <button type="button" className="ivb-site-h" onClick={() => toggleSite(g.id)} aria-expanded={open}>
                  <Building2 size={14} />
                  <span className="ivb-site-n">{g.site?.site_name || 'Site'}<SiteState g={g} /></span>
                  {g.items.some(i => isOverdue(i, today)) && <AlertTriangle size={13} className="ivb-late-ic" aria-label="Not returned on time" />}
                  {g.state === 'out' && <i>{g.items.length + g.cons.length}</i>}
                  <ChevronDown size={14} className={open ? 'ivb-flip' : ''} />
                </button>
                {open && (
                  <>
                    {g.state === 'none' && <p className="ivb-site-note">Site is working today but nothing has been checked out to it.</p>}
                    {g.state === 'back' && (
                      <div className="ivb-out">
                        {g.back.rows.map(mv => {
                          const it = mv.item_id && data.items.find(i => i.id === mv.item_id)
                          const c = mv.consumable_id && data.consumables.find(x => x.id === mv.consumable_id)
                          const thing = it || c
                          return (
                            <button key={mv.id} type="button" className="ivb-out-row" onClick={() => (it ? ui.drawer(it.id) : c && ui.cons(c.id))}>
                              <Thumb src={thing?.photo_url} category={thing?.category} size="sm" />
                              <span className="ivb-out-t"><b>{thing?.name || '—'}</b><small>{it ? it.tag : c?.code || 'Consumable'}</small></span>
                              <span className="ivb-out-m"><b>{mv.kind === 'site_used' ? 'Used' : mv.condition === 'damaged' ? 'Damaged' : 'Back'}{c && mv.qty ? ` ${Number(mv.qty)}` : ''}</b><small>{fmtDate(mv.created_at)} · {firstName(mv.by_id) || '—'}</small></span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {g.state === 'out' && <div className="ivb-out">
                      {g.items.map(i => {
                        const late = isOverdue(i, today)
                        return (
                          <button key={i.id} type="button" className={`ivb-out-row${late ? ' bad' : ''}${dragId === i.id ? ' drag' : ''}`} {...dragProps(i)} onClick={() => ui.drawer(i.id)}>
                            <Thumb src={i.photo_url} category={i.category} size="sm" />
                            <span className="ivb-out-t"><b>{i.name}</b><small>{i.tag}{late ? <em> · {lateText(i, today)}</em> : ''}</small></span>
                            <span className="ivb-out-m"><b>1</b><small>{fmtDate(i.out_since)} · {firstName(i.holder_id) || '—'}</small></span>
                          </button>
                        )
                      })}
                      {g.cons.map(o => (
                        <button key={o.consumable_id} type="button" className="ivb-out-row" onClick={() => ui.cons(o.consumable_id)}>
                          <Thumb src={o.c.photo_url} category={o.c.category} size="sm" />
                          <span className="ivb-out-t"><b>{o.c.name}</b><small>{o.c.code || 'Consumable'}</small></span>
                          <span className="ivb-out-m"><b>{o.qty} {o.c.unit}</b><small>{fmtDate(o.since)} · {firstName(o.by) || '—'}</small></span>
                        </button>
                      ))}
                    </div>}
                    <div className="ivb-site-acts">
                      {g.site && <Link to={`/sites/${g.id}`}>Open site</Link>}
                      <button type="button" onClick={() => ui.move({ mode: 'out', siteId: g.id })}><Plus size={12} /> {g.state === 'out' ? 'Send items' : 'Check out items'}</button>
                      {g.state === 'out' && <button type="button" onClick={() => ui.move({ mode: 'in', itemIds: g.items.map(i => i.id), consReturn: g.cons.map(o => ({ id: o.consumable_id, siteId: g.id })) })}><ArrowDownLeft size={12} /> Return all</button>}
                    </div>
                  </>
                )}
              </div>
            )
          })}
          {siteGroups.length === 0 && <p className="ivb-empty">No sites working today and nothing out.</p>}
        </Lane>

        {!phone && <>
        {/* Repair */}
        <Lane tone="repair" icon={Wrench} title="Repair" sub="Awaiting repair" count={repair.length}
          drop={dropZone('repair', { type: 'repair' })} over={over === 'repair'}
          foot={<button type="button" onClick={() => ui.tab('maintenance')}>View all repair <ArrowRight size={13} /></button>}>
          {repair.map(i => {
            const log = openFault(i.id)
            const waiting = !log?.vendor
            return (
              <button key={i.id} type="button" className={`ivb-card ${waiting ? 'bad' : 'warn'}${dragId === i.id ? ' drag' : ''}`} {...dragProps(i)} onClick={() => ui.drawer(i.id)}>
                <Thumb src={i.photo_url} category={i.category} />
                <span className="ivb-c-body">
                  <b>{i.name}</b><small>{i.tag}{log?.title ? ` · ${log.title}` : ''}</small>
                  <em className={`ivb-pill ${waiting ? 'red' : 'amber'}`}>{waiting ? 'Awaiting repair' : `In repair · ${log.vendor}`}</em>
                  <small>Since {fmtDate(log?.done_on || i.out_since || i.updated_at)}</small>
                </span>
                {waiting && <AlertTriangle size={14} className="ivb-warn-ic" />}
              </button>
            )
          })}
          {repair.length === 0 && <p className="ivb-empty">Nothing at repair.</p>}
        </Lane>

        {/* Maintenance */}
        <Lane tone="maint" icon={CalendarClock} title="Maintenance" sub="Upcoming maintenance" count={maint.length}
          foot={<button type="button" onClick={() => ui.tab('maintenance')}>View all maintenance <ArrowRight size={13} /></button>}>
          {maint.map(({ p, item, st }) => {
            const days = p.next_due ? daysBetween(today, p.next_due) : null
            return (
              <button key={p.id} type="button" className="ivb-card" onClick={() => ui.drawer(item.id)}>
                <Thumb src={item.photo_url} category={item.category} />
                <span className="ivb-c-body">
                  <b>{item.name}</b><small>{item.tag} · {p.title}</small>
                  <span className="ivb-row">
                    <em className={`ivb-pill ${st.state === 'overdue' ? 'red' : 'amber'}`}>{days == null ? st.text : days < 0 ? `${-days} day${days === -1 ? '' : 's'} late` : days === 0 ? 'Due today' : `Due in ${days} day${days === 1 ? '' : 's'}`}</em>
                    {p.next_due && <small>{fmtDate(p.next_due)}</small>}
                  </span>
                </span>
              </button>
            )
          })}
          {maint.length === 0 && <p className="ivb-empty">Nothing due.</p>}
        </Lane>

        {/* Low stock */}
        <Lane tone="low" icon={AlertTriangle} title="Low Stock" sub="Items below minimum level" count={low.length}
          foot={<button type="button" onClick={() => ui.tab('consumables')}>View all low stock <ArrowRight size={13} /></button>}>
          {low.map(c => (
            <button key={c.id} type="button" className="ivb-card" title="Restock" onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'restock' })}>
              <Thumb src={c.photo_url} category={c.category} />
              <span className="ivb-c-body">
                <b>{c.name}</b><small>{c.code || catLabel(c.category)}</small>
                <em className="ivb-pill red">Qty: {Number(c.qty)} (Min: {Number(c.reorder_level)})</em>
              </span>
            </button>
          ))}
          {low.length === 0 && <p className="ivb-empty">Stock levels are fine.</p>}
        </Lane>
        </>}
      </div>

      {phone
        ? <PhoneAttention data={data} ui={ui} today={today} />
        : <BottomRow data={data} ui={ui} duePlans={duePlans} today={today} />}
    </div>
  )
}

// Phone: things a crew can act on — late returns, open faults, low stock. Maintenance stays on the PC.
function PhoneAttention({ data, ui, today }) {
  const faults = new Map(data.logs.filter(l => l.status === 'open').map(l => [l.item_id, l]))
  const rows = [
    ...data.items.filter(i => isOverdue(i, today)).map(i => ({ key: i.id, thing: i, sub: <>{data.siteMap.get(i.site_id)?.site_name || 'Site'} · <em>{lateText(i, today)}</em></>, go: () => ui.drawer(i.id) })),
    ...data.items.filter(i => faults.has(i.id) && !isOverdue(i, today)).map(i => ({ key: `f${i.id}`, thing: i, sub: <><em>Fault</em> · {faults.get(i.id).title}</>, go: () => ui.drawer(i.id) })),
    ...data.consumables.filter(isLow).map(c => ({ key: `c${c.id}`, thing: c, sub: <><em>Low stock</em> · {Number(c.qty)} {c.unit} left</>, go: () => ui.cons(c.id) })),
  ]
  if (!rows.length) return null
  return (
    <section className="ivb-patt">
      <h4>Needs attention <i>{rows.length}</i></h4>
      <div className="ivb-out">
        {rows.slice(0, 12).map(r => (
          <button key={r.key} type="button" className="ivb-out-row" onClick={r.go}>
            <Thumb src={r.thing.photo_url} category={r.thing.category} size="sm" />
            <span className="ivb-out-t"><b>{r.thing.name}</b><small>{r.sub}</small></span>
          </button>
        ))}
      </div>
    </section>
  )
}

// A site works today when someone is assigned for today, or today falls between its start and end dates
function worksToday(s, today) {
  if ((s.site_assignments || []).some(a => String(a.work_date || '').slice(0, 10) === today)) return true
  const start = String(s.scheduled_date || '').slice(0, 10)
  const end = String(s.end_date || s.scheduled_date || '').slice(0, 10)
  return !!start && start <= today && today <= end
}

// Status line under the site name: Out · Nothing out today · All returned
function SiteState({ g }) {
  if (g.state === 'none') return <em className="ivb-st amber">Working today · nothing checked out</em>
  if (g.state === 'back') return <em className="ivb-st green">All returned · {fmtDate(g.back.at)}</em>
  const n = g.items.length + g.cons.length
  const since = [...g.items.map(i => i.out_since), ...g.cons.map(o => o.since)].filter(Boolean).sort()[0]
  return <em className="ivb-st blue">{n} out{since ? ` since ${fmtDate(since)}` : ''}{g.back ? ` · ${g.back.rows.length} returned` : ''}</em>
}

function Lane({ tone, icon: Icon, title, sub, count, children, foot, drop, over }) {
  return (
    <section className={`ivb-lane ${tone}${over ? ' over' : ''}`} {...drop}>
      <header>
        <div className="ivb-lane-t"><Icon size={18} /><b>{title}</b><i>{count}</i></div>
        <p>{sub}</p>
      </header>
      <div className="ivb-lane-body">{children}</div>
      <footer>{foot}</footer>
    </section>
  )
}

// Placeholder icon until a photo is uploaded, picked from the category name
function catIcon(category, size) {
  const c = catLabel(category).toLowerCase()
  if (/vehicle|car|truck|van|lorry/.test(c)) return <Truck size={size} />
  if (/ppe|safety|helmet/.test(c)) return <HardHat size={size} />
  if (/scan|gpr|radar|ferro|detect/.test(c)) return <Radar size={size} />
  if (/tool|drill|saw|machine/.test(c)) return <Wrench size={size} />
  return <Package size={size} />
}

export function CatIcon({ category, size }) { return catIcon(category, size) }

export function Thumb({ src, category, size }) {
  return (
    <span className={`ivb-thumb${size ? ` ${size}` : ''}`}>
      {src ? <img src={src} alt="" loading="lazy" /> : catIcon(category, size === 'sm' ? 15 : 20)}
    </span>
  )
}

// ── Recent activities · Alerts · Overview ──────────────────
function BottomRow({ data, ui, duePlans, today }) {
  const itemOf = new Map(data.items.map(i => [i.id, i]))
  const consOf = new Map(data.consumables.map(c => [c.id, c]))
  const memberName = id => data.members.find(m => m.id === id)?.full_name
  const recent = data.moves.slice(0, 4)

  const alerts = [
    ...data.items.filter(i => isOverdue(i, today)).map(i => ({ lvl: 0, text: `${i.name} (${i.tag}) still at ${data.siteMap.get(i.site_id)?.site_name || 'site'} — ${lateText(i, today).toLowerCase()}`, go: () => ui.drawer(i.id) })),
    ...data.logs.filter(l => l.status === 'open').map(l => { const i = itemOf.get(l.item_id); return i && { lvl: 0, text: `${i.name} (${i.tag}) fault: ${l.title}`, go: () => ui.drawer(i.id) } }).filter(Boolean),
    ...data.consumables.filter(isLow).map(c => ({ lvl: 0, text: `${c.name}${c.code ? ` (${c.code})` : ''} is low on stock (${Number(c.qty)} left)`, go: () => ui.form({ type: 'stock', consumable: c, mode: 'restock' }) })),
    ...duePlans.map(x => ({ lvl: x.st.state === 'overdue' ? 0 : 1, text: `${x.item.name} (${x.item.tag}) ${x.p.title.toLowerCase()} ${x.st.state === 'overdue' ? 'overdue' : `due ${x.p.next_due ? fmtDate(x.p.next_due, true) : 'soon'}`}`, go: () => ui.drawer(x.item.id) })),
  ].sort((a, b) => a.lvl - b.lvl)

  const live = data.items.filter(i => i.status !== 'retired')
  const parts = [
    { key: 'store', label: 'In Store', n: live.filter(i => i.status === 'store').length, color: '#2f6fd6' },
    { key: 'site', label: 'At Sites', n: live.filter(i => i.status === 'site').length, color: '#19a38a' },
    { key: 'issued', label: 'With People', n: live.filter(i => i.status === 'issued').length, color: '#8a4fd1' },
    { key: 'repair', label: 'Repair', n: live.filter(i => i.status === 'repair').length, color: '#f08a24' },
    { key: 'lost', label: 'Lost', n: live.filter(i => i.status === 'lost').length, color: '#d6453d' },
  ].filter(p => p.n > 0 || ['store', 'site', 'issued'].includes(p.key))

  return (
    <div className="ivb-bottom">
      <section className="ivb-panel">
        <header><Zap size={16} className="c-blue" /><b>Recent Activities</b><button type="button" onClick={() => ui.tab('log')}>View all <ArrowRight size={12} /></button></header>
        {recent.length === 0 && <p className="ivb-empty">No movements yet.</p>}
        <div className="ivb-acts">
          {recent.map(m => {
            const it = m.item_id ? itemOf.get(m.item_id) : null
            const c = m.consumable_id ? consOf.get(m.consumable_id) : null
            return (
              <div key={m.id} className="ivb-act">
                <span className="ivb-mut">{fmtDate(m.created_at, true)}, {fmtTime(m.created_at)}</span>
                <span>{MOVE_LABEL[m.kind] || m.kind}</span>
                <span className="ivb-ellip">{it ? `${it.name} (${it.tag})` : c ? `${c.name}${m.qty ? ` × ${Number(m.qty)}` : ''}` : '—'}</span>
                <span className="ivb-ellip ivb-hide-sm">{m.site_id ? data.siteMap.get(m.site_id)?.site_name || 'Site' : 'Store'}</span>
                <span className="ivb-mut ivb-ellip ivb-hide-sm">{m.by_id ? `by ${memberName(m.by_id) || '—'}` : 'by System'}</span>
              </div>
            )
          })}
        </div>
      </section>

      <section className="ivb-panel">
        <header><Bell size={16} className="c-red" /><b>Alerts</b><button type="button" onClick={() => ui.tab('maintenance')}>View all <ArrowRight size={12} /></button></header>
        {alerts.length === 0 && <p className="ivb-empty">All clear.</p>}
        <ol className="ivb-alerts">
          {alerts.slice(0, 4).map((a, n) => (
            <li key={n}><button type="button" onClick={a.go}><i className={a.lvl ? 'amber' : 'red'}>{n + 1}</i><span>{a.text}</span></button></li>
          ))}
        </ol>
      </section>

      <section className="ivb-panel ivb-over">
        <header><b>Inventory Overview</b></header>
        <div className="ivb-donut-row">
          <Donut parts={parts} total={live.length} />
          <ul>{parts.map(p => <li key={p.key}><i style={{ background: p.color }} /><span>{p.label}</span><b>{p.n}</b></li>)}</ul>
        </div>
      </section>
    </div>
  )
}

function Donut({ parts, total }) {
  const r = 38, c = 2 * Math.PI * r
  let acc = 0
  return (
    <svg viewBox="0 0 100 100" className="ivb-donut" role="img" aria-label={`${total} total items`}>
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--x-surface-2, #eef1f5)" strokeWidth="12" />
      {total > 0 && parts.map(p => {
        const len = (p.n / total) * c
        const el = <circle key={p.key} cx="50" cy="50" r={r} fill="none" stroke={p.color} strokeWidth="12"
          strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} transform="rotate(-90 50 50)" />
        acc += len
        return el
      })}
      <text x="50" y="49" textAnchor="middle" className="n">{total}</text>
      <text x="50" y="62" textAnchor="middle" className="l">Total Items</text>
    </svg>
  )
}
