import { useEffect, useState } from 'react'
import {
  ArrowDownLeft, ArrowUpRight, CalendarPlus, Check, FileText, Gauge, Pencil, Plus, QrCode, RotateCcw, Trash2, Wrench, X, AlertTriangle, Archive,
} from 'lucide-react'
import { Button, ConfirmDialog, StatusBadge } from '../../components/ui'
import { toast } from '../../utils/toast'
import {
  ITEM_STATUS, MOVE_LABEL, catLabel, deleteBooking, deleteItem, deletePlan, fmtDate, fmtTime, hasMeter, isCertKind, isOverdue, lateText,
  meterUnit, planKindLabel, planState, rm, setStatus, updateMeter,
} from './invModel'

// Right-hand panel with everything about one item. All dialogs it opens belong to the page (ui.*).
// phone: a bottom sheet with only Check out / Return and Report fault; editing and planning stay on the PC
export default function ItemDrawer({ item, data, memberId, isAdmin, ui, phone, onClose, onChanged }) {
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [meter, setMeter] = useState('')

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !confirm) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, confirm])

  const plans = data.plans.filter(p => p.item_id === item.id)
  const openLogs = data.logs.filter(l => l.item_id === item.id && l.status === 'open')
  const bookings = data.bookings.filter(b => b.item_id === item.id)
  const memberName = id => data.members.find(m => m.id === id)?.full_name || '—'
  const siteName = id => data.siteMap.get(id)?.site_name

  const history = [
    ...data.moves.filter(m => m.item_id === item.id).map(m => ({ at: m.created_at, kind: m.kind, cls: ['out', 'issue'].includes(m.kind) ? 'o' : ['in', 'return', 'repair_in', 'found'].includes(m.kind) ? 'i' : 's',
      title: `${MOVE_LABEL[m.kind] || m.kind}${m.site_id ? ` · ${siteName(m.site_id) || 'site'}` : ''}`,
      sub: [m.member_id && memberName(m.member_id), m.condition && m.condition !== 'ok' && m.condition, m.note, m.by_id && `logged by ${memberName(m.by_id)}`].filter(Boolean).join(' · '), photo: m.photo_url })),
    ...data.logs.filter(l => l.item_id === item.id).map(l => ({ at: l.done_on, kind: l.kind, cls: 's',
      title: `${l.kind === 'fault' ? 'Fault' : l.kind === 'repair' ? 'Repair' : l.kind === 'calibration' ? 'Calibration' : 'Service'}: ${l.title}`,
      sub: [l.status === 'open' ? 'open' : l.closed_on && `fixed ${fmtDate(l.closed_on)}`, l.vendor, l.cost != null && rm(l.cost), l.meter_at != null && `${l.meter_at} ${meterUnit(item)}`, l.note].filter(Boolean).join(' · '), photo: l.doc_url })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 40)

  async function act(fn, msg) {
    setBusy(true)
    try { await fn(); if (msg) toast(msg); onChanged() } catch (err) { toast(err.message, { tone: 'err' }) }
    setBusy(false)
  }

  const late = isOverdue(item)
  return (
    <>
      <div className={`iv-dr-bg${phone ? ' sheet' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
        <aside className="iv-dr" role="dialog" aria-modal="true" aria-label={`${item.tag} ${item.name}`}>
          <div className="iv-dr-hero">
            {item.photo_url && <img src={item.photo_url} alt="" />}
            <div className="iv-dr-top">
              <span className="iv-dr-tag">{catLabel(item.category)} · {item.tag}</span>
              <button className="iv-dr-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
            </div>
            <h2>{item.name}</h2>
            <p>{[item.brand, item.model].filter(Boolean).join(' ') || item.notes || ''}</p>
          </div>

          <div className="iv-dr-where">
            <StatusBadge map={ITEM_STATUS} value={item.status} />
            {item.status === 'site' && <span><b>{siteName(item.site_id) || 'Site'}</b> · {memberName(item.holder_id)} · since {fmtDate(item.out_since)}</span>}
            {item.status === 'site' && data.siteMap.get(item.site_id)?.is_trip && (
              <span className="iv-dr-trip">Trip · {data.siteMap.get(item.site_id).trip_sites.map(s => `${s.site_name} (${fmtDate(s.scheduled_date)})`).join(' → ')} · due back after {fmtDate(data.siteMap.get(item.site_id).end_date)}</span>
            )}
            {item.status === 'issued' && <span>With <b>{memberName(item.holder_id)}</b> since {fmtDate(item.out_since)}</span>}
            {item.status === 'store' && <span>{item.store_spot || 'Store'}</span>}
            {late && <StatusBadge tone="danger">{lateText(item)} — not returned</StatusBadge>}
          </div>

          {phone ? (
            <div className="iv-dr-acts iv-dr-pacts">
              {item.status === 'store' && <Button variant="primary" icon={ArrowUpRight} onClick={() => ui.move({ mode: 'out', itemIds: [item.id] })}>Check out</Button>}
              {(item.status === 'site' || item.status === 'issued') && <Button variant="primary" icon={ArrowDownLeft} onClick={() => ui.move({ mode: 'in', itemIds: [item.id] })}>Return</Button>}
              {!['repair', 'retired', 'lost'].includes(item.status) && <Button icon={AlertTriangle} onClick={() => ui.form({ type: 'fault', item })}>Report fault</Button>}
            </div>
          ) : (
          <div className="iv-dr-acts">
            {item.status === 'store' && <Button variant="primary" icon={ArrowUpRight} onClick={() => ui.move({ mode: 'out', itemIds: [item.id] })}>Check out</Button>}
            {(item.status === 'site' || item.status === 'issued') && <Button variant="primary" icon={ArrowDownLeft} onClick={() => ui.move({ mode: 'in', itemIds: [item.id] })}>Return</Button>}
            {item.status === 'repair' && <Button variant="primary" icon={Check} disabled={busy} onClick={() => openLogs[0] ? ui.form({ type: 'closeRepair', log: openLogs[0], item }) : act(() => setStatus(item, 'store', 'repair_in', memberId), 'Back in store')}>Back from repair</Button>}
            {item.status === 'lost' && <Button variant="primary" icon={RotateCcw} disabled={busy} onClick={() => act(() => setStatus(item, 'store', 'found', memberId), 'Marked found')}>Found it</Button>}
            {item.status === 'retired' && <Button icon={RotateCcw} disabled={busy} onClick={() => act(() => setStatus(item, 'store', null, memberId), 'Back in use')}>Bring back</Button>}
            {!['repair', 'retired', 'lost'].includes(item.status) && <Button icon={AlertTriangle} onClick={() => ui.form({ type: 'fault', item })}>Report fault</Button>}
            {item.status === 'store' && <Button icon={Wrench} onClick={() => ui.form({ type: 'fault', item, toRepair: true })}>Send to repair</Button>}
            {!['retired', 'lost'].includes(item.status) && <Button icon={CalendarPlus} onClick={() => ui.form({ type: 'booking', itemIds: [item.id] })}>Book</Button>}
            <Button icon={QrCode} onClick={() => ui.labels([item])}>Label</Button>
            <Button icon={Pencil} onClick={() => ui.form({ type: 'item', item })}>Edit</Button>
          </div>
          )}

          <dl className="iv-dr-kv">
            <div><dt>Serial no.</dt><dd>{item.serial_no || '—'}</dd></div>
            <div><dt>Condition</dt><dd>{item.condition || 'Not checked'}</dd></div>
            <div><dt>Registered to Xradar</dt><dd>{item.registered_on ? fmtDate(item.registered_on, true) : 'Not known'}</dd></div>
            <div><dt>Location in store</dt><dd>{item.store_spot || '—'}</dd></div>
            <div><dt>Added</dt><dd>{fmtDate(item.created_at, true)}{item.created_by ? ` · by ${memberName(item.created_by)}` : ''}</dd></div>
            {item.purchase_price != null && <div><dt>Cost</dt><dd>{rm(item.purchase_price)}</dd></div>}
            {item.size && <div><dt>Size</dt><dd>{item.size}</dd></div>}
            {hasMeter(item) && (
              <div className="wide"><dt>Meter</dt><dd>
                <form className="iv-meter" onSubmit={e => { e.preventDefault(); if (meter !== '') act(() => updateMeter(item, meter), 'Meter updated').then(() => setMeter('')) }}>
                  <Gauge size={14} /><b>{item.meter ?? '—'} {meterUnit(item)}</b>
                  <input className="x-control" type="number" step="0.1" placeholder="New reading" value={meter} onChange={e => setMeter(e.target.value)} />
                  <Button size="sm" type="submit" disabled={meter === '' || busy}>Update</Button>
                </form>
              </dd></div>
            )}
            {item.notes && <div className="wide"><dt>Notes</dt><dd>{item.notes}</dd></div>}
          </dl>

          {openLogs.length > 0 && (
            <section className="iv-dr-sec">
              <h3>Open faults &amp; repairs</h3>
              {openLogs.map(l => (
                <div key={l.id} className="iv-plan bad">
                  <div><b>{l.title}</b><small>{l.kind === 'repair' ? 'At repair' : 'Reported'} {fmtDate(l.done_on)}{l.vendor ? ` · ${l.vendor}` : ''}{l.site_id ? ` · ${siteName(l.site_id) || ''}` : ''}</small></div>
                  {l.doc_url && <a href={l.doc_url} target="_blank" rel="noreferrer" className="iv-link">Photo</a>}
                  {!phone && <Button size="sm" onClick={() => ui.form({ type: 'closeRepair', log: l, item })}>Fixed</Button>}
                </div>
              ))}
            </section>
          )}

          {!phone && <section className="iv-dr-sec">
            <h3>Maintenance &amp; certificates <button className="iv-link" onClick={() => ui.form({ type: 'plan', item })}><Plus size={13} /> Add plan</button></h3>
            {plans.length === 0 && <p className="iv-mut">No plans yet. Add a service interval, calibration or certificate expiry so Xyte reminds you.</p>}
            {plans.map(p => {
              const st = planState(p, item)
              return (
                <div key={p.id} className={`iv-plan ${st.state === 'overdue' ? 'bad' : st.state === 'soon' ? 'warn' : ''}`}>
                  <div>
                    <b>{p.title}</b>
                    <small>{planKindLabel(p.kind)}{p.every_days ? ` · every ${p.every_days} d` : ''}{p.every_meter ? ` · every ${p.every_meter} ${meterUnit(item)}` : ''} · {isCertKind(p.kind) ? 'expires' : 'due'} {fmtDate(p.next_due)} ({st.text})</small>
                  </div>
                  {p.doc_url && <a href={p.doc_url} target="_blank" rel="noreferrer" className="iv-link" title="Document"><FileText size={14} /></a>}
                  <Button size="sm" onClick={() => ui.form({ type: 'service', item, plan: p })}>{isCertKind(p.kind) ? 'Renew' : 'Done'}</Button>
                  <button className="iv-ic" title="Edit plan" onClick={() => ui.form({ type: 'plan', item, plan: p })}><Pencil size={13} /></button>
                  <button className="iv-ic" title="Remove plan" onClick={() => setConfirm({ title: `Remove "${p.title}"?`, message: 'Past service records stay.', run: () => act(() => deletePlan(p.id), 'Plan removed') })}><Trash2 size={13} /></button>
                </div>
              )
            })}
            <button className="iv-link" style={{ marginTop: 6 }} onClick={() => ui.form({ type: 'service', item })}><Plus size={13} /> Log a one-off service or repair</button>
          </section>}

          {!phone && bookings.length > 0 && (
            <section className="iv-dr-sec">
              <h3>Booked</h3>
              {bookings.map(b => (
                <div key={b.id} className="iv-plan">
                  <div><b>{siteName(b.site_id) || 'Site'}</b><small>{fmtDate(b.start_date)} – {fmtDate(b.end_date)}{b.by_id ? ` · by ${memberName(b.by_id)}` : ''}</small></div>
                  <button className="iv-ic" title="Cancel booking" onClick={() => act(() => deleteBooking(b.id), 'Booking cancelled')}><X size={14} /></button>
                </div>
              ))}
            </section>
          )}

          <section className="iv-dr-sec">
            <h3>History</h3>
            {history.length === 0 && <p className="iv-mut">Nothing logged yet.</p>}
            <div className="iv-tl">
              {history.map((h, i) => (
                <div key={i} className={h.cls}>
                  <b>{h.title}</b>
                  <small>{String(h.at).length > 10 ? fmtTime(h.at) : fmtDate(h.at, true)}{h.sub ? ` · ${h.sub}` : ''}</small>
                  {h.photo && <a href={h.photo} target="_blank" rel="noreferrer" className="iv-link">Attachment</a>}
                </div>
              ))}
            </div>
          </section>

          {!phone && <div className="iv-dr-foot">
            {item.status !== 'retired' && <Button size="sm" variant="ghost" icon={Archive} onClick={() => setConfirm({ title: `Retire ${item.tag}?`, message: 'It leaves the board and lists but keeps its history. You can bring it back.', run: () => act(() => setStatus(item, 'retired', null, memberId), 'Retired') })}>Retire</Button>}
            {isAdmin && <Button size="sm" variant="danger-outline" icon={Trash2} onClick={() => setConfirm({ danger: true, title: `Delete ${item.tag} for good?`, message: 'Its history, plans and bookings are deleted too. Retire it instead to keep the record.', run: () => act(async () => { await deleteItem(item.id); onClose() }, 'Deleted') })}>Delete</Button>}
          </div>}
        </aside>
      </div>
      {confirm && <ConfirmDialog title={confirm.title} message={confirm.message} danger={confirm.danger} busy={busy}
        onCancel={() => setConfirm(null)} onConfirm={async () => { await confirm.run(); setConfirm(null) }} />}
    </>
  )
}
