import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeftRight, Boxes, ChevronDown, FileSpreadsheet, Tags, MapPin, Package, Plus, QrCode, Wrench,
} from 'lucide-react'
import { Button, Card, ErrorState, LoadingState, Page, PageHeader, StatCard, Tabs } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { cachedPage, rememberPage } from '../utils/pageCache'
import { toast } from '../utils/toast'
import { useTabParam } from '../utils/useTabParam'
import Board from './inventory/Board'
import { Bookings, Maintenance } from './inventory/Care'
import {
  BookingForm, CategoryManager, CloseRepairForm, ConsumableForm, FaultForm, ItemForm, PlanForm, ServiceForm, StockForm,
} from './inventory/Forms'
import ImportStock from './inventory/ImportStock'
import ItemDrawer from './inventory/ItemDrawer'
import { Consumables, Register } from './inventory/Lists'
import MoveModal from './inventory/MoveModal'
import { QrLabels, QrScanner } from './inventory/QrTools'
import { MoveLog, Reports, StockTake } from './inventory/Records'
import { isLow, isOut, isOverdue, loadInventory, planState, runReminders, todayIso } from './inventory/invModel'
import './Inventory.css'

// Inventory — everything the team owns: equipment out at which site, maintenance, consumables.
// Layout "B · Site board" is the home tab. Data model: sql/setup-inventory.sql.

const TAB_KEYS = ['board', 'equipment', 'consumables', 'maintenance', 'bookings', 'log', 'stocktake', 'reports']
let remindersRan = false

export default function Inventory() {
  const { memberId, isZairul } = useAuth()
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
  const [tab, setTab] = useTabParam(TAB_KEYS, 'board')
  const [params, setParams] = useSearchParams()

  const [drawerId, setDrawerId] = useState(null)
  const [move, setMove] = useState(null)
  const [form, setForm] = useState(null)
  const [labels, setLabels] = useState(null)
  const [scan, setScan] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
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
    move: initial => setMove(initial || {}),
    form: f => setForm(f),
    labels: items => setLabels(items),
    warn: msg => toast(msg, { tone: 'warn' }),
  }), [])

  const stats = useMemo(() => {
    if (!data) return null
    const today = todayIso()
    const out = data.items.filter(isOut)
    const byId = new Map(data.items.map(i => [i.id, i]))
    return {
      store: data.items.filter(i => i.status === 'store').length,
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
    if (!it) return toast(`No item with tag ${tag}`, { tone: 'err' })
    setScan(false)
    setDrawerId(it.id)
  }

  const missingTables = error && /relation .* does not exist|schema cache|inv_/i.test(error.message || '')
  const drawerItem = data && (drawerId ? data.items.find(i => i.id === drawerId) : wantTag ? data.items.find(i => i.tag === wantTag) : null)

  return (
    <Page className={data ? 'iv iv-lock' : 'iv'}>
      <PageHeader
        title="Inventory"
        subtitle={data ? <><b>{data.items.filter(i => i.status !== 'retired').length}</b> equipment · <b>{data.consumables.length}</b> consumables</> : 'Equipment, maintenance and consumables'}
        actions={data && (
          <>
            <Button icon={QrCode} onClick={() => setScan(true)}>Scan</Button>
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
            <Button variant="primary" icon={ArrowLeftRight} onClick={() => setMove({})}>Check out / return</Button>
          </>
        )}
      />

      {loading && !data && <Card><LoadingState rows={6} /></Card>}
      {wantTag && data && !drawerItem && <div className="iv-warn" style={{ marginBottom: 12 }}>No item with tag <b>{wantTag}</b>. <button className="iv-link" onClick={closeDrawer}>Dismiss</button></div>}
      {error && !data && (missingTables
        ? <Card><ErrorState title="Inventory isn't set up yet" onRetry={reload}>Run <b>sql/setup-inventory.sql</b> in Supabase (SQL Editor → New query → Run), then try again.</ErrorState></Card>
        : <Card><ErrorState onRetry={reload}>{error.message}</ErrorState></Card>)}

      {data && (
        <>
          <div className="x-stats iv-stats">
            <StatCard icon={Package} tone="success" value={stats.store} label="In store" onClick={() => setTab('board')} />
            <StatCard icon={MapPin} tone="info" value={stats.out} label={stats.late ? `Out · ${stats.late} overdue` : `Out at ${stats.outSites} site${stats.outSites === 1 ? '' : 's'}`} onClick={() => setTab('board')} />
            <StatCard icon={Wrench} tone={stats.due || stats.faults ? 'warning' : 'neutral'} value={stats.due + stats.faults} label={`Service due · ${stats.faults} fault${stats.faults === 1 ? '' : 's'}`} onClick={() => setTab('maintenance')} />
            <StatCard icon={AlertTriangle} tone={stats.low ? 'danger' : 'neutral'} value={stats.low} label="Low stock" onClick={() => setTab('consumables')} />
          </div>

          <Card className="iv-main">
            <Tabs active={tab} onChange={setTab} className="iv-tabs" tabs={[
              { key: 'board', label: 'Board' },
              { key: 'equipment', label: 'Equipment', count: data.items.filter(i => i.status !== 'retired').length },
              { key: 'consumables', label: 'Consumables', count: stats.low || undefined },
              { key: 'maintenance', label: 'Maintenance', count: stats.due + stats.faults || undefined },
              { key: 'bookings', label: 'Bookings', count: data.bookings.length || undefined },
              { key: 'log', label: 'Movement log' },
              { key: 'stocktake', label: 'Stock take' },
              { key: 'reports', label: 'Reports' },
            ]} />
            <div className="iv-body">
            {tab === 'board' && <Board data={data} ui={ui} />}
            {tab === 'equipment' && <Register data={data} ui={ui} />}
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

      {drawerItem && <ItemDrawer item={drawerItem} data={data} memberId={memberId} isAdmin={isZairul} ui={ui} onClose={closeDrawer} onChanged={reload} />}
      {move && data && <MoveModal data={data} memberId={memberId} initial={move} onClose={() => setMove(null)} onSaved={done} />}
      {form && data && <FormSwitch form={form} data={data} memberId={memberId} isAdmin={isZairul} onClose={() => setForm(null)} onSaved={done} />}
      {labels && <QrLabels items={labels} onClose={() => setLabels(null)} />}
      {scan && <QrScanner onResult={onScan} onClose={() => setScan(false)} />}
    </Page>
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
