import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../../components/ui'
import { supabase } from '../../supabase'
import '../Inventory.css'

const fmt = d => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : '')
const rm = n => `RM ${Number(n).toLocaleString('en-MY', { maximumFractionDigits: 2 })}`

// Site page card: equipment and consumables on the site now, booked for it, and consumables used (job cost).
// Stays hidden when nothing is linked, or when the inventory tables don't exist yet.
export default function SiteInventory({ siteId }) {
  const [state, setState] = useState(null)

  useEffect(() => {
    let alive = true
    Promise.all([
      supabase.from('inv_items').select('id, tag, name, status, out_since, holder_id').eq('site_id', siteId),
      supabase.from('inv_bookings').select('id, start_date, end_date, inv_items(tag, name)').eq('site_id', siteId),
      supabase.from('inv_moves').select('kind, qty, item_id, consumable_id, created_at, inv_consumables(name, unit, unit_cost)').eq('site_id', siteId)
        .in('kind', ['used', 'site_used', 'out', 'in']).order('created_at').limit(2000),
    ]).then(([items, bookings, moves]) => {
      if (!alive || items.error) return
      const used = new Map()
      // Consumables still on site: taken out − brought back − counted as used
      const onSite = new Map()
      ;(moves.data || []).filter(m => m.consumable_id && m.inv_consumables && ['out', 'in', 'site_used'].includes(m.kind)).forEach(m => {
        const cur = onSite.get(m.consumable_id) || { id: m.consumable_id, name: m.inv_consumables.name, unit: m.inv_consumables.unit, qty: 0, since: m.created_at }
        if (cur.qty <= 0) cur.since = m.created_at
        cur.qty += (m.kind === 'out' ? 1 : -1) * Number(m.qty || 0)
        onSite.set(m.consumable_id, cur)
      })
      ;(moves.data || []).filter(m => ['used', 'site_used'].includes(m.kind) && m.inv_consumables).forEach(m => {
        const c = m.inv_consumables
        const cur = used.get(c.name) || { name: c.name, unit: c.unit, qty: 0, cost: 0 }
        cur.qty += Number(m.qty); cur.cost += Number(m.qty) * Number(c.unit_cost || 0)
        used.set(c.name, cur)
      })
      setState({
        items: items.data || [], bookings: bookings.data || [], used: [...used.values()],
        consOn: [...onSite.values()].map(c => ({ ...c, qty: Math.round(c.qty * 100) / 100 })).filter(c => c.qty > 0),
        everOut: new Set((moves.data || []).filter(m => m.kind === 'out' && m.item_id).map(m => m.item_id)).size,
      })
    })
    return () => { alive = false }
  }, [siteId])

  if (!state || (!state.items.length && !state.consOn.length && !state.bookings.length && !state.used.length && !state.everOut)) return null
  const cost = state.used.reduce((s, u) => s + u.cost, 0)

  return (
    <Card title="Equipment & consumables" className="iv-sitecard" action={<Link to="/inventory" className="iv-link">Inventory</Link>}>
      {state.items.length > 0 && <h4>On site now ({state.items.length})</h4>}
      {state.items.map(i => (
        <Link key={i.id} to={`/inventory?item=${encodeURIComponent(i.tag)}`} className="iv-sc-row" style={{ textDecoration: 'none' }}>
          <span>{i.name} <code>{i.tag}</code></span>
          {i.out_since && <small>since {fmt(i.out_since)}</small>}
        </Link>
      ))}
      {state.consOn.length > 0 && <h4>Consumables on site ({state.consOn.length})</h4>}
      {state.consOn.map(c => (
        <div key={c.id} className="iv-sc-row"><span>{c.name}</span><small>{c.qty} {c.unit} · since {fmt(c.since)}</small></div>
      ))}
      {state.bookings.length > 0 && <h4>Booked</h4>}
      {state.bookings.map(b => (
        <div key={b.id} className="iv-sc-row"><span>{b.inv_items?.name} <code>{b.inv_items?.tag}</code></span><small>{fmt(b.start_date)} – {fmt(b.end_date)}</small></div>
      ))}
      {state.used.length > 0 && <h4>Consumables used</h4>}
      {state.used.map(u => (
        <div key={u.name} className="iv-sc-row"><span>{u.name}</span><small>{u.qty} {u.unit}{u.cost ? ` · ${rm(u.cost)}` : ''}</small></div>
      ))}
      <div className="iv-sc-foot">
        <span className="iv-mut">{state.everOut} item{state.everOut === 1 ? '' : 's'} sent here in total</span>
        {cost > 0 && <b>{rm(Math.round(cost * 100) / 100)}</b>}
      </div>
    </Card>
  )
}
