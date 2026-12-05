import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronUp, MapPinned, Minus, Plus, QrCode, Search, ShoppingCart, X } from 'lucide-react'
import { activeMembers } from '../../utils/members'
import { toast } from '../../utils/toast'
import { CatIcon } from './Board'
import { FileButton } from './Forms'
import { QrScanner } from './QrTools'
import {
  ITEM_STATUS, bookingClashes, catLabel, checkIn, checkOut, createTrip, fmtDate, isOut, returnConsumables, siteLabel, todayIso, tripSpan,
} from './invModel'

// Check out / return as a "cart": cards on the left, drag (or tap +) into the cart on the right.
// Everything is logged under the person signed in. There is no "return by" date — the return is
// dated when someone presses Return.
// initial: { mode: 'out'|'in', itemIds?, siteId?, person?, consIds? (out), consReturn?: [{ id, siteId }] (in) }

const r2 = n => Math.round(Number(n) * 100) / 100
// Cart keys: equipment i:<id>; consumable going out c:<id>; consumable coming back b:<id>|<siteId>
const keyOf = l => (l.k === 'eq' ? `i:${l.id}` : l.siteId ? `b:${l.id}|${l.siteId}` : `c:${l.id}`)
// qty = brought back — left blank so the user has to say (0 if none came back); out = what went (yours, or the site total)
const backLine = (o, out = o.qty) => ({ k: 'cons', id: o.consumable_id, siteId: o.site_id, out, qty: '' })
const mineOf = (o, memberId) => Math.round(Math.max(0, Number(o.who?.[memberId] || 0)) * 100) / 100

export default function MoveModal({ data, memberId, initial = {}, onClose, onSaved }) {
  const [mode, setMode] = useState(initial.mode || 'out')
  const [target, setTarget] = useState(initial.person ? 'person' : 'site')
  const [siteId, setSiteId] = useState(initial.mode === 'in' ? '' : initial.siteId || '')
  const [person, setPerson] = useState(initial.person || '')
  // Trip: one check-out for several sites (e.g. 3 sites in Perlis) — returned and counted as one
  const [multi, setMulti] = useState(false)
  const [tripIds, setTripIds] = useState([])
  const [tripName, setTripName] = useState('')
  const [siteQ, setSiteQ] = useState('')
  const [from, setFrom] = useState(initial.mode === 'in' ? initial.siteId || '' : '') // return: which site / person
  const [cart, setCart] = useState(() => [
    ...(initial.itemIds || []).map(id => ({ k: 'eq', id })),
    ...(initial.consIds || []).map(id => ({ k: 'cons', id, qty: 1 })),
    ...(initial.consReturn || []).map(r => (data.consOut || []).find(o => o.consumable_id === r.id && o.site_id === r.siteId)).filter(Boolean).map(backLine),
  ])
  const [tab, setTab] = useState(initial.consIds?.length || (initial.consReturn?.length && !initial.itemIds?.length) ? 'cons' : 'eq')
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [condition, setCondition] = useState('ok')
  const [fault, setFault] = useState('')
  const [finished, setFinished] = useState(true)
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState('')
  const [scan, setScan] = useState(false)
  const [over, setOver] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [warnKey, setWarnKey] = useState(null) // line that hit its limit (shows the red message)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const warnTimer = useRef(null)

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !scan) onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); clearTimeout(warnTimer.current) }
  }, [onClose, scan])

  const me = data.members.find(m => m.id === memberId)
  const itemById = useMemo(() => new Map(data.items.map(i => [i.id, i])), [data.items])
  const consById = useMemo(() => new Map(data.consumables.map(c => [c.id, c])), [data.consumables])
  const inCart = new Set(cart.map(keyOf))
  const siteName = id => data.siteMap.get(id)?.site_name || 'Site'
  const memberName = id => data.members.find(m => m.id === id)?.full_name || 'Someone'
  const canOut = i => ['store', 'site', 'issued'].includes(i.status)
  const pop = id => data.popular?.get(id) || 0
  const rank = i => (i.status === 'store' ? 0 : canOut(i) ? 1 : 2)

  function switchMode(m) { setMode(m); setCart([]); setQ(''); setFrom(''); setError(null) }

  // Return: where things are out (site, or a person for personal issue), and how much of it is yours
  const groups = useMemo(() => {
    const g = new Map()
    const at = (key, label, siteId) => { if (!g.has(key)) g.set(key, { key, label, siteId, n: 0, mine: 0 }); return g.get(key) }
    data.items.filter(isOut).forEach(i => {
      const x = at(i.site_id || `p:${i.holder_id}`, i.site_id ? siteName(i.site_id) : `${memberName(i.holder_id)} (personal)`, i.site_id)
      x.n++; if (i.holder_id === memberId) x.mine++
    })
    ;(data.consOut || []).forEach(o => { const x = at(o.site_id, siteName(o.site_id), o.site_id); x.n++; if (mineOf(o, memberId) > 0) x.mine++ })
    return [...g.values()].sort((a, b) => (b.mine > 0) - (a.mine > 0) || a.label.localeCompare(b.label))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, memberId])

  // Choosing a site fills the cart with what you took there (or everything, if none of it is yours)
  function pickFrom(key) {
    const eqAll = data.items.filter(i => isOut(i) && (i.site_id || `p:${i.holder_id}`) === key)
    const consAll = (data.consOut || []).filter(o => o.site_id === key)
    const eqMine = eqAll.filter(i => i.holder_id === memberId)
    const consMine = consAll.filter(o => mineOf(o, memberId) > 0)
    const mine = eqMine.length + consMine.length > 0
    setFrom(key); setQ(''); setCat(''); setError(null)
    setCart([
      ...(mine ? eqMine : eqAll).map(i => ({ k: 'eq', id: i.id })),
      ...(mine ? consMine.map(o => backLine(o, mineOf(o, memberId))) : consAll.map(o => backLine(o))),
    ])
    setTab(eqAll.length ? 'eq' : 'cons')
  }
  const choosing = mode === 'in' && !from && cart.length === 0

  // Left-hand cards
  const s = q.trim().toLowerCase()
  const eqCards = data.items.filter(i => i.status !== 'retired'
    && (mode === 'out' || (isOut(i) && (!from || (i.site_id || `p:${i.holder_id}`) === from)))
    && (!cat || catLabel(i.category) === cat)
    && (!s || `${i.tag} ${i.name} ${i.serial_no || ''} ${i.brand || ''} ${i.model || ''}`.toLowerCase().includes(s)))
    // Check out: what's in store first, then what can be moved, then what can't; inside each, most often taken first
    .sort((a, b) => (mode === 'out' ? rank(a) - rank(b) || pop(b.id) - pop(a.id) : 0) || a.tag.localeCompare(b.tag, undefined, { numeric: true }))
  const consCards = mode === 'out'
    ? data.consumables.filter(c => (!cat || catLabel(c.category) === cat) && (!s || `${c.code || ''} ${c.name}`.toLowerCase().includes(s)))
      .map(c => ({ key: `c:${c.id}`, c, line: { k: 'cons', id: c.id, qty: 1 }, off: Number(c.qty) <= 0 }))
      .sort((a, b) => a.off - b.off || pop(b.c.id) - pop(a.c.id) || a.c.name.localeCompare(b.c.name))
    : (data.consOut || []).filter(o => (!from || o.site_id === from)).map(o => ({ key: `b:${o.consumable_id}|${o.site_id}`, c: consById.get(o.consumable_id), o, line: backLine(o) }))
      .filter(x => x.c && (!cat || catLabel(x.c.category) === cat) && (!s || `${x.c.code || ''} ${x.c.name} ${siteName(x.o.site_id)}`.toLowerCase().includes(s)))
  const catNames = [...new Set([...data.items.filter(i => i.status !== 'retired').map(i => catLabel(i.category)), ...data.consumables.map(c => catLabel(c.category))])].filter(Boolean).sort()

  function add(line) {
    const key = keyOf(line)
    if (inCart.has(key)) return
    if (line.k === 'eq') {
      const i = itemById.get(line.id)
      if (!i) return
      if (mode === 'out' ? !canOut(i) : !isOut(i)) return toast(`${i.tag} is ${ITEM_STATUS[i.status]?.label.toLowerCase()} — can't ${mode === 'out' ? 'check it out' : 'return it'}`, { tone: 'warn' })
    } else if (mode === 'out' && Number(consById.get(line.id)?.qty || 0) <= 0) {
      return toast(`${consById.get(line.id)?.name} is out of stock`, { tone: 'warn' })
    }
    setCart(p => [...p, line])
    setError(null)
  }
  const remove = key => setCart(p => p.filter(l => keyOf(l) !== key))

  // Quantity can't go past what's available: store stock (out) or what went to the site (return)
  function setQty(line, raw) {
    const key = keyOf(line)
    const max = line.siteId ? Number(line.out) : Number(consById.get(line.id)?.qty || 0)
    let v = raw === '' ? '' : Number(raw)
    if (v !== '' && (Number.isNaN(v) || v < 0)) v = 0
    if (v !== '' && v > max) {
      v = max
      setWarnKey(key)
      clearTimeout(warnTimer.current)
      warnTimer.current = setTimeout(() => setWarnKey(null), 2600)
    }
    setCart(p => p.map(l => (keyOf(l) === key ? { ...l, qty: v } : l)))
  }

  // What a scanned code is, shown in the scanner before it goes in the cart
  function describeScan(tag) {
    const t = tag.toUpperCase()
    const thumb = x => (x.photo_url ? <img src={x.photo_url} alt="" /> : <CatIcon category={x.category} size={30} />)
    const i = data.items.find(x => x.tag === t)
    if (i) {
      const where = i.status === 'site' ? `At ${siteName(i.site_id)}` : i.status === 'issued' ? `With ${memberName(i.holder_id)}` : ITEM_STATUS[i.status]?.label
      const sub = i.serial_no ? `SN ${i.serial_no}` : [i.brand, i.model].filter(Boolean).join(' ') || catLabel(i.category)
      const ok = mode === 'out' ? canOut(i) : isOut(i)
      const warn = inCart.has(`i:${i.id}`) ? 'Already in the cart.'
        : !ok ? (mode === 'out' ? `${ITEM_STATUS[i.status]?.label} — can't be checked out.` : `Not out at the moment (${ITEM_STATUS[i.status]?.label.toLowerCase()}) — nothing to return.`)
          : mode === 'out' && isOut(i) ? `Out now — checking out moves it from ${i.site_id ? siteName(i.site_id) : memberName(i.holder_id)}.` : null
      return { thumb: thumb(i), title: i.name, sub, status: where, warn, canAdd: ok && !inCart.has(`i:${i.id}`) }
    }
    const c = data.consumables.find(x => (x.code || '').toUpperCase() === t)
    if (c) {
      const stock = `${Number(c.qty)} ${c.unit} in store`
      if (mode === 'in') return { thumb: thumb(c), title: c.name, status: stock, warn: 'Consumables come back with their site — pick the site in the list instead.', canAdd: false }
      const warn = inCart.has(`c:${c.id}`) ? 'Already in the cart — change the quantity there.' : Number(c.qty) <= 0 ? 'Out of stock.' : null
      return { thumb: thumb(c), title: c.name, sub: catLabel(c.category), status: stock, warn, canAdd: !warn }
    }
    return null
  }

  function onScan(tag) {
    const t = tag.toUpperCase()
    const item = data.items.find(i => i.tag === t)
    if (item) { add({ k: 'eq', id: item.id }); return toast(`${t} added`, { ms: 1500 }) }
    const c = data.consumables.find(x => (x.code || '').toUpperCase() === t)
    if (c && mode === 'out') { add({ k: 'cons', id: c.id, qty: 1 }); return toast(`${c.name} added`, { ms: 1500 }) }
    toast(`Nothing with code ${t}`, { tone: 'err' })
  }

  // Drag & drop
  function dragProps(line, off) {
    if (off) return {}
    return { draggable: true, onDragStart: e => { e.dataTransfer.setData('text/plain', JSON.stringify(line)); e.dataTransfer.effectAllowed = 'copy' } }
  }
  const dropProps = {
    onDragOver: e => { e.preventDefault(); if (!over) setOver(true) },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false) },
    onDrop: e => { e.preventDefault(); setOver(false); try { add(JSON.parse(e.dataTransfer.getData('text/plain'))) } catch { /* not a card */ } },
  }

  const eqLines = cart.filter(l => l.k === 'eq').map(l => itemById.get(l.id)).filter(Boolean)
  const consLines = cart.filter(l => l.k === 'cons')
  const tripSites = tripIds.map(id => data.activeSites.find(x => x.id === id)).filter(Boolean)
  const trip = mode === 'out' && target === 'site' && multi
  const span = tripSites.length ? tripSpan(tripSites) : null
  const tripLabel = tripName.trim() || (tripSites.length ? `${tripSites[0].site_name}${tripSites.length > 1 ? ` + ${tripSites.length - 1} more` : ''}` : '')
  const site = data.activeSites.find(x => x.id === siteId) || data.siteMap.get(siteId)
  const moving = mode === 'out' ? eqLines.filter(i => isOut(i) && !(target === 'site' && !multi && i.site_id === siteId)) : []
  // Check out to a site (or a trip still out) that already has things: the new lines join its list
  // (returns are by site, so it all comes back as one list). A new trip starts empty.
  const toSiteNow = mode === 'out' && target === 'site' && !multi && siteId
  const alreadyEq = toSiteNow ? data.items.filter(i => i.status === 'site' && i.site_id === siteId && !inCart.has(`i:${i.id}`)) : []
  const alreadyCons = toSiteNow ? (data.consOut || []).filter(o => o.site_id === siteId && Number(o.qty) > 0) : []
  const alreadyN = alreadyEq.length + alreadyCons.length
  // Bookings for another job in the dates this goes out (a trip: any of its sites is fine)
  const ownSites = new Set(trip ? tripIds : [siteId, ...(site?.site_ids || [])])
  const clashes = mode === 'out' && target === 'site' && (trip ? tripSites.length : siteId)
    ? eqLines.flatMap(i => bookingClashes(data.bookings, i.id, todayIso(), (trip ? span.end : site?.end_date) || todayIso()).filter(b => !ownSites.has(b.site_id)).map(b => ({ i, b })))
    : []
  const siteChoices = data.activeSites.filter(x => !siteQ.trim() || `${x.site_name} ${x.location || ''}`.toLowerCase().includes(siteQ.trim().toLowerCase()))
  const toggleTripSite = id => setTripIds(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]))

  async function save() {
    setError(null)
    if (!cart.length) return setError('The cart is empty.')
    if (mode === 'in') {
      const blank = consLines.find(l => l.qty === '' || l.qty == null)
      if (blank) return setError(`How many ${consById.get(blank.id)?.name} came back? Enter 0 if none.`)
    }
    if (mode === 'out') {
      if (trip && tripSites.length < 2) return setError('Tick at least 2 sites for a trip (or switch to One site).')
      if (target === 'site' && !trip && !siteId) return setError('Choose the site.')
      if (target === 'person' && !person) return setError('Who is it issued to?')
      const bad = consLines.find(l => !(Number(l.qty) > 0))
      if (bad) return setError(`Enter a quantity for ${consById.get(bad.id)?.name}.`)
      const short = consLines.find(l => Number(l.qty) > Number(consById.get(l.id)?.qty || 0))
      if (short) return setError(`Not enough stock — only ${Number(consById.get(short.id)?.qty || 0)} ${consById.get(short.id)?.unit} ${consById.get(short.id)?.name} in store.`)
    } else if (eqLines.length && condition === 'damaged' && !fault.trim() && !note.trim()) {
      return setError('Say what is damaged.')
    }
    setBusy(true)
    try {
      if (mode === 'out') {
        // Sites are in date order so the first (the one saved on each row) is where the trip starts
        const t = trip ? await createTrip({ name: tripLabel, sites: [...tripSites].sort((a, b) => String(a.scheduled_date).localeCompare(String(b.scheduled_date))), byId: memberId }) : null
        await checkOut({
          itemIds: eqLines.map(i => i.id), consumables: consLines.map(l => ({ id: l.id, qty: Number(l.qty) })),
          siteId: target === 'site' ? (t ? t.id : siteId) : null, memberId: target === 'site' ? memberId : person,
          dueBack: null, note, photoUrl: photo, byId: memberId,
        })
        toast(t
          ? `${cart.length} line${cart.length === 1 ? '' : 's'} checked out to ${tripLabel} (${tripSites.length} sites)`
          : alreadyN && target === 'site'
            ? `${cart.length} added to ${site?.site_name || 'site'} — ${alreadyN + cart.length} lines there now`
            : `${cart.length} line${cart.length === 1 ? '' : 's'} checked out ${target === 'site' ? `to ${site?.site_name || 'site'}` : `to ${memberName(person)}`}`)
      } else {
        if (eqLines.length) await checkIn({ items: eqLines, condition, note, photoUrl: photo, byId: memberId, faultText: fault })
        if (consLines.length) await returnConsumables({ lines: consLines.map(l => ({ id: l.id, siteId: l.siteId, out: l.out, back: Number(l.qty) || 0 })), finished, note, byId: memberId, memberId })
        toast(`${cart.length} line${cart.length === 1 ? '' : 's'} returned${consLines.length && finished ? ' — consumables not brought back counted as used' : ''}`)
      }
      onSaved()
    } catch (err) {
      setError(/does not exist|schema cache/i.test(err.message) && !/trip/i.test(err.message) ? 'Inventory tables are missing — run sql/setup-inventory.sql first.' : err.message)
    } finally { setBusy(false) }
  }

  const goLabel = busy ? 'Saving…'
    : mode === 'out' ? (cart.length ? (alreadyN ? `Add ${cart.length} to site · ${alreadyN + cart.length} total` : `Check out ${cart.length} ${target === 'person' ? 'to person' : trip ? `to trip (${tripSites.length} sites)` : 'to site'}`) : 'Check out')
      : (cart.length ? `Return ${cart.length}` : 'Return')

  return (
    <>
      <div className="ivc-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
        <div className="ivc" role="dialog" aria-modal="true" aria-label="Check out / return">
          <header className="ivc-hd">
            <h2>{mode === 'out' ? 'Check out' : 'Return'}</h2>
            <div className="ivc-seg">
              <button type="button" className={mode === 'out' ? 'on' : ''} onClick={() => switchMode('out')}>Check out</button>
              <button type="button" className={mode === 'in' ? 'on' : ''} onClick={() => switchMode('in')}>Return</button>
            </div>
            {mode === 'out' && (
              <div className="ivc-seg">
                <button type="button" className={target === 'site' ? 'on' : ''} onClick={() => setTarget('site')}>To a site</button>
                <button type="button" className={target === 'person' ? 'on' : ''} onClick={() => setTarget('person')}>Issue to a person</button>
              </div>
            )}
            <button type="button" className="ivc-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
          </header>

          <div className="ivc-bd">
            {/* ── Left: cards ── */}
            <section className="ivc-left">
              <div className="ivc-tools">
                <label className="ivc-search"><Search size={16} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search ID, name or serial no…" /></label>
                <button type="button" className="ivc-chip" onClick={() => setScan(true)}><QrCode size={14} /> Scan QR</button>
              </div>
              {mode === 'in' && !choosing && groups.length > 0 && (
                <div className="ivc-tools ivc-chips">
                  <button type="button" className="ivc-chip" onClick={() => { setFrom(''); setCart([]) }}>← Change site</button>
                  {groups.map(g => <button key={g.key} type="button" className={`ivc-chip${from === g.key ? ' on' : ''}`} onClick={() => pickFrom(g.key)}>{g.label} <i>{g.n}</i></button>)}
                </div>
              )}
              <div className="ivc-tools ivc-chips" hidden={choosing}>
                <button type="button" className={`ivc-chip${!cat ? ' on' : ''}`} onClick={() => setCat('')}>All</button>
                {catNames.map(c => <button key={c} type="button" className={`ivc-chip${cat === c ? ' on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
              </div>
              <div className="ivc-tabs" hidden={choosing}>
                <button type="button" className={tab === 'eq' ? 'on' : ''} onClick={() => setTab('eq')}>Equipment<i>{eqCards.length}</i></button>
                <button type="button" className={tab === 'cons' ? 'on' : ''} onClick={() => setTab('cons')}>Consumables<i>{consCards.length}</i></button>
              </div>

              {choosing && (
                <div className="ivc-sites">
                  <p className="ivc-step"><b>Which site are you returning from?</b> Everything you took there is put in the cart — just say how many consumables came back.</p>
                  {groups.length === 0 && <p className="ivc-none">Nothing is out at the moment.</p>}
                  {groups.map(g => {
                    const st = g.siteId && (data.siteMap.get(g.siteId) || data.activeSites.find(x => x.id === g.siteId))
                    return (
                      <button key={g.key} type="button" className={`ivc-site${g.mine ? ' mine' : ''}`} onClick={() => pickFrom(g.key)}>
                        <b>{g.label}</b>
                        <small>{st?.is_trip ? `Trip · ${st.trip_sites.length} sites: ${st.location}` : st ? siteLabel(st) : 'Personal issue'}</small>
                        <span>{g.mine ? <em>Yours: {g.mine}</em> : <em className="other">Taken by others</em>}<i>{g.n} out</i></span>
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="ivc-grid" hidden={choosing}>
                {tab === 'eq' && eqCards.map(i => {
                  const line = { k: 'eq', id: i.id }
                  const taken = inCart.has(keyOf(line))
                  const off = mode === 'out' && !canOut(i)
                  const st = mode === 'in' ? (i.holder_id === memberId ? 'Yours' : `By ${memberName(i.holder_id).split(' ')[0]}`) : i.status === 'site' ? `${data.siteMap.get(i.site_id)?.is_trip ? 'On' : 'At'} ${siteName(i.site_id)}` : i.status === 'issued' ? `With ${memberName(i.holder_id).split(' ')[0]}` : ITEM_STATUS[i.status]?.label
                  return (
                    <div key={i.id} className={`ivc-card${taken ? ' in' : ''}${off ? ' off' : ''}`} {...dragProps(line, off || taken)} title={off ? `${ITEM_STATUS[i.status]?.label} — can't check out` : undefined}>
                      <div className="ivc-ph">
                        {i.photo_url ? <img src={i.photo_url} alt="" loading="lazy" draggable={false} /> : <CatIcon category={i.category} size={34} />}
                        <span className="ivc-tag">{i.tag}</span>
                        <span className={`ivc-st ${i.status}`}>{st}</span>
                        {taken && <span className="ivc-incart">In cart</span>}
                      </div>
                      <div className="ivc-cb"><b>{i.name}</b><small>{i.serial_no ? `SN ${i.serial_no}` : [i.brand, i.model].filter(Boolean).join(' ') || catLabel(i.category)}</small></div>
                      {!taken && !off && <button type="button" className="ivc-add" onClick={() => add(line)} aria-label={`Add ${i.tag}`}><Plus size={16} /></button>}
                    </div>
                  )
                })}
                {tab === 'cons' && consCards.map(({ key, c, o, line, off }) => {
                  const taken = inCart.has(key)
                  return (
                    <div key={key} className={`ivc-card${taken ? ' in' : ''}${off ? ' off' : ''}`} {...dragProps(line, off || taken)}>
                      <div className="ivc-ph">
                        {c.photo_url ? <img src={c.photo_url} alt="" loading="lazy" draggable={false} /> : <CatIcon category={c.category} size={34} />}
                        {c.code && <span className="ivc-tag">{c.code}</span>}
                        <span className={`ivc-st ${o ? 'site' : off ? 'lost' : 'store'}`}>{o ? `${o.qty} ${c.unit} at site` : off ? 'Out of stock' : `${Number(c.qty)} ${c.unit}`}</span>
                        {taken && <span className="ivc-incart">In cart</span>}
                      </div>
                      <div className="ivc-cb"><b>{c.name}</b><small>{o ? `${siteName(o.site_id)} · since ${fmtDate(o.since)}` : `${Number(c.qty)} ${c.unit} in store`}</small></div>
                      {!taken && !off && <button type="button" className="ivc-add" onClick={() => add(line)} aria-label={`Add ${c.name}`}><Plus size={16} /></button>}
                    </div>
                  )
                })}
                {(tab === 'eq' ? eqCards : consCards).length === 0 && (
                  <p className="ivc-none">{mode === 'in' ? 'Nothing out here.' : s ? 'Nothing matches.' : 'Nothing yet.'}</p>
                )}
              </div>
            </section>

            {/* ── Right: cart ── */}
            <aside className={`ivc-cart${sheet ? ' open' : ''}`}>
              <button type="button" className="ivc-mbar" onClick={() => setSheet(v => !v)}>
                <ShoppingCart size={18} /><b>{cart.length ? `${cart.length} in cart — tap to review` : 'Cart empty'}</b><ChevronUp size={18} className="ivc-chev" />
              </button>

              <div className="ivc-dest">
                {mode === 'out' && target === 'site' && (
                  <div className="ivc-mseg" role="group" aria-label="Where to">
                    <button type="button" className={!multi ? 'on' : ''} onClick={() => setMulti(false)}>One site</button>
                    <button type="button" className={multi ? 'on' : ''} onClick={() => setMulti(true)}><MapPinned size={14} /> Trip · several sites</button>
                  </div>
                )}
                {mode === 'out' && target === 'site' && !multi && (
                  <label><span>Site</span>
                    <select className="x-select" value={siteId} onChange={e => setSiteId(e.target.value)}>
                      <option value="">Choose a site…</option>
                      {data.activeSites.map(x => <option key={x.id} value={x.id}>{siteLabel(x)}</option>)}
                      {data.openTrips?.length > 0 && (
                        <optgroup label="Trips still out (add more to them)">
                          {data.openTrips.map(t => <option key={t.id} value={t.id}>{t.site_name} · {t.trip_sites.length} sites</option>)}
                        </optgroup>
                      )}
                    </select>
                  </label>
                )}
                {trip && (
                  <div className="ivc-trip">
                    {!data.tripsReady && <p className="ivc-ferr">Trips need a database update — run sql/migrate-inventory-trips.sql in Supabase first.</p>}
                    <label><span>Trip name</span>
                      <input className="x-control" value={tripName} onChange={e => setTripName(e.target.value)} placeholder={tripLabel || 'e.g. Perlis trip'} />
                    </label>
                    <div className="ivc-tsites">
                      <span>Sites on this trip{tripSites.length ? ` · ${tripSites.length} ticked` : ''}</span>
                      {data.activeSites.length > 6 && <input className="x-control" value={siteQ} onChange={e => setSiteQ(e.target.value)} placeholder="Find a site…" />}
                      <div className="ivc-tlist">
                        {siteChoices.map(x => {
                          const on = tripIds.includes(x.id)
                          return (
                            <button key={x.id} type="button" className={`ivc-trow${on ? ' on' : ''}`} onClick={() => toggleTripSite(x.id)} aria-pressed={on}>
                              <span className="ivc-box">{on && <Check size={12} />}</span>
                              <b>{x.site_name}</b>
                              <small>{siteLabel(x).slice(x.site_name.length).trim().replace(/^\(|\)$/g, '')}</small>
                            </button>
                          )
                        })}
                        {siteChoices.length === 0 && <p className="ivc-none">No site matches.</p>}
                      </div>
                    </div>
                    {span && <p className="ivc-tsum"><b>{tripLabel}</b>{tripSites.length} site{tripSites.length === 1 ? '' : 's'} · {fmtDate(span.start)} – {fmtDate(span.end)} · due back after the last site. Returned and counted as one.</p>}
                  </div>
                )}
                {mode === 'out' && target === 'person' && (
                  <label><span>Issued to</span>
                    <select className="x-select" value={person} onChange={e => setPerson(e.target.value)}>
                      <option value="">Choose…</option>
                      {activeMembers(data.members).map(m => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                    </select>
                  </label>
                )}
                <div className="ivc-me">
                  <span className="ivc-av">{me?.avatar_url ? <img src={me.avatar_url} alt="" /> : (me?.short_name || me?.full_name || 'You').slice(0, 2).toUpperCase()}</span>
                  <div><b>{me?.full_name || 'You'}</b><small>{mode === 'out' ? (target === 'site' ? 'Taking out under your name' : 'Issued by you') : 'Returning under your name'} · dated {fmtDate(todayIso(), true)}</small></div>
                </div>
              </div>

              <div className={`ivc-drop${over ? ' over' : ''}`} {...dropProps}>
                {cart.length === 0 && (
                  <div className="ivc-empty"><ShoppingCart size={30} />{choosing ? <b>Choose a site first</b> : <><b>Drag {mode === 'out' ? 'equipment' : 'what came back'} here</b>or tap + on a card</>}</div>
                )}
                {cart.map(l => {
                  const key = keyOf(l)
                  if (l.k === 'eq') {
                    const i = itemById.get(l.id)
                    if (!i) return null
                    return (
                      <div key={key} className="ivc-ln">
                        <span className="ivc-mini">{i.photo_url ? <img src={i.photo_url} alt="" /> : <CatIcon category={i.category} size={18} />}</span>
                        <div className="ivc-t"><b>{i.tag} · {i.name}</b><small>{i.serial_no ? `SN ${i.serial_no}` : catLabel(i.category)}{isOut(i) ? ` · ${mode === 'out' ? 'moving from' : 'from'} ${i.site_id ? siteName(i.site_id) : memberName(i.holder_id)}` : ''}</small></div>
                        <button type="button" className="ivc-rm" onClick={() => remove(key)} aria-label={`Remove ${i.tag}`}><X size={15} /></button>
                      </div>
                    )
                  }
                  const c = consById.get(l.id)
                  if (!c) return null
                  const max = l.siteId ? Number(l.out) : Number(c.qty)
                  const hit = warnKey === key
                  const used = l.siteId ? r2(Number(l.out) - (Number(l.qty) || 0)) : 0
                  return (
                    <div key={key} className={`ivc-ln${hit ? ' bad' : ''}`}>
                      <span className="ivc-mini">{c.photo_url ? <img src={c.photo_url} alt="" /> : <CatIcon category={c.category} size={18} />}</span>
                      <div className="ivc-t">
                        <b>{c.name}</b>
                        {hit
                          ? <small className="ivc-err">{l.siteId ? `Only ${l.out} ${c.unit} went to this site` : `Not enough stock — only ${Number(c.qty)} ${c.unit} in store`}</small>
                          : l.siteId
                            ? <small>Took {l.out} {c.unit} · {l.qty === '' ? 'how many came back?' : used > 0 ? `${used} ${c.unit} ${finished ? 'used' : 'stays on site'}` : 'all back'}</small>
                            : <small>{Number(c.qty)} {c.unit} in store</small>}
                      </div>
                      <div className="ivc-qty" title={l.siteId ? 'Brought back' : 'Taking'}>
                        <button type="button" onClick={() => setQty(l, Math.max(0, r2((Number(l.qty) || 0) - 1)))} aria-label="Less"><Minus size={13} /></button>
                        <input type="number" min="0" step="any" value={l.qty} placeholder={l.siteId ? 'Back' : ''} onChange={e => setQty(l, e.target.value)} aria-label={l.siteId ? 'Brought back' : 'Quantity'} />
                        <button type="button" className={Number(l.qty) >= max ? 'max' : ''} onClick={() => setQty(l, r2((Number(l.qty) || 0) + 1))} aria-label="More"><Plus size={13} /></button>
                      </div>
                      <button type="button" className="ivc-rm" onClick={() => remove(key)} aria-label="Remove"><X size={15} /></button>
                    </div>
                  )
                })}
              </div>

              {alreadyN > 0 && (
                <details className="ivc-already">
                  <summary>
                    <b>Already at {site?.site_name || 'this site'}: {alreadyN}</b>
                    <span>{cart.length ? 'New lines join this list — one list to return' : 'Add items to join this list'}</span>
                  </summary>
                  <ul>
                    {alreadyEq.map(i => <li key={i.id}><b>{i.tag}</b> {i.name}<small>{i.holder_id && i.holder_id !== memberId ? `by ${memberName(i.holder_id).split(' ')[0]}` : ''}</small></li>)}
                    {alreadyCons.map(o => <li key={o.consumable_id}><b>{Number(o.qty)} {consById.get(o.consumable_id)?.unit}</b> {consById.get(o.consumable_id)?.name}<small>since {fmtDate(o.since)}</small></li>)}
                  </ul>
                </details>
              )}

              {(moving.length > 0 || clashes.length > 0) && (
                <div className="ivc-warn">
                  {moving.length > 0 && <div><b>{moving.map(i => i.tag).join(', ')}</b> {moving.length === 1 ? 'is' : 'are'} out now — checking out moves {moving.length === 1 ? 'it' : 'them'} here.</div>}
                  {clashes.map(({ i, b }) => <div key={b.id}><b>{i.tag}</b> is booked for {siteName(b.site_id)} from {fmtDate(b.start_date)}.</div>)}
                </div>
              )}

              <div className="ivc-extra">
                {mode === 'in' && consLines.length > 0 && (
                  <label className="iv-check">
                    <input type="checkbox" checked={finished} onChange={e => setFinished(e.target.checked)} />
                    <span><b>{data.siteMap.get(from)?.is_trip ? 'Trip finished' : 'Done at this site'}</b> — consumables not brought back count as used{data.siteMap.get(from)?.is_trip ? ' on the trip' : ''}</span>
                  </label>
                )}
                {mode === 'in' && eqLines.length > 0 && (
                  <div className="ivc-cond">
                    <span>Condition</span>
                    {[['ok', 'All OK'], ['damaged', 'Damaged'], ['lost', 'Lost']].map(([k, label]) => (
                      <button key={k} type="button" className={condition === k ? `on ${k}` : ''} onClick={() => setCondition(k)}>{condition === k && <Check size={12} />}{label}</button>
                    ))}
                  </div>
                )}
                {mode === 'in' && eqLines.length > 0 && condition === 'damaged' && (
                  <input className="x-control" value={fault} onChange={e => setFault(e.target.value)} placeholder="What is damaged? (opens a fault, item goes to Repair)" />
                )}
                <div className="ivc-note">
                  <input className="x-control" value={note} onChange={e => setNote(e.target.value)} placeholder={mode === 'out' ? 'Note (optional) — e.g. charger included' : 'Note (optional)'} />
                  <FileButton label={photo ? 'Change' : 'Photo'} folder="moves" onUploaded={setPhoto} />
                  {photo && <img src={photo} alt="" className="iv-thumb" />}
                </div>
              </div>

              <footer className="ivc-ft">
                {error && <p className="ivc-ferr" role="alert">{error}</p>}
                <div className="ivc-sum">
                  <span>{eqLines.length} equipment · {consLines.length} consumable{consLines.length === 1 ? '' : 's'}</span>
                  <b>{mode === 'out' ? (target === 'site' ? (trip ? (tripSites.length ? `${tripLabel} · ${tripSites.length} sites` : '') : site?.site_name || '') : person ? memberName(person) : '') : ''}</b>
                </div>
                <button type="button" className="ivc-go" disabled={busy || !cart.length} onClick={save}>{goLabel}</button>
              </footer>
            </aside>
          </div>
        </div>
      </div>
      {scan && <QrScanner keepOpen title="Scan items" confirm={describeScan} onResult={onScan} onClose={() => setScan(false)} />}
    </>
  )
}
