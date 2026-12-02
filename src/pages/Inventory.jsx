import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, ArrowDownLeft, ArrowUp, ArrowUpRight, Boxes, CalendarClock, ChevronDown, ChevronRight, FileSpreadsheet, Tags, MapPin, Package, Plus, Printer, QrCode,
  Warehouse, Wrench,
} from 'lucide-react'
import { Button, Card, ErrorState, LoadingState, Page, PageHeader, Tabs } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { cachedPage, rememberPage } from '../utils/pageCache'
import { toast } from '../utils/toast'
import { useTabParam } from '../utils/useTabParam'
import { useViewport } from '../utils/useViewport'
import Board from './inventory/Board'
import { Bookings, Maintenance } from './inventory/Care'
import {
  BookingForm, CategoryManager, CloseRepairForm, ConsumableForm, FaultForm, ItemForm, PlanForm, ServiceForm, StockForm,
} from './inventory/Forms'
import ImportStock from './inventory/ImportStock'
import ConsDrawer from './inventory/ConsDrawer'
import ItemDrawer from './inventory/ItemDrawer'
import { Consumables, Register } from './inventory/Lists'
import MoveModal from './inventory/MoveModal'
import PrintList from './inventory/PrintList'
import { QrLabels, QrScanner } from './inventory/QrTools'
import { MoveLog, Reports, StockTake } from './inventory/Records'
import { consLabel, isLow, isOut, isOverdue, loadInventory, planState, runReminders, todayIso } from './inventory/invModel'
import './Inventory.css'

// Inventory — everything the team owns: equipment out at which site, maintenance, consumables.
// Layout "B · Site board" is the home tab. Data model: sql/setup-inventory.sql.

const TAB_KEYS = ['board', 'equipment', 'consumables', 'maintenance', 'bookings', 'log', 'stocktake', 'reports']
// On a phone only the field jobs: what's at each site, and the two lists. The rest is PC only.
const PHONE_TABS = ['board', 'equipment', 'consumables']
let remindersRan = false

export default function Inventory() {
  const { memberId, isZairul } = useAuth()
  const { isMobile: phone } = useViewport()
  const [data, setData] = useState(() => cachedPage('inventory') || null)
  const [loading, setLoading] = useState(() => !cachedPage('inventory'))
  const [error, setError] = useState(null)

  // Height of the app top bar, so the locked page fills exactly the rest of the screen
  useEffect(() => {
    const measure = () => {
      const main = document.querySelector('main.xt-main')
      if (main) document.documentElement.style.setProperty('--iv-top', `${Math.max(0, main.getBoundingClientRect().top + window.scrollY)}px`)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const [rawTab, setTab] = useTabParam(TAB_KEYS, 'board')
  const tab = phone && !PHONE_TABS.includes(rawTab) ? 'board' : rawTab
  const [params, setParams] = useSearchParams()

  const [drawerId, setDrawerId] = useState(null)
  const [consId, setConsId] = useState(null)
  // The dashboard's Check out / Return buttons arrive as ?move=out|in — open that screen straight away
  // A Sites card's inventory chip adds &site=ID so check out opens with that site picked
  const [move, setMove] = useState(() => {
    const m = params.get('move'), s = params.get('site')
    return m === 'out' || m === 'in' ? { mode: m, ...(s ? { siteId: s } : {}) } : null
  })
  useEffect(() => {
    if (params.get('move')) setParams(prev => { const n = new URLSearchParams(prev); n.delete('move'); n.delete('site'); return n }, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on arrival
  const [form, setForm] = useState(null)
  const [labels, setLabels] = useState(null)
  const [printOpen, setPrintOpen] = useState(false)
  const [scan, setScan] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [listInit, setListInit] = useState(null)
  const addRef = useRef(null)

  const apply = useCallback(d => {
    setData(d); rememberPage('inventory', d); setError(null); setLoading(false)
    if (!remindersRan) { remindersRan = true; runReminders(d) }
  }, [])
  const fail = useCallback(err => { setError(err); setLoading(false) }, [])
  const reload = useCallback(() => loadInventory().then(apply, fail), [apply, fail])
  useEffect(() => {
    let alive = true
    loadInventory().then(d => alive && apply(d), err => alive && fail(err))
    return () => { alive = false }
  }, [apply, fail])

  // A QR label opens /inventory?item=TAG — the panel opens straight from the link
  const wantTag = params.get('item')?.toUpperCase()
  function closeDrawer() {
    setDrawerId(null)
    if (wantTag) setParams(prev => { const n = new URLSearchParams(prev); n.delete('item'); return n }, { replace: true })
  }

  useEffect(() => {
    if (!addOpen) return undefined
    const close = e => { if (!addRef.current?.contains(e.target)) setAddOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [addOpen])

  const done = useCallback(() => { setMove(null); setForm(null); reload() }, [reload])

  const ui = useMemo(() => ({
    drawer: id => setDrawerId(id),
    cons: id => setConsId(id),
    move: initial => setMove(initial || {}),
    form: f => setForm(f),
    labels: items => setLabels(items),
    consLabels: list => setLabels(list.filter(c => c.code).map(consLabel)),
    warn: msg => toast(msg, { tone: 'warn' }),
    tab: key => setTab(key),
    // Open the Equipment list pre-filtered, e.g. { q: 'GPR SIR-4000', status: 'store' }
    list: init => { setListInit({ ...init, n: Date.now() }); setTab('equipment') },
  }), [setTab])

  const stats = useMemo(() => {
    if (!data) return null
    const today = todayIso()
    const out = data.items.filter(isOut)
    const byId = new Map(data.items.map(i => [i.id, i]))
    return {
      store: data.items.filter(i => i.status === 'store').length,
      newStore: data.moves.filter(m => m.item_id && ['in', 'return', 'repair_in', 'found'].includes(m.kind) && m.created_at?.slice(0, 10) === today).length,
      atSite: data.items.filter(i => i.status === 'site').length,
      repair: data.items.filter(i => i.status === 'repair').length,
      out: out.length,
      outSites: new Set(out.map(i => i.site_id).filter(Boolean)).size,
      late: data.items.filter(i => isOverdue(i, today)).length,
      due: data.plans.filter(p => { const it = byId.get(p.item_id); return it && !['retired', 'lost'].includes(it.status) && planState(p, it, today).state !== 'ok' }).length,
      faults: data.logs.filter(l => l.status === 'open').length,
      low: data.consumables.filter(isLow).length,
    }
  }, [data])

  function onScan(tag) {
    const it = data?.items.find(i => i.tag === tag)
    const c = !it && codeCons(tag)
    if (!it && !c) return toast(`No item with tag ${tag}`, { tone: 'err' })
    setScan(false)
    if (it) setDrawerId(it.id); else setConsId(c.id)
  }

  const missingTables = error && /relation .* does not exist|schema cache|inv_/i.test(error.message || '')
  const drawerItem = data && (drawerId ? data.items.find(i => i.id === drawerId) : wantTag ? data.items.find(i => i.tag === wantTag) : null)
  // A consumable's QR label carries its Product ID (code) the same way
  const codeCons = code => data?.consumables.find(c => c.code && c.code.toUpperCase() === code)
  const wantCons = data && wantTag && !drawerItem && !drawerId ? codeCons(wantTag) : null
  const drawerCons = data && (consId ? data.consumables.find(c => c.id === consId) : wantCons)

  return (
    <Page className={data ? 'iv iv-lock' : 'iv'}>
      <PageHeader
        title="Inventory"
        subtitle={phone ? undefined : 'Live overview of sites, stock and equipment status'}
        actions={data && !phone && (
          <>
            <Button icon={QrCode} onClick={() => setScan(true)}>Scan</Button>
            <Button icon={Printer} onClick={() => setPrintOpen(true)}>Print</Button>
            <div ref={addRef} className="iv-addmenu">
              <Button icon={Plus} onClick={() => setAddOpen(o => !o)} aria-expanded={addOpen}>Add <ChevronDown size={14} /></Button>
              {addOpen && (
                <div className="iv-menu" role="menu">
                  <button role="menuitem" onClick={() => { setAddOpen(false); setForm({ type: 'item' }) }}><Package size={15} />Equipment, vehicle or PPE</button>
                  <button role="menuitem" onClick={() => { setAddOpen(false); setForm({ type: 'consumable' }) }}><Boxes size={15} />Consumable</button>
                  <button role="menuitem" onClick={() => { setAddOpen(false); setForm({ type: 'import' }) }}><FileSpreadsheet size={15} />Import from Excel</button>
                  <button role="menuitem" onClick={() => { setAddOpen(false); setForm({ type: 'categories' }) }}><Tags size={15} />Categories</button>
                </div>
              )}
            </div>
            <Button icon={ArrowDownLeft} onClick={() => setMove({ mode: 'in' })}>Return</Button>
            <Button variant="primary" icon={ArrowUpRight} onClick={() => setMove({ mode: 'out' })}>Check out</Button>
          </>
        )}
      />

      {loading && !data && <Card><LoadingState rows={6} /></Card>}
      {wantTag && data && !drawerItem && !wantCons && <div className="iv-warn" style={{ marginBottom: 12 }}>No item with tag <b>{wantTag}</b>. <button className="iv-link" onClick={closeDrawer}>Dismiss</button></div>}
      {error && !data && (missingTables
        ? <Card><ErrorState title="Inventory isn't set up yet" onRetry={reload}>Run <b>sql/setup-inventory.sql</b> in Supabase (SQL Editor → New query → Run), then try again.</ErrorState></Card>
        : <Card><ErrorState onRetry={reload}>{error.message}</ErrorState></Card>)}

      {data && phone && (
        <>
          <div className="iv-pacts">
            <button type="button" className="pri" onClick={() => setMove({ mode: 'out' })}><ArrowUpRight size={20} />Check out</button>
            <button type="button" onClick={() => setMove({ mode: 'in' })}><ArrowDownLeft size={20} />Return</button>
            <button type="button" onClick={() => setScan(true)}><QrCode size={20} />Scan</button>
          </div>
          <div className="iv-pstats">
            <button type="button" onClick={() => ui.list({ status: 'store' })}><b>{stats.store}</b><small>In store</small></button>
            <button type="button" onClick={() => setTab('board')}><b>{stats.atSite}</b><small>At sites</small></button>
            {stats.late > 0 && <button type="button" className="warn" onClick={() => setTab('board')}><b>{stats.late}</b><small>Not returned</small></button>}
            <button type="button" className={stats.repair ? 'warn' : ''} onClick={() => ui.list({ status: 'repair' })}><b>{stats.repair}</b><small>Under repair</small></button>
            <button type="button" className={stats.low ? 'warn' : ''} onClick={() => setTab('consumables')}><b>{stats.low}</b><small>Low stock</small></button>
          </div>
          <div className="iv-pseg" role="tablist">
            {[['board', 'Sites'], ['equipment', 'Equipment'], ['consumables', 'Consumables']].map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
          <div className="iv-pbody">
            {tab === 'board' && <Board data={data} ui={ui} phone />}
            {tab === 'equipment' && <Register key={listInit?.n || 0} data={data} ui={ui} init={listInit} phone />}
            {tab === 'consumables' && <Consumables data={data} ui={ui} phone />}
          </div>
        </>
      )}

      {data && !phone && (
        <>
          <div className="iv-tops">
            <Kpi tone="blue" icon={Warehouse} value={stats.store} label="In store" extra={stats.newStore > 0 && <span className="iv-top-up" title="Returned to store today"><ArrowUp size={12} />{stats.newStore}</span>} onClick={() => setTab('board')} />
            <Kpi tone="purple" icon={MapPin} value={stats.atSite} label={stats.late ? `At sites · ${stats.late} not returned` : 'At sites'} onClick={() => ui.list({ status: 'site' })} />
            <Kpi tone="orange" icon={Wrench} value={stats.repair} label="Under repair" onClick={() => setTab('maintenance')} />
            <Kpi tone="yellow" icon={CalendarClock} value={stats.due} label="Maintenance due" onClick={() => setTab('maintenance')} />
            <Kpi tone="red" icon={AlertTriangle} value={stats.low} label="Low stock" onClick={() => setTab('consumables')} />
          </div>

          <Card className="iv-main">
            <Tabs active={tab} onChange={setTab} className="iv-tabs" tabs={[
              { key: 'board', label: 'Board' },
              { key: 'equipment', label: 'Equipment', count: data.items.filter(i => i.status !== 'retired').length },
              { key: 'consumables', label: 'Consumables', count: data.consumables.length },
              { key: 'maintenance', label: 'Maintenance', count: stats.due + stats.faults || undefined },
              { key: 'bookings', label: 'Bookings', count: data.bookings.length || undefined },
              { key: 'log', label: 'Movement log' },
              { key: 'stocktake', label: 'Stock take' },
              { key: 'reports', label: 'Reports' },
            ]} />
            <div className="iv-body">
            {tab === 'board' && <Board data={data} ui={ui} />}
            {tab === 'equipment' && <Register key={listInit?.n || 0} data={data} ui={ui} init={listInit} />}
            {tab === 'consumables' && <Consumables data={data} ui={ui} />}
            {tab === 'maintenance' && <Maintenance data={data} ui={ui} />}
            {tab === 'bookings' && <Bookings data={data} ui={ui} onChanged={reload} />}
            {tab === 'log' && <MoveLog data={data} ui={ui} />}
            {tab === 'stocktake' && <StockTake data={data} memberId={memberId} onChanged={reload} />}
            {tab === 'reports' && <Reports data={data} />}
            </div>
          </Card>
        </>
      )}

      {drawerCons && <ConsDrawer consumable={drawerCons} data={data} ui={ui} phone={phone} onClose={() => { setConsId(null); if (wantCons) closeDrawer() }} />}
      {drawerItem && <ItemDrawer item={drawerItem} data={data} memberId={memberId} isAdmin={isZairul} ui={ui} phone={phone} onClose={closeDrawer} onChanged={reload} />}
      {move && data && <MoveModal data={data} memberId={memberId} initial={move} onClose={() => setMove(null)} onSaved={done} />}
      {form && data && <FormSwitch form={form} data={data} memberId={memberId} isAdmin={isZairul} onClose={() => setForm(null)} onSaved={done} />}
      {labels && <QrLabels items={labels} onClose={() => setLabels(null)} />}
      {printOpen && data && <PrintList data={data} onClose={() => setPrintOpen(false)} onLabels={items => { setPrintOpen(false); setLabels(items) }} onConsLabels={list => { setPrintOpen(false); ui.consLabels(list) }} />}
      {scan && <QrScanner onResult={onScan} onClose={() => setScan(false)} />}
    </Page>
  )
}

function Kpi({ tone, icon: Icon, value, label, extra, onClick }) {
  return (
    <button type="button" className={`iv-top ${tone}`} onClick={onClick}>
      <span className="iv-top-ic"><Icon size={20} /></span>
      <span className="iv-top-txt"><b>{value}{extra}</b><small>{label}</small></span>
      <ChevronRight size={16} className="iv-top-go" />
    </button>
  )
}

function FormSwitch({ form, data, memberId, isAdmin, onClose, onSaved }) {
  const common = { data, memberId, onClose, onSaved }
  switch (form.type) {
    case 'item': return <ItemForm {...common} item={form.item} />
    case 'consumable': return <ConsumableForm {...common} consumable={form.consumable} isAdmin={isAdmin} />
    case 'stock': return <StockForm {...common} consumable={form.consumable} mode={form.mode} />
    case 'plan': return <PlanForm {...common} item={form.item} plan={form.plan} />
    case 'service': return <ServiceForm {...common} item={form.item} plan={form.plan} />
    case 'fault': return <FaultForm {...common} item={form.item} toRepair={form.toRepair} />
    case 'closeRepair': return <CloseRepairForm {...common} log={form.log} item={form.item} />
    case 'booking': return <BookingForm {...common} itemIds={form.itemIds} />
    case 'import': return <ImportStock {...common} />
    case 'categories': return <CategoryManager {...common} />
    default: return null
  }
}
