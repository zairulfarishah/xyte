// Inventory — constants, loading, and every write (check-out / in, stock, maintenance).
// Tables are created by sql/setup-inventory.sql.
import { supabase } from '../../supabase'
import { shrinkPhoto } from '../../utils/photo'
import { notifyAdmin, notifyMany } from '../../utils/notify'
import { ADMIN_EMAIL } from '../../utils/admin'

export const BUCKET = 'inventory'

// Categories come from the inv_categories table (sql/migrate-inventory-categories.sql), one list
// for equipment and stock, following the Xradar stockcard Excel. Items store the category name.
// code = middle part of the Product ID (X-EQ-GPR-001 → EQ); meter = 'h' | 'km' when it has one.
export const DEFAULT_CATEGORIES = [
  { name: 'Scanning Equipment', code: 'EQ' },
  { name: 'Equipment', code: 'EQ' },
  { name: 'Spare Part', code: 'SP' },
  { name: 'Accessory', code: 'AC' },
  { name: 'Tool', code: 'TL' },
  { name: 'Consumable', code: 'CF' },
  { name: 'Safety Equipment', code: 'SF' },
  { name: 'PPE', code: 'SF' },
  { name: 'Office Equipment', code: 'OF' },
]
let catList = DEFAULT_CATEGORIES
export const categories = () => catList
export function setCategories(list) { catList = list?.length ? list : DEFAULT_CATEGORIES }

// Rows saved before categories followed the Excel still hold the old built-in keys
const OLD_KEYS = {
  scanner: 'Equipment', power_tool: 'Equipment', cutting: 'Equipment', demolition: 'Equipment', power: 'Equipment',
  pump: 'Equipment', access: 'Equipment', it: 'Office Equipment', tool: 'Tool', safety: 'Safety Equipment', vehicle: 'Vehicle',
  ppe: 'PPE', other: 'Equipment', bits: 'Consumable', blades: 'Consumable', marking: 'Consumable', spares: 'Spare Part',
  accessory: 'Accessory', office: 'Office Equipment', fuel: 'Consumable',
}
export const catLabel = name => OLD_KEYS[name] || name || 'No category'
export const catOf = name => catList.find(c => c.name === catLabel(name))
export const catOptions = (current) => {
  const names = catList.map(c => c.name)
  const cur = current && catLabel(current)
  return [...names, ...(cur && !names.includes(cur) ? [cur] : [])].map(n => ({ value: n, label: n }))
}

// Machines count run hours, vehicles count km — set per category
export const meterUnit = item => catOf(item?.category)?.meter || 'h'
export const hasMeter = item => !!catOf(item?.category)?.meter
export const isPpe = item => /ppe/i.test(catLabel(item?.category))

export async function saveCategory(form, id, oldName) {
  const row = {
    name: form.name.trim(), code: String(form.code || '').trim().toUpperCase() || null,
    meter: form.meter || null, ...(form.sort != null && form.sort !== '' ? { sort: Number(form.sort) } : {}),
  }
  const saved = id
    ? must(await supabase.from('inv_categories').update(row).eq('id', id).select().single())
    : must(await supabase.from('inv_categories').insert(row).select().single())
  if (id && oldName && oldName !== row.name) {
    must(await supabase.from('inv_items').update({ category: row.name }).eq('category', oldName))
    must(await supabase.from('inv_consumables').update({ category: row.name }).eq('category', oldName))
  }
  setCategories([...catList.filter(c => c.id !== saved.id && c.name !== saved.name), saved].sort((a, b) => (a.sort ?? 100) - (b.sort ?? 100) || a.name.localeCompare(b.name)))
  return saved
}
export async function deleteCategory(id) {
  must(await supabase.from('inv_categories').delete().eq('id', id))
  setCategories(catList.filter(c => c.id !== id))
}
// Categories the import needs that aren't in the list yet
export async function ensureCategories(list) {
  const missing = list.filter(c => c.name && !catList.some(x => x.name === c.name))
  for (const c of missing) await saveCategory({ name: c.name, code: c.code }, null)
}


export const ITEM_STATUS = {
  store:   { label: 'In store', tone: 'success' },
  site:    { label: 'On site',  tone: 'info' },
  issued:  { label: 'With person', tone: 'orange' },
  repair:  { label: 'Repair',   tone: 'review' },
  lost:    { label: 'Lost',     tone: 'danger' },
  retired: { label: 'Retired',  tone: 'neutral' },
}

export const PLAN_KINDS = [
  { key: 'service',     label: 'Service' },
  { key: 'inspection',  label: 'Inspection' },
  { key: 'calibration', label: 'Calibration' },
  { key: 'certificate', label: 'Certificate (DOSH / PMA)' },
  { key: 'road_tax',    label: 'Road tax' },
  { key: 'insurance',   label: 'Insurance' },
  { key: 'replace',     label: 'Replace by' },
]
export const planKindLabel = k => PLAN_KINDS.find(p => p.key === k)?.label || 'Service'
// Plans that end in a document with an expiry date rather than workshop work
export const isCertKind = k => ['calibration', 'certificate', 'road_tax', 'insurance'].includes(k)

export const MOVE_LABEL = {
  out: 'Out to site', in: 'Returned', issue: 'Issued', return: 'Returned',
  repair_out: 'Sent to repair', repair_in: 'Back from repair', lost: 'Marked lost', found: 'Found',
  used: 'Used', restock: 'Restocked', adjust: 'Count adjusted',
}

// ── dates ───────────────────────────────────────────────────
const pad = n => String(n).padStart(2, '0')
export const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const todayIso = () => isoDate(new Date())
export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  return isoDate(d)
}
export function daysBetween(fromIso, toIso) {
  return Math.round((new Date(`${toIso}T00:00:00`) - new Date(`${fromIso}T00:00:00`)) / 86400000)
}
export function fmtDate(v, withYear = false) {
  if (!v) return '—'
  const d = new Date(String(v).length <= 10 ? `${v}T00:00:00` : v)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-MY', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' })
}
export function fmtTime(v) {
  const d = new Date(v)
  return d.toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}
export const rm = n => (n == null || n === '' ? '—' : `RM ${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`)
export const num = v => (v === '' || v == null ? null : Number(v))

// ── derived state ───────────────────────────────────────────
export const isOut = item => item.status === 'site' || item.status === 'issued'
export const isOverdue = (item, today = todayIso()) => isOut(item) && !!item.due_back && item.due_back < today

// state: overdue | soon | ok ; pct: how far through the cycle (0–1); text: "3 days late" / "in 5 days" / "12 h left"
export function planState(plan, item, today = todayIso()) {
  const parts = []
  if (plan.next_due) {
    const days = daysBetween(today, plan.next_due)
    const span = plan.every_days || 30
    parts.push({ late: days < 0, soon: days <= 14, pct: 1 - Math.max(0, days) / span,
      text: days < 0 ? `${-days} day${days === -1 ? '' : 's'} late` : days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}` })
  }
  if (plan.every_meter && item?.meter != null) {
    const used = Number(item.meter) - Number(plan.last_meter || 0)
    const left = Number(plan.every_meter) - used
    const unit = meterUnit(item)
    parts.push({ late: left < 0, soon: left <= plan.every_meter * 0.1, pct: used / plan.every_meter,
      text: left < 0 ? `${Math.round(-left)} ${unit} over` : `${Math.round(left)} ${unit} left` })
  }
  if (!parts.length) return { state: 'ok', pct: 0, text: 'No due date' }
  const worst = parts.reduce((a, b) => (b.pct > a.pct ? b : a))
  return { state: parts.some(p => p.late) ? 'overdue' : parts.some(p => p.soon) ? 'soon' : 'ok', pct: Math.min(1, Math.max(0, worst.pct)), text: worst.text }
}

export const isLow = c => Number(c.qty) <= Number(c.reorder_level || 0)

// ── loading ─────────────────────────────────────────────────
const SITE_COLS = 'id, site_name, location, scheduled_date, end_date, site_status, is_hidden, site_assignments(assignment_role, member_id, work_date)'

export async function loadInventory() {
  const today = todayIso()
  const [items, kits, cons, plans, logs, bookings, moves, sites, members, cats] = await Promise.all([
    supabase.from('inv_items').select('*').order('tag'),
    supabase.from('inv_kits').select('*').order('name'),
    supabase.from('inv_consumables').select('*').order('name'),
    supabase.from('inv_plans').select('*').eq('active', true),
    supabase.from('inv_service_logs').select('*').order('done_on', { ascending: false }).limit(400),
    supabase.from('inv_bookings').select('*').gte('end_date', addDays(today, -1)).order('start_date'),
    supabase.from('inv_moves').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('sites').select(SITE_COLS).eq('is_hidden', false).in('site_status', ['upcoming', 'ongoing']).order('scheduled_date'),
    supabase.from('team_members').select('id, full_name, short_name, avatar_url, email, is_hidden').order('full_name'),
    supabase.from('inv_categories').select('*').order('sort').order('name'),
  ])
  const firstError = [items, kits, cons, plans, logs, bookings, moves, sites, members].find(r => r.error)?.error
  if (firstError) throw firstError
  // Before sql/migrate-inventory-categories.sql is run the list falls back to the Excel defaults
  setCategories(cats.error ? null : cats.data)

  // Sites that items, bookings or moves point at but that are finished or hidden still need a name
  const siteMap = new Map((sites.data || []).map(s => [s.id, s]))
  const missing = [...new Set([...(items.data || []), ...(bookings.data || []), ...(moves.data || [])].map(r => r.site_id).filter(id => id && !siteMap.has(id)))]
  if (missing.length) {
    const { data } = await supabase.from('sites').select(SITE_COLS).in('id', missing)
    ;(data || []).forEach(s => siteMap.set(s.id, s))
  }
  return {
    items: items.data || [], kits: kits.data || [], consumables: cons.data || [], plans: plans.data || [],
    logs: logs.data || [], bookings: bookings.data || [], moves: moves.data || [],
    activeSites: sites.data || [], siteMap, members: members.data || [],
    categories: categories(), categoriesReady: !cats.error,
  }
}

// ── uploads ─────────────────────────────────────────────────
export async function uploadFile(file, folder) {
  const small = await shrinkPhoto(file)
  const ext = (small.name.split('.').pop() || 'bin').toLowerCase()
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, small)
  if (error) throw error
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

// ── items ───────────────────────────────────────────────────
const must = ({ error, data }) => {
  if (error) {
    if (/registered_on|column .*condition/i.test(error.message)) throw new Error('Equipment needs a database update — run sql/migrate-inventory-categories.sql in Supabase.')
    if (/inv_categories/i.test(error.message)) throw new Error('Categories need a database update — run sql/migrate-inventory-categories.sql in Supabase.')
    if (/inv_consumables.*code|column .*code/i.test(error.message)) throw new Error('Consumable codes need a database update — run sql/migrate-inventory-codes.sql in Supabase.')
    throw error
  }
  return data
}

export async function saveItem(form, id, byId) {
  const row = {
    tag: form.tag.trim().toUpperCase(), name: form.name.trim(), category: form.category,
    brand: form.brand || null, model: form.model || null, serial_no: form.serial_no || null, condition: form.condition || null,
    photo_url: form.photo_url || null, registered_on: form.registered_on || null, purchase_price: num(form.purchase_price),
    store_spot: form.store_spot || null, meter: num(form.meter), size: form.size || null, notes: form.notes || null,
    updated_at: new Date().toISOString(),
  }
  if (id) return must(await supabase.from('inv_items').update(row).eq('id', id).select().single())
  return must(await supabase.from('inv_items').insert({ ...row, created_by: byId || null }).select().single())
}

export async function deleteItem(id) {
  must(await supabase.from('inv_items').delete().eq('id', id))
}

// Every code in use: equipment tags and consumable codes (one numbering for both)
export const usedCodes = data => [...data.items.map(i => i.tag), ...data.consumables.map(c => c.code).filter(Boolean)]

// Suggests the next free code for a prefix: "CD" → "CD-04", "X-EQ-GPR" → "X-EQ-GPR-012".
// Keeps the number width already used (3 digits for the X-.. style, else 2).
export function nextTag(codes, prefix) {
  const p = String(prefix || '').trim().toUpperCase().replace(/-+$/, '')
  if (!p) return ''
  const nums = codes.map(c => String(c || '').toUpperCase()).filter(c => c.startsWith(`${p}-`)).map(c => c.slice(p.length + 1)).filter(s => /^[0-9]+$/.test(s))
  const width = Math.max(p.includes('-') ? 3 : 2, ...nums.map(s => s.length))
  const next = nums.length ? Math.max(...nums.map(Number)) + 1 : 1
  return `${p}-${String(next).padStart(width, '0')}`
}
// The prefix part of a typed code, when it doesn't end in a number yet ("X-EQ-GPR-" → "X-EQ-GPR")
export const codePrefix = typed => (/[0-9]$/.test(typed) ? '' : String(typed || '').replace(/-+$/, ''))

// ── movements ───────────────────────────────────────────────
const batchId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

// Out to a site (siteId) or issued to a person (no siteId). consumables: [{ id, qty }] used at the site.
export async function checkOut({ itemIds = [], consumables = [], siteId, memberId, dueBack, note, photoUrl, byId }) {
  const batch = batchId()
  const now = new Date().toISOString()
  const kind = siteId ? 'out' : 'issue'
  if (itemIds.length) {
    must(await supabase.from('inv_items').update({
      status: siteId ? 'site' : 'issued', site_id: siteId || null, holder_id: memberId || null,
      out_since: now, due_back: dueBack || null, overdue_notified_on: null, updated_at: now,
    }).in('id', itemIds))
    must(await supabase.from('inv_moves').insert(itemIds.map(item_id => ({
      kind, item_id, site_id: siteId || null, member_id: memberId || null, by_id: byId || null, note: note || null, photo_url: photoUrl || null, batch,
    }))))
  }
  for (const line of consumables.filter(l => Number(l.qty) > 0)) {
    await changeStock({ consumableId: line.id, delta: -Number(line.qty), kind: 'used', siteId, memberId, byId, note, batch })
  }
}

// condition: ok | damaged | lost. Damaged opens a fault record and puts the item in Repair.
export async function checkIn({ items = [], condition = 'ok', note, photoUrl, byId, faultText }) {
  const batch = batchId()
  const now = new Date().toISOString()
  const status = condition === 'lost' ? 'lost' : condition === 'damaged' ? 'repair' : 'store'
  const ids = items.map(i => i.id)
  if (!ids.length) return
  must(await supabase.from('inv_items').update({
    status, site_id: null, holder_id: null, out_since: null, due_back: null, updated_at: now,
  }).in('id', ids))
  must(await supabase.from('inv_moves').insert(items.map(i => ({
    kind: condition === 'lost' ? 'lost' : i.status === 'issued' ? 'return' : 'in',
    item_id: i.id, site_id: i.site_id || null, member_id: i.holder_id || null, by_id: byId || null,
    condition, note: note || null, photo_url: photoUrl || null, batch,
  }))))
  if (condition === 'damaged') {
    must(await supabase.from('inv_service_logs').insert(items.map(i => ({
      item_id: i.id, kind: 'fault', status: 'open', title: faultText || note || 'Damaged on return', site_id: i.site_id || null,
      by_id: byId || null, doc_url: photoUrl || null,
    }))))
  }
}

// Fault reported while the item stays where it is (e.g. still on site)
export async function reportFault({ item, title, note, photoUrl, byId, toRepair, vendor }) {
  must(await supabase.from('inv_service_logs').insert({
    item_id: item.id, kind: toRepair ? 'repair' : 'fault', status: 'open', title, note: note || null, doc_url: photoUrl || null,
    vendor: vendor || null, site_id: item.site_id || null, by_id: byId || null,
  }))
  if (toRepair) await setStatus(item, 'repair', 'repair_out', byId, vendor ? `To ${vendor}` : note)
  await notifyAdmin(`Fault reported on ${item.tag} ${item.name}: ${title}`, 'Inventory', 'inventory')
}

// Simple status change with a log line (repair in/out, lost, found, retired)
export async function setStatus(item, status, kind, byId, note) {
  const now = new Date().toISOString()
  must(await supabase.from('inv_items').update({
    status, site_id: null, holder_id: null, out_since: null, due_back: null, updated_at: now,
  }).eq('id', item.id))
  if (kind) must(await supabase.from('inv_moves').insert({ kind, item_id: item.id, site_id: item.site_id || null, member_id: item.holder_id || null, by_id: byId || null, note: note || null }))
}

export async function closeRepair(log, { cost, vendor, note, byId, item }) {
  must(await supabase.from('inv_service_logs').update({
    status: 'closed', closed_on: todayIso(), cost: num(cost), vendor: vendor || log.vendor || null,
    note: [log.note, note].filter(Boolean).join(' · ') || null,
  }).eq('id', log.id))
  if (item?.status === 'repair') await setStatus(item, 'store', 'repair_in', byId, note)
}

// ── consumables ─────────────────────────────────────────────
export async function saveConsumable(form, id) {
  const row = {
    ...(form.code || id ? { code: String(form.code || '').trim().toUpperCase() || null } : {}),
    name: form.name.trim(), category: form.category, unit: form.unit || 'pc',
    reorder_level: num(form.reorder_level) || 0, unit_cost: num(form.unit_cost), supplier: form.supplier || null,
    store_spot: form.store_spot || null, notes: form.notes || null,
  }
  if (id) return must(await supabase.from('inv_consumables').update(row).eq('id', id).select().single())
  return must(await supabase.from('inv_consumables').insert({ ...row, qty: num(form.qty) || 0 }).select().single())
}

// Bulk import from the stockcard Excel (see ImportStock.jsx). rows: { code, name, serial, condition,
// remarks, location, unit, qty, reorder, cost, kind: 'item' | 'stock', cat }.
// Equipment with QTY n > 1 becomes n items tagged CODE-1 … CODE-n. Opening stock is logged as a restock.
export async function importStock(rows, byId) {
  // Categories from the sheet that aren't in the list yet are added, with the Product ID code
  await ensureCategories([...new Map(rows.map(r => [r.cat, { name: r.cat, code: r.code.split('-')[1] || null }])).values()])
  const note = r => [r.condition && `Condition: ${r.condition}`, r.remarks].filter(Boolean).join(' · ') || null
  const condition = r => (r.condition ? r.condition.replace(/^\w/, ch => ch.toUpperCase()) : null)
  const items = rows.filter(r => r.kind === 'item').flatMap(r => {
    const n = Math.max(1, Math.round(r.qty ?? 1))
    return Array.from({ length: n }, (_, k) => ({
      tag: n > 1 ? `${r.code}-${k + 1}` : r.code, name: r.name, category: r.cat, serial_no: n > 1 ? null : (r.serial || null),
      store_spot: r.location || null, purchase_price: r.cost ?? null, notes: r.remarks || null, condition: condition(r), status: 'store', created_by: byId || null,
    }))
  })
  const stock = rows.filter(r => r.kind === 'stock').map(r => ({
    code: r.code, name: r.name, category: r.cat, unit: !r.unit || /^each$/i.test(r.unit) ? 'pc' : r.unit.toLowerCase(),
    qty: Math.max(0, r.qty ?? 0), reorder_level: Math.max(0, r.reorder ?? 0), unit_cost: r.cost ?? null,
    store_spot: r.location || null, notes: note(r),
  }))
  if (stock.length) {
    const saved = must(await supabase.from('inv_consumables').insert(stock).select('id, qty'))
    const opening = saved.filter(c => Number(c.qty) > 0).map(c => ({ kind: 'restock', consumable_id: c.id, qty: c.qty, by_id: byId || null, note: 'Opening stock (imported from Excel)' }))
    if (opening.length) must(await supabase.from('inv_moves').insert(opening))
  }
  if (items.length) must(await supabase.from('inv_items').insert(items))
}

// delta < 0 for use; kind: used | restock | adjust
export async function changeStock({ consumableId, delta, kind, siteId, memberId, byId, note, batch }) {
  const { data: row } = await supabase.from('inv_consumables').select('qty, reorder_level').eq('id', consumableId).single()
  const qty = Math.max(0, Number(row?.qty || 0) + Number(delta))
  const patch = { qty }
  if (qty > Number(row?.reorder_level || 0)) patch.low_notified_on = null
  must(await supabase.from('inv_consumables').update(patch).eq('id', consumableId))
  must(await supabase.from('inv_moves').insert({
    kind, consumable_id: consumableId, qty: Math.abs(Number(delta)), site_id: siteId || null, member_id: memberId || null,
    by_id: byId || null, note: note || null, batch: batch || null,
  }))
}

// ── maintenance ─────────────────────────────────────────────
// The item form's "Calibration due" keeps one calibration plan per item in step.
// Clearing the date stops the plan (its history stays).
export const calibrationPlan = (plans, itemId) => plans.find(p => p.item_id === itemId && p.kind === 'calibration')
export async function saveCalibration(item, due, everyMonths, plans) {
  const plan = calibrationPlan(plans, item.id)
  if (!due) {
    if (plan) must(await supabase.from('inv_plans').update({ active: false }).eq('id', plan.id))
    return
  }
  const row = { next_due: due, every_days: everyMonths ? Math.round(Number(everyMonths) * 30.44) : null, notified_on: null }
  if (plan) must(await supabase.from('inv_plans').update(row).eq('id', plan.id))
  else must(await supabase.from('inv_plans').insert({ ...row, item_id: item.id, title: 'Calibration', kind: 'calibration' }))
}

export async function savePlan(form, id) {
  const row = {
    item_id: form.item_id, title: form.title.trim(), kind: form.kind,
    every_days: num(form.every_days), every_meter: num(form.every_meter),
    last_done: form.last_done || null, last_meter: num(form.last_meter),
    next_due: form.next_due || (form.last_done && form.every_days ? addDays(form.last_done, Number(form.every_days)) : null),
    doc_url: form.doc_url || null, notified_on: null,
  }
  if (id) return must(await supabase.from('inv_plans').update(row).eq('id', id).select().single())
  return must(await supabase.from('inv_plans').insert(row).select().single())
}

export async function deletePlan(id) {
  must(await supabase.from('inv_plans').update({ active: false }).eq('id', id))
}

// Log a service / calibration. With a plan, its next due date moves on.
export async function logService({ item, plan, form, byId }) {
  const doneOn = form.done_on || todayIso()
  must(await supabase.from('inv_service_logs').insert({
    item_id: item.id, plan_id: plan?.id || null, kind: form.kind || (plan && isCertKind(plan.kind) ? 'calibration' : 'service'),
    title: form.title || plan?.title || 'Service', status: 'closed', done_on: doneOn, cost: num(form.cost),
    vendor: form.vendor || null, meter_at: num(form.meter_at), note: form.note || null, doc_url: form.doc_url || null, by_id: byId || null,
  }))
  if (form.meter_at !== '' && form.meter_at != null && Number(form.meter_at) > Number(item.meter || 0)) {
    must(await supabase.from('inv_items').update({ meter: num(form.meter_at) }).eq('id', item.id))
  }
  if (plan) {
    const nextDue = form.next_due || (plan.every_days ? addDays(doneOn, plan.every_days) : null)
    must(await supabase.from('inv_plans').update({
      last_done: doneOn, last_meter: num(form.meter_at) ?? plan.last_meter, next_due: nextDue,
      doc_url: form.doc_url || plan.doc_url, notified_on: null,
    }).eq('id', plan.id))
  }
}

export async function updateMeter(item, meter) {
  must(await supabase.from('inv_items').update({ meter: num(meter) }).eq('id', item.id))
}

// ── bookings ────────────────────────────────────────────────
export function bookingClashes(bookings, itemId, start, end, ignoreId) {
  return bookings.filter(b => b.item_id === itemId && b.id !== ignoreId && b.start_date <= end && b.end_date >= start)
}
export async function saveBookings({ itemIds, siteId, start, end, note, byId }) {
  must(await supabase.from('inv_bookings').insert(itemIds.map(item_id => ({ item_id, site_id: siteId || null, start_date: start, end_date: end, note: note || null, by_id: byId || null }))))
}
export async function deleteBooking(id) {
  must(await supabase.from('inv_bookings').delete().eq('id', id))
}

// ── kits ────────────────────────────────────────────────────
export async function saveKit({ name, notes, itemIds }, id) {
  const kit = id
    ? must(await supabase.from('inv_kits').update({ name, notes: notes || null }).eq('id', id).select().single())
    : must(await supabase.from('inv_kits').insert({ name, notes: notes || null }).select().single())
  must(await supabase.from('inv_items').update({ kit_id: null }).eq('kit_id', kit.id))
  if (itemIds.length) must(await supabase.from('inv_items').update({ kit_id: kit.id }).in('id', itemIds))
  return kit
}
export async function deleteKit(id) {
  must(await supabase.from('inv_kits').delete().eq('id', id))
}

// ── stock take ──────────────────────────────────────────────
export async function saveStockTake({ found, missing, counts, consumables, note, markLost, byId }) {
  must(await supabase.from('inv_stocktakes').insert({ found, missing, counts, note: note || null, by_id: byId || null }))
  for (const c of consumables) {
    const counted = counts[c.id]
    if (counted === '' || counted == null || Number(counted) === Number(c.qty)) continue
    await changeStock({ consumableId: c.id, delta: Number(counted) - Number(c.qty), kind: 'adjust', byId, note: 'Stock take' })
  }
  if (markLost && missing.length) {
    must(await supabase.from('inv_items').update({ status: 'lost', updated_at: new Date().toISOString() }).in('id', missing))
    must(await supabase.from('inv_moves').insert(missing.map(item_id => ({ kind: 'lost', item_id, by_id: byId || null, note: 'Not found in stock take' }))))
  }
}

// ── reminders ───────────────────────────────────────────────
// Run when someone opens Inventory. Each row is stamped first, and only rows this call
// stamped are announced, so two people opening the page at once don't double-notify.
export async function runReminders(data) {
  const today = todayIso()
  const name = id => data.siteMap.get(id)?.site_name
  try {
    const late = data.items.filter(i => isOverdue(i, today) && i.overdue_notified_on !== today)
    if (late.length) {
      const { data: stamped } = await supabase.from('inv_items').update({ overdue_notified_on: today })
        .in('id', late.map(i => i.id)).or(`overdue_notified_on.is.null,overdue_notified_on.lt.${today}`).select('id')
      const ids = new Set((stamped || []).map(r => r.id))
      for (const i of late.filter(x => ids.has(x.id))) {
        const where = name(i.site_id) ? ` at "${name(i.site_id)}"` : ''
        await notifyMany(`${i.tag} ${i.name}${where} was due back ${fmtDate(i.due_back)} — please return it or update the date`, 'Inventory', [...new Set([i.holder_id, i.pic_id].filter(Boolean))], 'inventory')
      }
      if (ids.size) await notifyAdmin(`${ids.size} item${ids.size === 1 ? ' is' : 's are'} overdue for return`, 'Inventory', 'inventory')
    }

    const itemById = new Map(data.items.map(i => [i.id, i]))
    const due = data.plans.filter(p => {
      const item = itemById.get(p.item_id)
      if (!item || item.status === 'retired' || item.status === 'lost') return false
      const st = planState(p, item, today).state
      return st !== 'ok' && !p.notified_on
    })
    if (due.length) {
      const { data: stamped } = await supabase.from('inv_plans').update({ notified_on: today }).in('id', due.map(p => p.id)).is('notified_on', null).select('id')
      const n = stamped?.length || 0
      // The person in charge of each item hears about its own calibration / service
      const sent = new Set((stamped || []).map(r => r.id))
      for (const p of due.filter(x => sent.has(x.id))) {
        const item = itemById.get(p.item_id)
        if (!item?.pic_id) continue
        const st = planState(p, item, today)
        await notifyMany(`${item.tag} ${item.name}: ${p.title} ${st.state === 'overdue' ? `is ${st.text}` : `due ${st.text}`}`, 'Inventory', [item.pic_id], 'inventory')
      }
      if (n) await notifyAdmin(`${n} maintenance / certificate item${n === 1 ? ' is' : 's are'} due soon — see Inventory`, 'Inventory', 'inventory')
    }

    const low = data.consumables.filter(c => isLow(c) && !c.low_notified_on)
    if (low.length) {
      const { data: stamped } = await supabase.from('inv_consumables').update({ low_notified_on: today }).in('id', low.map(c => c.id)).is('low_notified_on', null).select('id')
      const ids = new Set((stamped || []).map(r => r.id))
      const names = low.filter(c => ids.has(c.id)).map(c => c.name)
      if (names.length) await notifyAdmin(`Low stock: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` +${names.length - 4} more` : ''}`, 'Inventory', 'inventory')
    }
  } catch (err) {
    console.warn('Inventory reminders skipped:', err.message)
  }
}

export const isAdminEmail = email => String(email || '').toLowerCase() === ADMIN_EMAIL

// A QR label holds a link to the item, so a phone camera opens it in Xyte too
export const itemLink = tag => `${window.location.origin}/inventory?item=${encodeURIComponent(tag)}`
export function tagFromScan(text) {
  const raw = String(text || '').trim()
  try {
    const url = new URL(raw)
    const t = url.searchParams.get('item')
    if (t) return t.toUpperCase()
  } catch { /* plain tag */ }
  return raw.toUpperCase()
}

// Site label with dates, for pickers
export function siteLabel(site) {
  if (!site) return 'Unknown site'
  const end = site.end_date && site.end_date !== site.scheduled_date ? ` – ${fmtDate(site.end_date)}` : ''
  return `${site.site_name} (${fmtDate(site.scheduled_date)}${end})`
}
export function sitePic(site) {
  return (site?.site_assignments || []).find(a => String(a.assignment_role).toLowerCase() === 'pic')?.member_id || null
}
