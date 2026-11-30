import { useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Camera, ImagePlus, Paperclip } from 'lucide-react'
import { Button, Field, Modal } from '../../components/ui'
import { toast } from '../../utils/toast'
import {
  PLAN_KINDS, addDays, bookingClashes, catLabel, catOf, catOptions, categories, changeStock, closeRepair, deleteCategory, deleteConsumable, fmtDate,
  calibrationPlan, codePrefix, hasMeter, isPpe, saveCalibration, saveCategory, isCertKind, logService, meterUnit, nextTag, usedCodes, reportFault, saveBookings, saveConsumable, saveItem,
  savePlan, siteLabel, todayIso, uploadFile,
} from './invModel'

// Error sits in red beside the buttons, where the person is looking when they press save
export function FormFoot({ error, busy, onCancel, label = 'Save', disabled, danger }) {
  return (
    <>
      {error && <span className="iv-ferr" role="alert">{error}</span>}
      <Button onClick={onCancel} disabled={busy}>Cancel</Button>
      <Button type="submit" form="iv-form" variant={danger ? 'danger' : 'primary'} disabled={busy || disabled}>{busy ? 'Saving…' : label}</Button>
    </>
  )
}

// Runs a save with busy/error handling; closes and reloads on success
function useSave(onDone) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function run(fn, okMsg) {
    setBusy(true); setError(null)
    try {
      await fn()
      if (okMsg) toast(okMsg)
      onDone?.()
    } catch (err) {
      setError(/relation .* does not exist|schema cache/i.test(err.message) ? 'Inventory tables are missing — run sql/setup-inventory.sql in Supabase first.' : err.message)
    } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}

// Two ways in: pick a file from the phone/PC, or (when images are allowed) open the
// back camera straight away. On a PC the Camera button just opens the file picker.
export function FileButton({ label, accept = 'image/*', folder, onUploaded, icon: Icon = ImagePlus }) {
  const [busy, setBusy] = useState(false)
  async function pick(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try { onUploaded(await uploadFile(file, folder), file.name) } catch (err) { toast(`Upload failed: ${err.message}`, { tone: 'err' }) }
    setBusy(false)
  }
  const btn = 'x-btn x-btn-secondary x-btn-sm'
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
      <label className={btn} style={{ cursor: busy ? 'default' : 'pointer' }}>
        <Icon />{busy ? 'Uploading…' : label}
        <input type="file" accept={accept} hidden onChange={pick} disabled={busy} />
      </label>
      {accept.includes('image') && !busy && (
        <label className={btn} style={{ cursor: 'pointer' }}>
          <Camera />Camera
          <input type="file" accept="image/*" capture="environment" hidden onChange={pick} />
        </label>
      )}
    </span>
  )
}

const Text = ({ label, value, onChange, hint, ...rest }) => (
  <Field label={label} hint={hint}><input className="x-control" value={value ?? ''} onChange={e => onChange(e.target.value)} {...rest} /></Field>
)
const Pick = ({ label, value, onChange, options, hint }) => (
  <Field label={label} hint={hint}>
    <select className="x-select" value={value ?? ''} onChange={e => onChange(e.target.value)}>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  </Field>
)

// ── Item ────────────────────────────────────────────────────
const EMPTY_ITEM = { tag: '', name: '', category: '', brand: '', model: '', serial_no: '', condition: '', photo_url: '', registered_on: '', purchase_price: '', store_spot: '', meter: '', size: '', notes: '' }
const CAL_EVERY = [{ value: '', label: 'Once only' }, { value: '6', label: 'Every 6 months' }, { value: '12', label: 'Every 12 months' }, { value: '24', label: 'Every 2 years' }]
const CONDITIONS = ['Good', 'Fair', 'Needs repair']

export function ItemForm({ item, data, memberId, onClose, onSaved }) {
  const [f, setF] = useState(() => {
    const cal = item && calibrationPlan(data.plans, item.id)
    const calFields = { cal_due: cal?.next_due || '', cal_every: cal?.every_days ? String(Math.round(cal.every_days / 30.44)) : '' }
    return item ? { ...Object.fromEntries(Object.keys(EMPTY_ITEM).map(k => [k, item[k] ?? ''])), category: catLabel(item.category), ...calFields } : { ...EMPTY_ITEM, category: categories()[0]?.name || '', qty: '1', ...calFields }
  })
  const set = k => v => setF(p => ({ ...p, [k]: v }))
  const { busy, error, setError, run } = useSave(onSaved)
  const prefix = item ? '' : codePrefix(f.tag)
  const suggestion = prefix ? nextTag(usedCodes(data), prefix) : ''

  // Names already used, each with its Product IDs, to pick from while typing
  const nameOptions = useMemo(() => {
    const by = new Map()
    for (const i of data.items) {
      if (i.id === item?.id || i.status === 'retired') continue
      const o = by.get(i.name) || { name: i.name, category: catLabel(i.category), tags: [], latest: null }
      o.tags.push(i.tag)
      if (!o.latest || String(i.created_at) > String(o.latest.created_at)) o.latest = i
      by.set(i.name, o)
    }
    return [...by.values()].map(o => ({ ...o, tags: o.tags.sort(), sub: `${o.tags.length} in Inventory · ${o.tags.sort().slice(0, 3).join(', ')}${o.tags.length > 3 ? ' …' : ''} · ${o.category}` }))
  }, [data.items, item?.id])
  const sameName = nameOptions.find(o => norm(o.name) === norm(f.name))
  function pickName(o) {
    setF(p => {
      const next = { ...p, name: o.name }
      if (!item) {
        next.category = o.category
        // Next number in the same series, e.g. X-EQ-GPR-004 → X-EQ-GPR-005
        const series = o.tags[o.tags.length - 1]?.replace(/-[0-9]+(-[0-9]+)?$/, '')
        if (series && (!p.tag || codePrefix(p.tag))) next.tag = nextTag(usedCodes(data), series)
        // Same location and registered date as the last one added (only fills empty boxes)
        if (!p.store_spot && o.latest?.store_spot) next.store_spot = o.latest.store_spot
        if (!p.registered_on && o.latest?.registered_on) next.registered_on = o.latest.registered_on
      }
      return next
    })
  }

  function submit(e) {
    e.preventDefault()
    if (!f.tag.trim() || !f.name.trim()) return setError('Product ID and description are needed.')
    const tag = f.tag.trim().toUpperCase()
    const clash = data.items.find(i => i.tag === tag && i.id !== item?.id) || data.consumables.find(c => c.code === tag)
    if (clash) return setError(`${tag} is already used by ${clash.name}.`)
    // Adding several: each unit is its own piece of equipment, numbered on from the Product ID
    const count = item ? 1 : Math.round(Number(f.qty) || 1)
    if (count < 1 || count > 100) return setError('Quantity must be between 1 and 100.')
    const tags = [tag]
    if (count > 1) {
      const series = tag.replace(/-[0-9]+$/, '')
      if (series === tag) return setError(`End the Product ID with a number, e.g. ${tag}-001, so the ${count} units can be numbered.`)
      const used = usedCodes(data)
      while (tags.length < count) tags.push(nextTag([...used, ...tags], series))
    }
    run(async () => {
      for (const t of tags) {
        const saved = await saveItem({ ...f, tag: t, serial_no: count > 1 ? '' : f.serial_no }, item?.id, memberId)
        await saveCalibration(saved, f.cal_due, f.cal_every, data.plans)
      }
    }, item ? 'Item updated' : count > 1 ? `${count} added: ${tags[0]} to ${tags[count - 1]}` : `${tag} added`)
  }
  const many = !item && Number(f.qty) > 1

  return (
    <Modal title={item ? `Edit ${item.tag}` : 'Add equipment'} size="lg" onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} label={item ? 'Save' : many ? `Add ${Math.round(Number(f.qty))} items` : 'Add item'} />}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <div className="iv-photo-row">
          <div className="iv-photo">{f.photo_url ? <img src={f.photo_url} alt="" /> : <ImagePlus />}</div>
          <FileButton label={f.photo_url ? 'Change photo' : 'Add photo'} folder="items" onUploaded={url => set('photo_url')(url)} />
        </div>
        <div className="iv-g2">
          {item
            ? <Text label="Product ID" value={f.tag} onChange={v => set('tag')(v.toUpperCase())} hint="Printed on the QR label." />
            : <NameSuggest label="Product ID" heading="Product IDs in use" value={f.tag} onChange={v => set('tag')(v.toUpperCase())} options={seriesOptions(data)} showAll autoFocus
                placeholder={`X-${catOf(f.category)?.code || 'EQ'}-GPR-012`}
                onPick={o => setF(p => ({ ...p, tag: o.next, category: catLabel(data.items.find(i => i.tag.startsWith(`${o.name}-`))?.category) || p.category }))}
                hint={suggestion ? <>Next free: <button type="button" className="iv-link" onClick={() => set('tag')(suggestion)}>{suggestion}</button></> : 'Pick a series to get its next number, or type a new one. Printed on the QR label.'} />}
          <NameSuggest label="Description" value={f.name} onChange={set('name')} onPick={pickName} options={nameOptions} placeholder="Start typing, e.g. GSSI"
            hint={sameName ? `Same name as ${sameName.tags.join(', ')}. Fine if this is another unit.` : 'Pick from the list if it is already in Inventory'} />
          <CategoryPick value={f.category} onChange={set('category')} />
          {!item && <Text label="Quantity" type="number" min="1" max="100" step="1" value={f.qty} onChange={set('qty')}
            hint={many ? `Adds ${Math.round(Number(f.qty))} units, each with its own Product ID and QR label` : 'More than 1 adds each unit separately'} />}
          <Text label="Serial no." value={many ? '' : f.serial_no} onChange={set('serial_no')} disabled={many}
            hint={many ? 'Add each unit’s serial later with Edit' : undefined} />
          <Pick label="Condition" value={f.condition} onChange={set('condition')}
            options={[{ value: '', label: 'Not checked' }, ...[...CONDITIONS, ...(f.condition && !CONDITIONS.includes(f.condition) ? [f.condition] : [])].map(c => ({ value: c, label: c }))]} />
          <NameSuggest label="Location in store" heading="Locations in use" value={f.store_spot} onChange={set('store_spot')} onPick={o => set('store_spot')(o.name)}
            options={locationOptions(data)} placeholder="Start typing, e.g. A-R03" showAll />
          <Text label="Registered to Xradar" type="date" value={f.registered_on} onChange={set('registered_on')} hint="Leave blank if not sure" />
          <Text label="Calibration due" type="date" value={f.cal_due} onChange={set('cal_due')} hint={f.cal_due ? 'You get a reminder 2 weeks before' : 'Leave blank if it has none'} />
          {f.cal_due && <Pick label="Calibrate" value={f.cal_every} onChange={set('cal_every')} options={CAL_EVERY} hint="After each one, log it in Maintenance and the next date moves on" />}
          {hasMeter(f) && <Text label={`Meter now (${meterUnit(f)})`} type="number" step="0.1" value={f.meter} onChange={set('meter')} hint={meterUnit(f) === 'km' ? 'Odometer reading' : 'Hour meter reading'} />}
          {isPpe(f) && <NameSuggest label="Size" heading="Sizes in use" value={f.size} onChange={set('size')} options={usedValues(data.items.map(i => i.size))} showAll placeholder="L / 42" />}
        </div>
        <Field label="Remarks"><textarea className="x-control" rows={2} value={f.notes} placeholder="e.g. Main GPR unit" onChange={e => set('notes')(e.target.value)} /></Field>
        <div className="iv-g2">
          <Text label="Cost (RM) · optional" type="number" step="0.01" value={f.purchase_price} onChange={set('purchase_price')} hint="Not needed for tracking" />
        </div>
      </form>
    </Modal>
  )
}

// ── Consumable ──────────────────────────────────────────────
export function ConsumableForm({ consumable, data, isAdmin, onClose, onSaved }) {
  const [sure, setSure] = useState(false)
  const [f, setF] = useState(() => ({ code: '', name: '', category: categories()[0]?.name || '', unit: 'pc', qty: '', reorder_level: '', unit_cost: '', supplier: '', store_spot: '', notes: '', ...(consumable || {}), ...(consumable ? { category: catLabel(consumable.category) } : {}) }))
  const set = k => v => setF(p => ({ ...p, [k]: v ?? '' }))
  const { busy, error, setError, run } = useSave(onSaved)
  const prefix = consumable ? '' : codePrefix(f.code || '')
  const suggestion = prefix ? nextTag(usedCodes(data), prefix) : ''
  const nameOptions = data.consumables.filter(c => c.id !== consumable?.id)
    .map(c => ({ name: c.name, c, sub: [c.code, `${Number(c.qty)} ${c.unit} in stock`, catLabel(c.category)].filter(Boolean).join(' · ') }))
  const same = !consumable && data.consumables.find(c => norm(c.name) === norm(f.name))
  function submit(e) {
    e.preventDefault()
    if (!f.name.trim()) return setError('Name is needed.')
    const code = String(f.code || '').trim().toUpperCase()
    const clash = code && (data.items.find(i => i.tag === code) || data.consumables.find(c => c.code === code && c.id !== consumable?.id))
    if (clash) return setError(`${code} is already used by ${clash.name}.`)
    run(() => saveConsumable(f, consumable?.id), consumable ? 'Saved' : `${f.name} added`)
  }
  const usedTimes = consumable ? data.moves.filter(m => m.consumable_id === consumable.id).length : 0
  const del = consumable && isAdmin && (sure
    ? <>
        <span className="iv-ferr" role="alert" style={{ marginRight: 'auto' }}>{error || `Delete ${consumable.name} for good?${usedTimes ? ' Its used / restock records go too.' : ''}`}</span>
        <Button variant="danger" disabled={busy} onClick={() => run(() => deleteConsumable(consumable.id), `${consumable.name} deleted`)}>Yes, delete</Button>
        <Button disabled={busy} onClick={() => setSure(false)}>Keep</Button>
      </>
    : <Button variant="danger-outline" icon={Trash2} disabled={busy} style={{ marginRight: 'auto' }} onClick={() => setSure(true)}>Delete</Button>)
  return (
    <Modal title={consumable ? `Edit ${consumable.name}` : 'Add consumable'} onClose={onClose}
      footer={sure ? del : <>{del}<FormFoot error={error} busy={busy} onCancel={onClose} /></>}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <div className="iv-photo-row">
          <div className="iv-photo">{f.photo_url ? <img src={f.photo_url} alt="" /> : <ImagePlus />}</div>
          <FileButton label={f.photo_url ? 'Change photo' : 'Add photo'} folder="consumables" onUploaded={url => set('photo_url')(url)} />
        </div>
        <div className="iv-g2">
          {consumable
            ? <Text label="Product ID" value={f.code} onChange={v => set('code')(v.toUpperCase())} />
            : <NameSuggest label="Product ID" heading="Product IDs in use" value={f.code} onChange={v => set('code')(v.toUpperCase())} options={seriesOptions(data)} showAll autoFocus
                placeholder={`X-${catOf(f.category)?.code || 'CF'}-SPR-007`}
                onPick={o => setF(p => ({ ...p, code: o.next, category: catLabel(data.consumables.find(c => String(c.code || '').startsWith(`${o.name}-`))?.category) || p.category }))}
                hint={suggestion ? <>Next free: <button type="button" className="iv-link" onClick={() => set('code')(suggestion)}>{suggestion}</button></> : 'Optional. Pick a series to get its next number, or type a new one'} />}
          <NameSuggest label="Name" value={f.name} onChange={set('name')} options={nameOptions} placeholder="Start typing, e.g. spray"
            onPick={o => setF(p => ({ ...p, name: o.name, category: catLabel(o.c.category), unit: o.c.unit || p.unit, store_spot: p.store_spot || o.c.store_spot || '' }))}
            hint={same ? `Already in stock (${Number(same.qty)} ${same.unit}). To add more, use Restock on it instead.` : 'Pick from the list if it is already in stock'} />
          <CategoryPick value={f.category} onChange={set('category')} />
          <NameSuggest label="Unit" heading="Units in use" value={f.unit} onChange={set('unit')} options={usedValues(data.consumables.map(c => c.unit))} showAll placeholder="pc / m / pair / litre" />
          {!consumable && <Text label="Quantity now" type="number" step="0.01" value={f.qty} onChange={set('qty')} />}
          <Text label="Reorder when at or below" type="number" step="0.01" value={f.reorder_level} onChange={set('reorder_level')} />
          <Text label="Cost per unit (RM)" type="number" step="0.01" value={f.unit_cost} onChange={set('unit_cost')} hint="Used for job cost per site" />
          <NameSuggest label="Supplier" heading="Suppliers used" value={f.supplier} onChange={set('supplier')} options={usedValues(data.consumables.map(c => c.supplier))} showAll />
          <NameSuggest label="Location in store" heading="Locations in use" value={f.store_spot} onChange={set('store_spot')} onPick={o => set('store_spot')(o.name)}
            options={locationOptions(data)} placeholder="Start typing, e.g. A-R07" showAll />
        </div>
        {consumable && <p className="iv-hint">To change the quantity use Restock or Adjust, so the change is logged.</p>}
      </form>
    </Modal>
  )
}

// mode: used | restock | adjust
export function StockForm({ consumable, mode, data, memberId, onClose, onSaved }) {
  const [qty, setQty] = useState(mode === 'adjust' ? String(consumable.qty) : '')
  const [siteId, setSiteId] = useState('')
  const [note, setNote] = useState('')
  const { busy, error, setError, run } = useSave(onSaved)
  const title = { used: 'Use at site', restock: 'Restock', adjust: 'Adjust count' }[mode]
  function submit(e) {
    e.preventDefault()
    const n = Number(qty)
    if (qty === '' || Number.isNaN(n) || n < 0) return setError('Enter a quantity.')
    if (mode === 'used' && n > Number(consumable.qty)) return setError(`Only ${consumable.qty} ${consumable.unit} in stock.`)
    const delta = mode === 'used' ? -n : mode === 'restock' ? n : n - Number(consumable.qty)
    run(() => changeStock({ consumableId: consumable.id, delta, kind: mode, siteId: siteId || null, memberId, byId: memberId, note }), `${consumable.name}: ${title.toLowerCase()} saved`)
  }
  return (
    <Modal title={`${title} · ${consumable.name}`} size="sm" onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} />}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <p className="iv-hint">In stock: <b>{consumable.qty} {consumable.unit}</b></p>
        <Text label={mode === 'adjust' ? `Counted (${consumable.unit})` : `Quantity (${consumable.unit})`} type="number" step="0.01" min="0" value={qty} onChange={setQty} autoFocus />
        {mode === 'used' && <Pick label="Site" value={siteId} onChange={setSiteId} options={[{ value: '', label: 'No site / office use' }, ...data.activeSites.map(s => ({ value: s.id, label: siteLabel(s) }))]} />}
        <Text label="Note" value={note} onChange={setNote} placeholder={mode === 'restock' ? 'PO / supplier' : ''} />
      </form>
    </Modal>
  )
}

// ── Plan (maintenance / certificate) ────────────────────────
export function PlanForm({ plan, item, data, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ item_id: item.id, title: '', kind: 'service', every_days: '', every_meter: '', last_done: '', last_meter: '', next_due: '', doc_url: '', ...(plan || {}) }))
  const set = k => v => setF(p => ({ ...p, [k]: v }))
  const { busy, error, setError, run } = useSave(onSaved)
  const cert = isCertKind(f.kind)
  function submit(e) {
    e.preventDefault()
    if (!f.title.trim()) return setError('Give the plan a name.')
    if (!f.every_days && !f.every_meter && !f.next_due) return setError('Set how often, or a due / expiry date.')
    run(() => savePlan(f, plan?.id), 'Plan saved')
  }
  return (
    <Modal title={`${plan ? 'Edit' : 'New'} plan · ${item.tag}`} onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} />}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <div className="iv-g2">
          <Pick label="Type" value={f.kind} onChange={v => setF(p => ({ ...p, kind: v, title: p.title || PLAN_KINDS.find(k => k.key === v)?.label }))} options={PLAN_KINDS.map(k => ({ value: k.key, label: k.label }))} />
          <NameSuggest label="Name" heading="Plans in use" value={f.title} onChange={set('title')} options={usedValues(data.plans.map(p => p.title))} showAll placeholder={cert ? 'Annual calibration' : 'Oil & filter change'} autoFocus />
          <Text label="Repeat every (days)" type="number" value={f.every_days} onChange={set('every_days')} hint="90 = 3 months, 365 = yearly" />
          {hasMeter(item) && !cert && <Text label={`or every (${meterUnit(item)})`} type="number" value={f.every_meter} onChange={set('every_meter')} hint={`Meter now: ${item.meter ?? '—'} ${meterUnit(item)}`} />}
          <Text label="Last done" type="date" value={f.last_done} onChange={v => setF(p => ({ ...p, last_done: v, next_due: p.every_days && v ? addDays(v, Number(p.every_days)) : p.next_due }))} />
          {hasMeter(item) && !cert && <Text label={`Meter at last service (${meterUnit(item)})`} type="number" value={f.last_meter} onChange={set('last_meter')} />}
          <Text label={cert ? 'Expires on' : 'Next due'} type="date" value={f.next_due} onChange={set('next_due')} />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <FileButton label={f.doc_url ? 'Replace document' : 'Attach certificate / PDF'} accept="image/*,application/pdf" folder="docs" icon={Paperclip} onUploaded={url => set('doc_url')(url)} />
          {f.doc_url && <a href={f.doc_url} target="_blank" rel="noreferrer" className="iv-link">View attached</a>}
        </div>
      </form>
    </Modal>
  )
}

// ── Service record (completes a plan when given one) ────────
export function ServiceForm({ item, plan, data, memberId, onClose, onSaved }) {
  const cert = plan && isCertKind(plan.kind)
  const [f, setF] = useState({ title: plan?.title || '', kind: cert ? 'calibration' : 'service', done_on: todayIso(), cost: '', vendor: '', meter_at: item.meter ?? '', note: '', doc_url: '', next_due: '' })
  const set = k => v => setF(p => ({ ...p, [k]: v }))
  const { busy, error, setError, run } = useSave(onSaved)
  const autoNext = plan?.every_days ? addDays(f.done_on || todayIso(), plan.every_days) : ''
  function submit(e) {
    e.preventDefault()
    if (!f.title.trim()) return setError('What was done?')
    run(() => logService({ item, plan, form: f, byId: memberId }), 'Service logged')
  }
  return (
    <Modal title={`${cert ? 'Renew' : 'Log service'} · ${item.tag}`} onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} label={cert ? 'Save renewal' : 'Save'} />}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <div className="iv-g2">
          <NameSuggest label="What was done" heading="Done before" value={f.title} onChange={set('title')} options={usedValues(data.logs.filter(l => !['fault', 'repair'].includes(l.kind)).map(l => l.title))} showAll autoFocus={!plan} />
          <Text label="Date" type="date" value={f.done_on} onChange={set('done_on')} />
          <Text label="Cost (RM)" type="number" step="0.01" value={f.cost} onChange={set('cost')} />
          <NameSuggest label="Done by / vendor" heading="Vendors used" value={f.vendor} onChange={set('vendor')} options={usedValues(data.logs.map(l => l.vendor))} showAll />
          {hasMeter(item) && <Text label={`Meter reading (${meterUnit(item)})`} type="number" step="0.1" value={f.meter_at} onChange={set('meter_at')} />}
          {plan && <Text label={cert ? 'New expiry date' : 'Next due'} type="date" value={f.next_due || autoNext} onChange={set('next_due')} hint={autoNext ? `Worked out from "every ${plan.every_days} days"` : ''} />}
        </div>
        <Field label="Note"><textarea className="x-control" rows={2} value={f.note} onChange={e => set('note')(e.target.value)} /></Field>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <FileButton label={f.doc_url ? 'Replace file' : cert ? 'Attach new certificate' : 'Attach invoice / photo'} accept="image/*,application/pdf" folder="docs" icon={Paperclip} onUploaded={url => set('doc_url')(url)} />
          {f.doc_url && <a href={f.doc_url} target="_blank" rel="noreferrer" className="iv-link">View</a>}
        </div>
      </form>
    </Modal>
  )
}

// ── Fault / send to repair ──────────────────────────────────
export function FaultForm({ item, data, memberId, toRepair: initialRepair = false, onClose, onSaved }) {
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [vendor, setVendor] = useState('')
  const [photo, setPhoto] = useState('')
  const [toRepair, setToRepair] = useState(initialRepair)
  const { busy, error, setError, run } = useSave(onSaved)
  function submit(e) {
    e.preventDefault()
    if (!title.trim()) return setError('Say what is wrong.')
    run(() => reportFault({ item, title, note, photoUrl: photo, byId: memberId, toRepair, vendor }), toRepair ? `${item.tag} sent to repair` : 'Fault reported')
  }
  return (
    <Modal title={`${toRepair ? 'Send to repair' : 'Report fault'} · ${item.tag}`} onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} label={toRepair ? 'Send to repair' : 'Report'} />}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <NameSuggest label="What is wrong" heading="Reported before" value={title} onChange={setTitle} options={usedValues(data.logs.filter(l => ['fault', 'repair'].includes(l.kind)).map(l => l.title))} placeholder="Motor sparking, no power" autoFocus />
        <Field label="Details"><textarea className="x-control" rows={2} value={note} onChange={e => setNote(e.target.value)} /></Field>
        <label className="iv-check"><input type="checkbox" checked={toRepair} onChange={e => setToRepair(e.target.checked)} /> Take it out of use and send to repair</label>
        {toRepair && <NameSuggest label="Repair vendor" heading="Vendors used" value={vendor} onChange={setVendor} options={usedValues(data.logs.map(l => l.vendor))} showAll placeholder="Workshop name" />}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <FileButton label={photo ? 'Change photo' : 'Add photo'} folder="faults" onUploaded={setPhoto} />
          {photo && <img src={photo} alt="" className="iv-thumb" />}
        </div>
      </form>
    </Modal>
  )
}

export function CloseRepairForm({ log, item, data, memberId, onClose, onSaved }) {
  const [cost, setCost] = useState('')
  const [vendor, setVendor] = useState(log.vendor || '')
  const [note, setNote] = useState('')
  const { busy, error, run } = useSave(onSaved)
  return (
    <Modal title={`Fixed · ${item?.tag || ''}`} size="sm" onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} label={item?.status === 'repair' ? 'Fixed — back to store' : 'Mark fixed'} />}>
      <form id="iv-form" className="iv-form" onSubmit={e => { e.preventDefault(); run(() => closeRepair(log, { cost, vendor, note, byId: memberId, item }), 'Repair closed') }}>
        <p className="iv-hint">{log.title}</p>
        <Text label="Repair cost (RM)" type="number" step="0.01" value={cost} onChange={setCost} autoFocus />
        <NameSuggest label="Vendor" heading="Vendors used" value={vendor} onChange={setVendor} options={usedValues(data.logs.map(l => l.vendor))} showAll />
        <Text label="What was fixed" value={note} onChange={setNote} />
      </form>
    </Modal>
  )
}

// ── Booking ─────────────────────────────────────────────────
export function BookingForm({ data, itemIds: initialIds = [], memberId, onClose, onSaved }) {
  const [siteId, setSiteId] = useState('')
  const [start, setStart] = useState(todayIso())
  const [end, setEnd] = useState(todayIso())
  const [note, setNote] = useState('')
  const [ids, setIds] = useState(() => new Set(initialIds))
  const [q, setQ] = useState('')
  const { busy, error, setError, run } = useSave(onSaved)
  const upcoming = data.activeSites

  function pickSite(id) {
    setSiteId(id)
    const s = upcoming.find(x => x.id === id)
    if (s?.scheduled_date) { setStart(s.scheduled_date); setEnd(s.end_date || s.scheduled_date) }
  }
  const clashes = useMemo(() => [...ids].flatMap(id => bookingClashes(data.bookings, id, start, end).map(b => ({ b, item: data.items.find(i => i.id === id) }))), [ids, start, end, data])
  const list = data.items.filter(i => !['retired', 'lost'].includes(i.status) && (!q || `${i.tag} ${i.name}`.toLowerCase().includes(q.toLowerCase())))
  function toggle(id) { setIds(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n }) }
  function submit(e) {
    e.preventDefault()
    if (!siteId) return setError('Pick the site.')
    if (!ids.size) return setError('Pick at least one item.')
    if (end < start) return setError('End date is before start date.')
    run(() => saveBookings({ itemIds: [...ids], siteId, start, end, note, byId: memberId }), `${ids.size} item${ids.size === 1 ? '' : 's'} booked`)
  }
  return (
    <Modal title="Book equipment for a site" size="lg" onClose={onClose} footer={<FormFoot error={error} busy={busy} onCancel={onClose} label={`Book ${ids.size || ''}`} />}>
      <form id="iv-form" onSubmit={submit} className="iv-form">
        <Pick label="Site" value={siteId} onChange={pickSite} options={[{ value: '', label: 'Choose a site…' }, ...upcoming.map(s => ({ value: s.id, label: siteLabel(s) }))]} />
        <div className="iv-g2">
          <Text label="From" type="date" value={start} onChange={setStart} />
          <Text label="To" type="date" value={end} onChange={setEnd} />
        </div>
        <Text label="Note" value={note} onChange={setNote} />
        {clashes.length > 0 && (
          <div className="iv-warn">
            {clashes.map(({ b, item }) => <div key={b.id}><b>{item?.tag}</b> is already booked for {data.siteMap.get(b.site_id)?.site_name || 'another site'} ({fmtDate(b.start_date)} – {fmtDate(b.end_date)})</div>)}
          </div>
        )}
        <input className="x-control" placeholder="Search items…" value={q} onChange={e => setQ(e.target.value)} />
        <div className="iv-picklist">
          {list.map(i => (
            <label key={i.id} className="iv-check">
              <input type="checkbox" checked={ids.has(i.id)} onChange={() => toggle(i.id)} />
              <b>{i.tag}</b> {i.name} <small>{catLabel(i.category)}</small>
            </label>
          ))}
        </div>
      </form>
    </Modal>
  )
}

// ── Category ────────────────────────────────────────────────
const METER_OPTIONS = [{ value: '', label: 'No meter' }, { value: 'h', label: 'Run hours (h)' }, { value: 'km', label: 'Kilometres (km)' }]

// Category select with "+ Add new category" at the end, which opens a small inline form
export function CategoryPick({ value, onChange, label = 'Category' }) {
  const [adding, setAdding] = useState(false)
  const [n, setN] = useState({ name: '', code: '', meter: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  async function add() {
    const name = n.name.trim()
    if (!name) return setErr('Type a name.')
    if (categories().some(c => c.name.toLowerCase() === name.toLowerCase())) return setErr(`${name} is already in the list.`)
    setBusy(true); setErr(null)
    try {
      const saved = await saveCategory(n, null)
      onChange(saved.name)
      setAdding(false); setN({ name: '', code: '', meter: '' })
      toast(`Category ${saved.name} added`)
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }

  if (adding) {
    return (
      <Field label={`New ${label.toLowerCase()}`}>
        <div className="iv-newcat">
          <input className="x-control" placeholder="e.g. Vehicle" value={n.name} autoFocus onChange={e => setN(p => ({ ...p, name: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
          <input className="x-control code" placeholder="Code e.g. VH" maxLength={4} value={n.code} onChange={e => setN(p => ({ ...p, code: e.target.value.toUpperCase() }))} title="Middle part of the Product ID, e.g. X-VH-..." />
          <select className="x-select" value={n.meter} onChange={e => setN(p => ({ ...p, meter: e.target.value }))} title="Items in this category have a meter">
            {METER_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <div className="acts">
            <Button size="sm" variant="primary" onClick={add} disabled={busy}>{busy ? 'Adding…' : 'Add'}</Button>
            <Button size="sm" onClick={() => { setAdding(false); setErr(null) }} disabled={busy}>Cancel</Button>
          </div>
          {err && <span className="iv-ferr">{err}</span>}
        </div>
      </Field>
    )
  }
  return (
    <Field label={label}>
      <select className="x-select" value={catLabel(value)} onChange={e => (e.target.value === '__new' ? setAdding(true) : onChange(e.target.value))}>
        {catOptions(value).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        <option value="__new">+ Add new category…</option>
      </select>
    </Field>
  )
}

// Add, rename (moves every item over), set the Product ID code / meter, or delete unused categories
export function CategoryManager({ data, onClose, onSaved }) {
  const [rows, setRows] = useState(() => categories().map(c => ({ ...c, was: c.name })))
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [changed, setChanged] = useState(false)
  const used = name => data.items.filter(i => catLabel(i.category) === name).length + data.consumables.filter(c => catLabel(c.category) === name).length
  const patch = (i, p) => setRows(list => list.map((r, j) => (j === i ? { ...r, ...p, dirty: true } : r)))

  async function save(i) {
    const r = rows[i]
    const name = r.name.trim()
    if (!name) return setError('A category needs a name.')
    if (rows.some((x, j) => j !== i && x.name.trim().toLowerCase() === name.toLowerCase())) return setError(`${name} is already in the list.`)
    setBusy(i); setError(null)
    try {
      const saved = await saveCategory(r, r.id, r.was)
      setRows(list => list.map((x, j) => (j === i ? { ...saved, was: saved.name } : x)))
      setChanged(true)
    } catch (e) { setError(e.message) }
    setBusy(null)
  }
  async function remove(i) {
    const r = rows[i]
    setBusy(i); setError(null)
    try {
      if (r.id) await deleteCategory(r.id)
      setRows(list => list.filter((_, j) => j !== i))
      setChanged(true)
    } catch (e) { setError(e.message) }
    setBusy(null)
  }
  const close = () => (changed ? onSaved() : onClose())

  return (
    <Modal title="Categories" size="lg" onClose={close}
      footer={<>{error && <span className="iv-ferr" role="alert">{error}</span>}<Button variant="primary" onClick={close}>Done</Button></>}>
      <p className="iv-hint" style={{ marginTop: 0 }}>One list for equipment and stock, the same as the stockcard Excel. <b>Code</b> is the middle of the Product ID (X-<b>EQ</b>-GPR-001). Renaming moves every item in it.</p>
      <div className="iv-catlist">
        <div className="iv-cat h"><span>Name</span><span>Code</span><span>Meter</span><span>Items</span><span /></div>
        {rows.map((r, i) => {
          const n = r.was ? used(r.was) : 0
          return (
            <div key={r.id || `new-${i}`} className="iv-cat">
              <input className="x-control" value={r.name} onChange={e => patch(i, { name: e.target.value })} aria-label="Category name" placeholder="New category" />
              <input className="x-control" value={r.code || ''} maxLength={4} onChange={e => patch(i, { code: e.target.value.toUpperCase() })} aria-label="Code" />
              <select className="x-select" value={r.meter || ''} onChange={e => patch(i, { meter: e.target.value })} aria-label="Meter">
                {METER_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <span className="n">{n || '—'}</span>
              <span className="acts">
                {(r.dirty || !r.id) && <Button size="sm" variant="primary" disabled={busy === i} onClick={() => save(i)}>{busy === i ? '…' : 'Save'}</Button>}
                {!n && <Button size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete ${r.name || 'category'}`} disabled={busy === i} onClick={() => remove(i)} />}
              </span>
            </div>
          )
        })}
      </div>
      <Button size="sm" icon={Plus} style={{ marginTop: 10 }} onClick={() => setRows(list => [...list, { name: '', code: '', meter: '', dirty: true }])}>Add category</Button>
    </Modal>
  )
}

// ── Name with suggestions ───────────────────────────────────
// Typing shows names already in Inventory (closest first), so the same thing isn't
// added under a slightly different name. options: [{ name, sub }]; onPick(option).
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
// Store locations already used, with what is kept there
function locationOptions(data) {
  const by = new Map()
  for (const r of [...data.items.filter(i => i.status !== 'retired'), ...data.consumables]) {
    const spot = String(r.store_spot || '').trim()
    if (!spot) continue
    const list = by.get(spot) || []
    list.push(r.name); by.set(spot, list)
  }
  return [...by].map(([name, list]) => ({ name, sub: `${list.length} here · ${[...new Set(list)].slice(0, 2).join(', ')}${new Set(list).size > 2 ? ' …' : ''}` }))
}

// Distinct values already typed somewhere, most used first: [{ name, sub }]
function usedValues(values, what = 'Used') {
  const count = new Map()
  for (const v of values) { const s = String(v || '').trim(); if (s) count.set(s, (count.get(s) || 0) + 1) }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => ({ name, sub: `${what} ${n}×` }))
}

// Product ID series in use (X-EQ-BAT-003 → X-EQ-BAT), each with its next free number
function seriesOptions(data) {
  const used = usedCodes(data)
  const by = new Map()
  for (const c of used) {
    const s = String(c || '').toUpperCase().replace(/-[0-9]+$/, '')
    if (s && s !== String(c).toUpperCase()) by.set(s, (by.get(s) || 0) + 1)
  }
  return [...by].map(([name, n]) => ({ name, next: nextTag(used, name), sub: `${n} in use · next free ${nextTag(used, name)}` }))
}

// Text box that suggests from options. onPick defaults to filling the box with the picked name.
// showAll: also list options when the box is empty (for short lists like units or vendors).
export function NameSuggest({ label, value, onChange, onPick, options, placeholder, hint, autoFocus, heading = 'Already in Inventory', showAll, disabled }) {
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const q = norm(value)
  const choose = onPick || (o => onChange(o.name))
  // With showAll, an empty box or one that already holds a listed value shows the whole list
  const listAll = showAll && (!q || options.some(o => norm(o.name) === q))
  const matches = listAll ? options.filter(o => norm(o.name) !== q).slice(0, 8) : !q ? [] : options
    .map(o => { const n = norm(o.name); const at = n.indexOf(q); const words = q.split(' ').every(w => n.includes(w)); return { o, rank: at === 0 ? 0 : at > 0 ? 1 : words ? 2 : 9 } })
    .filter(m => m.rank < 9 && norm(m.o.name) !== q)
    .sort((a, b) => a.rank - b.rank || a.o.name.localeCompare(b.o.name))
    .slice(0, 8).map(m => m.o)
  const show = open && matches.length > 0

  function pick(o) { choose(o); setOpen(false) }
  function key(e) {
    if (!show) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(matches.length - 1, h + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); pick(matches[Math.min(hi, matches.length - 1)]) }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
  }

  return (
    <Field label={label} hint={hint}>
      <div className="iv-suggest">
        <input className="x-control" value={value ?? ''} placeholder={placeholder} autoFocus={autoFocus} autoComplete="off" disabled={disabled}
          role="combobox" aria-expanded={show} aria-autocomplete="list"
          onChange={e => { onChange(e.target.value); setOpen(true); setHi(0) }}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={key} />
        {show && (
          <ul className="iv-suggest-list" role="listbox">
            <li className="h">{heading}</li>
            {matches.map((o, i) => (
              <li key={o.name} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''}
                onMouseDown={e => { e.preventDefault(); pick(o) }} onMouseEnter={() => setHi(i)}>
                <b>{o.name}</b>{o.sub && <small>{o.sub}</small>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  )
}
