import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Minus, Pencil, Plus, QrCode, SlidersHorizontal, X } from 'lucide-react'
import { Button, StatusBadge } from '../../components/ui'
import { supabase } from '../../supabase'
import { MOVE_LABEL, USED_KINDS, catLabel, consOutOf, fmtDate, fmtTime, isLow, rm } from './invModel'

const IN_KINDS = ['in', 'restock']

// Right-hand panel for one consumable: stock in store, what is out on which site, and its full history.
// Same look as ItemDrawer; every dialog it opens belongs to the page (ui.*).
// phone: bottom sheet with Take to site, Return and Use only
export default function ConsDrawer({ consumable: c, data, ui, phone, onClose }) {
  const [moves, setMoves] = useState(null)

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Full history from the database (the page only keeps the latest 300 moves); reloads when the page data does
  useEffect(() => {
    let alive = true
    supabase.from('inv_moves').select('*').eq('consumable_id', c.id).order('created_at', { ascending: false }).limit(500)
      .then(({ data: rows }) => { if (alive) setMoves(rows || []) })
    return () => { alive = false }
  }, [c.id, data])

  const memberName = id => data.members.find(m => m.id === id)?.full_name || '—'
  const siteName = id => data.siteMap.get(id)?.site_name || 'Site'
  const out = consOutOf(data, c.id)
  const outQty = out.reduce((s, o) => s + o.qty, 0)
  const list = moves || []
  const sum = kinds => list.filter(m => kinds.includes(m.kind)).reduce((s, m) => s + Number(m.qty || 0), 0)
  const used = sum(USED_KINDS)
  const n = v => Math.round(v * 100) / 100

  return (
    <div className={`iv-dr-bg${phone ? ' sheet' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="iv-dr" role="dialog" aria-modal="true" aria-label={c.name}>
        <div className="iv-dr-hero">
          {c.photo_url && <img src={c.photo_url} alt="" />}
          <div className="iv-dr-top">
            <span className="iv-dr-tag">{catLabel(c.category)}{c.code ? ` · ${c.code}` : ''}</span>
            <button className="iv-dr-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
          </div>
          <h2>{c.name}</h2>
          <p>{[c.supplier, c.notes].filter(Boolean).join(' · ')}</p>
        </div>

        <div className="iv-dr-where">
          <span>In store <b>{Number(c.qty)} {c.unit}</b>{c.store_spot ? ` · ${c.store_spot}` : ''}</span>
          {isLow(c) && <StatusBadge tone="danger">Low</StatusBadge>}
          {outQty > 0 && <span>· On sites <b>{n(outQty)} {c.unit}</b></span>}
        </div>

        <div className={`iv-dr-acts${phone ? ' iv-dr-pacts' : ''}`}>
          <Button variant="primary" icon={ArrowUpRight} disabled={Number(c.qty) <= 0} onClick={() => ui.move({ mode: 'out', consIds: [c.id] })}>Take to site</Button>
          {out.length > 0 && <Button icon={ArrowDownLeft} onClick={() => ui.move({ mode: 'in', consReturn: out.map(o => ({ id: c.id, siteId: o.site_id })) })}>Return</Button>}
          <Button icon={Minus} onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'used' })}>Use</Button>
          {!phone && <>
          <Button icon={Plus} onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'restock' })}>Restock</Button>
          <Button icon={QrCode} disabled={!c.code} title={c.code ? 'Print a QR label' : 'Give it a Product ID first (Edit)'} onClick={() => ui.consLabels([c])}>Label</Button>
          <Button icon={SlidersHorizontal} onClick={() => ui.form({ type: 'stock', consumable: c, mode: 'adjust' })}>Adjust</Button>
          <Button icon={Pencil} onClick={() => ui.form({ type: 'consumable', consumable: c })}>Edit</Button>
          </>}
        </div>

        <dl className="iv-dr-kv">
          <div><dt>Reorder at</dt><dd>{Number(c.reorder_level)} {c.unit}</dd></div>
          <div><dt>Unit cost</dt><dd>{c.unit_cost != null ? rm(c.unit_cost) : '—'}</dd></div>
          <div><dt>Restocked (all time)</dt><dd>{moves ? `${n(sum(['restock']))} ${c.unit}` : '…'}</dd></div>
          <div><dt>Used (all time)</dt><dd>{moves ? `${n(used)} ${c.unit}${c.unit_cost ? ` · ${rm(Math.round(used * c.unit_cost * 100) / 100)}` : ''}` : '…'}</dd></div>
          <div><dt>Location in store</dt><dd>{c.store_spot || '—'}</dd></div>
          <div><dt>Supplier</dt><dd>{c.supplier || '—'}</dd></div>
        </dl>

        {out.length > 0 && (
          <section className="iv-dr-sec">
            <h3>Out on sites</h3>
            {out.map(o => (
              <div key={o.site_id} className="iv-plan">
                <div><b>{siteName(o.site_id)}</b><small>{o.qty} {c.unit} · since {fmtDate(o.since)}</small></div>
                <Button size="sm" icon={ArrowDownLeft} onClick={() => ui.move({ mode: 'in', consReturn: [{ id: c.id, siteId: o.site_id }] })}>Return</Button>
              </div>
            ))}
          </section>
        )}

        <section className="iv-dr-sec">
          <h3>History</h3>
          {moves === null && <p className="iv-mut">Loading…</p>}
          {moves && moves.length === 0 && <p className="iv-mut">Nothing logged yet.</p>}
          <div className="iv-tl">
            {list.map(m => (
              <div key={m.id} className={IN_KINDS.includes(m.kind) ? 'i' : m.kind === 'adjust' ? 's' : 'o'}>
                <b>{MOVE_LABEL[m.kind] || m.kind} · {Number(m.qty)} {c.unit}{m.site_id ? ` · ${siteName(m.site_id)}` : ''}</b>
                <small>{fmtTime(m.created_at)}{[m.member_id && m.member_id !== m.by_id && memberName(m.member_id), m.note, m.by_id && `logged by ${memberName(m.by_id)}`].filter(Boolean).map(t => ` · ${t}`).join('')}</small>
                {m.photo_url && <a href={m.photo_url} target="_blank" rel="noreferrer" className="iv-link">Attachment</a>}
              </div>
            ))}
          </div>
        </section>
      </aside>
    </div>
  )
}
