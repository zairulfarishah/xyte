import { useMemo, useState } from 'react'
import { CalendarPlus, CheckCircle2, FileText, Wrench, X } from 'lucide-react'
import { Button, Card, EmptyState, Segmented, StatusBadge } from '../../components/ui'
import { toast } from '../../utils/toast'
import { bookingClashes, deleteBooking, fmtDate, isCertKind, meterUnit, planKindLabel, planState, rm, todayIso } from './invModel'

// Maintenance — what's due, open faults, certificates, recent work
export function Maintenance({ data, ui }) {
  const [view, setView] = useState('due')
  const today = todayIso()
  const byId = useMemo(() => new Map(data.items.map(i => [i.id, i])), [data.items])
  const live = i => i && !['retired', 'lost'].includes(i.status)

  const plans = useMemo(() => data.plans.map(p => ({ p, item: byId.get(p.item_id) })).filter(x => live(x.item))
    .map(x => ({ ...x, st: planState(x.p, x.item, today) })), [data.plans, byId, today])
  const due = plans.filter(x => x.st.state !== 'ok').sort((a, b) => b.st.pct - a.st.pct)
  const certs = plans.filter(x => isCertKind(x.p.kind)).sort((a, b) => String(a.p.next_due || '9').localeCompare(String(b.p.next_due || '9')))
  const all = [...plans].sort((a, b) => String(a.p.next_due || '9').localeCompare(String(b.p.next_due || '9')))
  const open = data.logs.filter(l => l.status === 'open')
  const done = data.logs.filter(l => l.status === 'closed').slice(0, 30)
  const year = today.slice(0, 4)
  const yearCost = data.logs.filter(l => String(l.done_on).startsWith(year)).reduce((s, l) => s + Number(l.cost || 0), 0)

  const planRow = ({ p, item, st }) => (
    <div key={p.id} className={`iv-mrow ${st.state === 'overdue' ? 'bad' : st.state === 'soon' ? 'warn' : ''}`}>
      <button type="button" className="iv-mrow-n" onClick={() => ui.drawer(item.id)}>
        <b>{item.tag} · {item.name}</b>
        <small>{p.title} · {planKindLabel(p.kind)}{p.every_days ? ` · every ${p.every_days} d` : ''}{p.every_meter ? ` · every ${p.every_meter} ${meterUnit(item)}` : ''}</small>
      </button>
      <div className="iv-bar w"><i style={{ width: `${st.pct * 100}%`, background: st.state === 'overdue' ? 'var(--x-danger)' : st.state === 'soon' ? 'var(--x-warning)' : 'var(--x-info)' }} /></div>
      <span className={`iv-when ${st.state}`}>{p.next_due ? fmtDate(p.next_due) : ''}<small>{st.text}</small></span>
      {p.doc_url && <a className="iv-ic" href={p.doc_url} target="_blank" rel="noreferrer" title="Document"><FileText size={14} /></a>}
      <Button size="sm" onClick={() => ui.form({ type: 'service', item, plan: p })}>{isCertKind(p.kind) ? 'Renew' : 'Done'}</Button>
    </div>
  )

  return (
    <div className="iv-care">
      <div className="iv-care-top">
        <Segmented label="Show" value={view} onChange={setView} options={[
          { key: 'due', label: `Due (${due.length})` }, { key: 'faults', label: `Faults & repairs (${open.length})` },
          { key: 'certs', label: 'Certificates' }, { key: 'all', label: 'All plans' }, { key: 'done', label: 'Service records' },
        ]} />
        <span className="iv-mut">Spent on service &amp; repair in {year}: <b style={{ color: 'var(--x-ink)' }}>{rm(yearCost)}</b></span>
      </div>

      {view === 'due' && (due.length ? <Card>{due.map(planRow)}</Card>
        : <Card><EmptyState icon={CheckCircle2} title="Nothing due">No service, calibration or certificate is due in the next 2 weeks. Add plans from an item's panel.</EmptyState></Card>)}

      {view === 'faults' && (open.length ? (
        <Card>
          {open.map(l => {
            const item = byId.get(l.item_id)
            return (
              <div key={l.id} className="iv-mrow bad">
                <button type="button" className="iv-mrow-n" onClick={() => item && ui.drawer(item.id)}>
                  <b>{item ? `${item.tag} · ${item.name}` : 'Item'}</b>
                  <small>{l.title} · {l.kind === 'repair' ? `at repair${l.vendor ? ` (${l.vendor})` : ''}` : 'reported'} {fmtDate(l.done_on)}{l.site_id ? ` · ${data.siteMap.get(l.site_id)?.site_name || ''}` : ''} · {data.members.find(m => m.id === l.by_id)?.full_name || ''}</small>
                </button>
                {item && (item.status === 'repair' ? <StatusBadge tone='review'>At repair</StatusBadge> : <StatusBadge tone='neutral'>Still in use</StatusBadge>)}
                {l.doc_url && <a className="iv-link" href={l.doc_url} target="_blank" rel="noreferrer">Photo</a>}
                {item?.status !== 'repair' && item && <Button size="sm" icon={Wrench} onClick={() => ui.form({ type: 'fault', item, toRepair: true })}>Send to repair</Button>}
                <Button size="sm" variant="primary" onClick={() => ui.form({ type: 'closeRepair', log: l, item })}>Fixed</Button>
              </div>
            )
          })}
        </Card>
      ) : <Card><EmptyState icon={CheckCircle2} title="No open faults">Faults reported from site or on return show up here until fixed.</EmptyState></Card>)}

      {view === 'certs' && (certs.length ? <Card>{certs.map(planRow)}</Card>
        : <Card><EmptyState icon={FileText} title="No certificates tracked">Add a Calibration, Certificate (DOSH / PMA), Road tax or Insurance plan to an item to get warned before it expires.</EmptyState></Card>)}

      {view === 'all' && (all.length ? <Card>{all.map(planRow)}</Card> : <Card><EmptyState icon={Wrench} title="No plans yet">Open an item and press "Add plan".</EmptyState></Card>)}

      {view === 'done' && (done.length ? (
        <Card>
          <div className="x-table-wrap">
            <table className="x-dt iv-dt">
              <thead><tr><th>Date</th><th>Item</th><th>Work</th><th className="iv-hide-sm">Vendor</th><th className="x-num">Cost</th></tr></thead>
              <tbody>
                {done.map(l => {
                  const item = byId.get(l.item_id)
                  return (
                    <tr key={l.id} className="x-click" onClick={() => item && ui.drawer(item.id)}>
                      <td>{fmtDate(l.closed_on || l.done_on, true)}</td>
                      <td><span className="x-t">{item?.name || '—'}</span><span className="x-m">{item?.tag}</span></td>
                      <td><span className="x-t">{l.title}</span><span className="x-m">{l.kind}{l.meter_at != null ? ` · ${l.meter_at} ${meterUnit(item)}` : ''}{l.note ? ` · ${l.note}` : ''}</span></td>
                      <td className="iv-hide-sm">{l.vendor || '—'}</td>
                      <td className="x-num">{rm(l.cost)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : <Card><EmptyState icon={Wrench} title="No service records yet" /></Card>)}
    </div>
  )
}

// Bookings — items held for upcoming sites, grouped by site, with clashes flagged
export function Bookings({ data, ui, onChanged }) {
  const groups = useMemo(() => {
    const m = new Map()
    data.bookings.forEach(b => { const k = b.site_id || 'none'; if (!m.has(k)) m.set(k, []); m.get(k).push(b) })
    return [...m.entries()].map(([id, list]) => ({ id, site: data.siteMap.get(id), list }))
      .sort((a, b) => String(a.list[0].start_date).localeCompare(String(b.list[0].start_date)))
  }, [data])

  async function cancel(b) {
    try { await deleteBooking(b.id); toast('Booking cancelled'); onChanged() } catch (err) { toast(err.message, { tone: 'err' }) }
  }

  return (
    <div className="iv-care">
      <div className="iv-care-top">
        <p className="iv-mut" style={{ margin: 0 }}>Hold equipment for an upcoming site so two teams don't plan on the same machine.</p>
        <Button variant="primary" icon={CalendarPlus} onClick={() => ui.form({ type: 'booking' })}>Book equipment</Button>
      </div>
      {groups.length === 0 && <Card><EmptyState icon={CalendarPlus} title="No bookings">Book items for a site from here, from an item's panel, or from a site column on the Board.</EmptyState></Card>}
      {groups.map(g => (
        <Card key={g.id} title={g.site?.site_name || 'No site'} action={g.site && <span className="iv-mut">{fmtDate(g.site.scheduled_date)}{g.site.end_date && g.site.end_date !== g.site.scheduled_date ? ` – ${fmtDate(g.site.end_date)}` : ''}</span>}>
          {g.list.map(b => {
            const item = data.items.find(i => i.id === b.item_id)
            if (!item) return null
            const clash = bookingClashes(data.bookings, b.item_id, b.start_date, b.end_date, b.id)
            const busyElsewhere = item.status === 'site' && item.site_id !== b.site_id && (!item.due_back || item.due_back >= b.start_date)
            return (
              <div key={b.id} className={`iv-mrow ${clash.length || busyElsewhere || ['repair', 'lost'].includes(item.status) ? 'warn' : ''}`}>
                <button type="button" className="iv-mrow-n" onClick={() => ui.drawer(item.id)}>
                  <b>{item.tag} · {item.name}</b>
                  <small>{fmtDate(b.start_date)} – {fmtDate(b.end_date)}{b.by_id ? ` · by ${data.members.find(m => m.id === b.by_id)?.full_name || ''}` : ''}{b.note ? ` · ${b.note}` : ''}</small>
                </button>
                {clash.length > 0 && <StatusBadge tone="danger">Double-booked</StatusBadge>}
                {busyElsewhere && <StatusBadge tone="warning">At {data.siteMap.get(item.site_id)?.site_name || 'another site'}{item.due_back ? ` till ${fmtDate(item.due_back)}` : ''}</StatusBadge>}
                {['repair', 'lost'].includes(item.status) && <StatusBadge tone="danger">{item.status === 'repair' ? 'At repair' : 'Lost'}</StatusBadge>}
                <button className="iv-ic" title="Cancel booking" onClick={() => cancel(b)}><X size={14} /></button>
              </div>
            )
          })}
        </Card>
      ))}
    </div>
  )
}
