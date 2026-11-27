import { useMemo, useState } from 'react'
import { Package, QrCode, Trash2, X } from 'lucide-react'
import { Field, Modal, Segmented, StatusBadge } from '../../components/ui'
import { activeMembers } from '../../utils/members'
import { toast } from '../../utils/toast'
import { FileButton, FormFoot } from './Forms'
import { QrScanner } from './QrTools'
import {
  ITEM_STATUS, bookingClashes, checkIn, checkOut, fmtDate, isOut, siteLabel, sitePic, todayIso,
} from './invModel'

// One dialog for both directions. initial: { mode: 'out'|'in', itemIds?, siteId? }
export default function MoveModal({ data, memberId, initial = {}, onClose, onSaved }) {
  const [mode, setMode] = useState(initial.mode || 'out')
  const [target, setTarget] = useState(initial.siteId ? 'site' : initial.person ? 'person' : 'site') // site | person
  const [siteId, setSiteId] = useState(initial.siteId || '')
  const [holder, setHolder] = useState(() => initial.siteId ? sitePic(data.activeSites.find(s => s.id === initial.siteId)) || memberId || '' : memberId || '')
  const [dueBack, setDueBack] = useState(() => data.activeSites.find(s => s.id === initial.siteId)?.end_date || '')
  const [ids, setIds] = useState(() => new Set(initial.itemIds || []))
  const [lines, setLines] = useState([]) // consumables: [{ id, qty }]
  const [condition, setCondition] = useState('ok')
  const [fault, setFault] = useState('')
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState('')
  const [q, setQ] = useState('')
  const [scan, setScan] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const byId = useMemo(() => new Map(data.items.map(i => [i.id, i])), [data.items])
  const picked = [...ids].map(id => byId.get(id)).filter(Boolean)
  // Out also takes items already on another site or with a person: a direct transfer
  const canPick = i => (mode === 'out' ? ['store', 'site', 'issued'].includes(i.status) : isOut(i))
  const wrongState = picked.filter(i => !canPick(i))

  // Search results: items, and kits (adds every item of the kit that can move)
  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const items = data.items.filter(i => canPick(i) && !ids.has(i.id) && `${i.tag} ${i.name} ${i.serial_no || ''}`.toLowerCase().includes(s)).slice(0, 8)
    const kits = mode === 'out' ? data.kits.filter(k => k.name.toLowerCase().includes(s)).slice(0, 3) : []
    const cons = mode === 'out' && target === 'site' ? data.consumables.filter(c => c.name.toLowerCase().includes(s) && !lines.some(l => l.id === c.id)).slice(0, 5) : []
    return [...kits.map(k => ({ type: 'kit', k })), ...items.map(i => ({ type: 'item', i })), ...cons.map(c => ({ type: 'cons', c }))]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, data, ids, mode, target, lines])

  // Items out at the chosen site (return mode quick-pick)
  const outGroups = useMemo(() => {
    const g = new Map()
    data.items.filter(isOut).forEach(i => {
      const key = i.site_id || `p:${i.holder_id}`
      if (!g.has(key)) g.set(key, { key, label: i.site_id ? data.siteMap.get(i.site_id)?.site_name || 'Site' : `${data.members.find(m => m.id === i.holder_id)?.full_name || 'Someone'} (personal)`, items: [] })
      g.get(key).items.push(i)
    })
    return [...g.values()]
  }, [data])

  function add(id) { setIds(p => new Set(p).add(id)); setQ('') }
  function addKit(kit) {
    const kitItems = data.items.filter(i => i.kit_id === kit.id)
    const ok = kitItems.filter(canPick)
    setIds(p => { const n = new Set(p); ok.forEach(i => n.add(i.id)); return n })
    if (ok.length < kitItems.length) toast(`${kitItems.length - ok.length} item(s) of ${kit.name} are not in store`, { tone: 'warn' })
    setQ('')
  }
  function remove(id) { setIds(p => { const n = new Set(p); n.delete(id); return n }) }
  function onScan(tag) {
    const item = data.items.find(i => i.tag === tag)
    if (!item) return toast(`No item with tag ${tag}`, { tone: 'err' })
    if (!canPick(item)) return toast(`${tag} is ${ITEM_STATUS[item.status]?.label.toLowerCase()} — can't ${mode === 'out' ? 'check out' : 'return'} it`, { tone: 'warn' })
    add(item.id)
    toast(`${tag} added`, { ms: 1500 })
  }
  function pickSite(id) {
    setSiteId(id)
    const s = data.activeSites.find(x => x.id === id)
    if (s) { setDueBack(s.end_date || s.scheduled_date || ''); const pic = sitePic(s); if (pic) setHolder(pic) }
  }

  const site = data.activeSites.find(s => s.id === siteId) || data.siteMap.get(siteId)
  const clashes = mode === 'out' && target === 'site'
    ? picked.flatMap(i => bookingClashes(data.bookings, i.id, todayIso(), dueBack || todayIso()).filter(b => b.site_id !== siteId).map(b => ({ i, b })))
    : []

  async function save() {
    setError(null)
    if (!picked.length && !lines.length) return setError('Add at least one item.')
    if (wrongState.length) return setError(`${wrongState.map(i => i.tag).join(', ')} can't be ${mode === 'out' ? 'checked out' : 'returned'} now — remove ${wrongState.length === 1 ? 'it' : 'them'}.`)
    if (mode === 'out') {
      if (target === 'site' && !siteId) return setError('Choose the site.')
      if (!holder) return setError(target === 'site' ? 'Who is taking it?' : 'Who is it issued to?')
      const over = lines.find(l => Number(l.qty) > Number(data.consumables.find(c => c.id === l.id)?.qty || 0))
      if (over) return setError(`Not enough ${data.consumables.find(c => c.id === over.id)?.name} in stock.`)
    }
    if (mode === 'in' && condition === 'damaged' && !fault.trim() && !note.trim()) return setError('Say what is damaged.')
    setBusy(true)
    try {
      if (mode === 'out') {
        await checkOut({ itemIds: picked.map(i => i.id), consumables: lines, siteId: target === 'site' ? siteId : null, memberId: holder, dueBack, note, photoUrl: photo, byId: memberId })
        toast(`${picked.length + lines.length} line${picked.length + lines.length === 1 ? '' : 's'} checked out${site && target === 'site' ? ` to ${site.site_name}` : ''}`)
      } else {
        await checkIn({ items: picked, condition, note, photoUrl: photo, byId: memberId, faultText: fault })
        toast(`${picked.length} item${picked.length === 1 ? '' : 's'} ${condition === 'lost' ? 'marked lost' : condition === 'damaged' ? 'returned to repair' : 'returned to store'}`)
      }
      onSaved()
    } catch (err) {
      setError(/does not exist|schema cache/i.test(err.message) ? 'Inventory tables are missing — run sql/setup-inventory.sql first.' : err.message)
    } finally { setBusy(false) }
  }

  const count = picked.length + lines.length
  return (
    <>
      <Modal title="Check out / return" size="lg" onClose={onClose}
        footer={<FormFoot error={error} busy={busy} onCancel={onClose} label={mode === 'out' ? `Check out ${count || ''}` : `Return ${count || ''}`} />}>
        <form id="iv-form" className="iv-form" onSubmit={e => { e.preventDefault(); save() }}>
          <Segmented label="Direction" value={mode} onChange={m => { setMode(m); setIds(new Set()); setLines([]) }}
            options={[{ key: 'out', label: 'Check out' }, { key: 'in', label: 'Return' }]} />

          {mode === 'out' && (
            <>
              <Segmented label="To" value={target} onChange={setTarget}
                options={[{ key: 'site', label: 'To a site' }, { key: 'person', label: 'Issue to a person (PPE, tablet…)' }]} />
              <div className="iv-g2">
                {target === 'site' && (
                  <Field label="Site">
                    <select className="x-select" value={siteId} onChange={e => pickSite(e.target.value)}>
                      <option value="">Choose a site…</option>
                      {data.activeSites.map(s => <option key={s.id} value={s.id}>{siteLabel(s)}</option>)}
                    </select>
                  </Field>
                )}
                <Field label={target === 'site' ? 'Taken by' : 'Issued to'}>
                  <select className="x-select" value={holder} onChange={e => setHolder(e.target.value)}>
                    <option value="">Choose…</option>
                    {activeMembers(data.members).map(m => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                  </select>
                </Field>
                <Field label="Return by" hint={target === 'site' ? 'Defaults to the site end date' : 'Leave empty for personal issue'}>
                  <input className="x-control" type="date" value={dueBack || ''} onChange={e => setDueBack(e.target.value)} />
                </Field>
              </div>
            </>
          )}

          {mode === 'in' && outGroups.length > 0 && (
            <div className="iv-quick">
              <span>Return everything from:</span>
              {outGroups.map(g => (
                <button key={g.key} type="button" className="iv-chipbtn" onClick={() => setIds(p => { const n = new Set(p); g.items.forEach(i => n.add(i.id)); return n })}>
                  {g.label} <i>{g.items.length}</i>
                </button>
              ))}
            </div>
          )}

          <div className="iv-add">
            <div className="iv-add-in">
              <input className="x-control" placeholder={mode === 'out' ? 'Search item, kit or consumable…' : 'Search items that are out…'} value={q} onChange={e => setQ(e.target.value)} />
              <button type="button" className="x-btn x-btn-secondary" onClick={() => setScan(true)}><QrCode />Scan</button>
            </div>
            {results.length > 0 && (
              <div className="iv-results">
                {results.map(r => r.type === 'kit'
                  ? <button key={`k${r.k.id}`} type="button" onClick={() => addKit(r.k)}><span className="iv-kit">KIT</span>{r.k.name}<small>{data.items.filter(i => i.kit_id === r.k.id).length} items</small></button>
                  : r.type === 'item'
                    ? <button key={r.i.id} type="button" onClick={() => add(r.i.id)}><b>{r.i.tag}</b>{r.i.name}<small>{isOut(r.i) ? `at ${data.siteMap.get(r.i.site_id)?.site_name || 'person'}` : r.i.store_spot || ''}</small></button>
                    : <button key={`c${r.c.id}`} type="button" onClick={() => { setLines(p => [...p, { id: r.c.id, qty: 1 }]); setQ('') }}><Package size={14} />{r.c.name}<small>{r.c.qty} {r.c.unit} left</small></button>)}
              </div>
            )}
          </div>

          {(picked.length > 0 || lines.length > 0) && (
            <div className="iv-picked">
              {picked.map(i => (
                <div key={i.id} className={canPick(i) ? '' : 'bad'}>
                  <b>{i.tag}</b><span>{i.name}</span>
                  {!canPick(i) ? <StatusBadge map={ITEM_STATUS} value={i.status} /> : mode === 'out' && isOut(i) ? <small>moving from {data.siteMap.get(i.site_id)?.site_name || 'person'}</small> : mode === 'in' && <small>{data.siteMap.get(i.site_id)?.site_name || 'personal'} · since {fmtDate(i.out_since)}</small>}
                  <button type="button" onClick={() => remove(i.id)} aria-label={`Remove ${i.tag}`}><X size={14} /></button>
                </div>
              ))}
              {lines.map(l => {
                const c = data.consumables.find(x => x.id === l.id)
                return (
                  <div key={l.id}>
                    <Package size={14} /><span>{c?.name}</span>
                    <input type="number" min="0" step="any" className="x-control iv-qty" value={l.qty} onChange={e => setLines(p => p.map(x => x.id === l.id ? { ...x, qty: e.target.value } : x))} />
                    <small>{c?.unit} · {c?.qty} left</small>
                    <button type="button" onClick={() => setLines(p => p.filter(x => x.id !== l.id))} aria-label="Remove"><Trash2 size={14} /></button>
                  </div>
                )
              })}
            </div>
          )}

          {clashes.length > 0 && (
            <div className="iv-warn">
              {clashes.map(({ i, b }) => <div key={b.id}><b>{i.tag}</b> is booked for {data.siteMap.get(b.site_id)?.site_name || 'another site'} from {fmtDate(b.start_date)} — make sure it's back in time.</div>)}
            </div>
          )}

          {mode === 'in' && (
            <Field label="Condition">
              <Segmented label="Condition" value={condition} onChange={setCondition}
                options={[{ key: 'ok', label: 'All OK' }, { key: 'damaged', label: 'Damaged' }, { key: 'lost', label: 'Lost' }]} />
            </Field>
          )}
          {mode === 'in' && condition === 'damaged' && (
            <Field label="What is damaged" hint="Opens a fault record and moves the item to Repair">
              <input className="x-control" value={fault} onChange={e => setFault(e.target.value)} />
            </Field>
          )}
          <div className="iv-g2">
            <Field label="Note"><input className="x-control" value={note} onChange={e => setNote(e.target.value)} placeholder={mode === 'out' ? 'e.g. all OK, charger included' : ''} /></Field>
            <Field label="Condition photo">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <FileButton label={photo ? 'Change' : 'Take photo'} folder="moves" onUploaded={setPhoto} />
                {photo && <img src={photo} alt="" className="iv-thumb" />}
              </div>
            </Field>
          </div>
        </form>
      </Modal>
      {scan && <QrScanner keepOpen title="Scan items" onResult={onScan} onClose={() => setScan(false)} />}
    </>
  )
}
