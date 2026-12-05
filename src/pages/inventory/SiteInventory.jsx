import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../../components/ui'
import { supabase } from '../../supabase'
import '../Inventory.css'

const fmt = d => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : '')
const rm = n => `RM ${Number(n).toLocaleString('en-MY', { maximumFractionDigits: 2 })}`

// Site page card: equipment and consumables on the site now, booked for it, and consumables used (job cost).
// Stays hidden when nothing is linked, or when the inventory tables don't exist yet.
// A trip (one check-out for several sites) shows on every one of its sites, marked with the trip name.
// What the trip used is counted once, for the trip, not in this site's own cost.
export default function SiteInventory({ siteId }) {
  const [state, setState] = useState(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      // Trips this site is on (none before sql/migrate-inventory-trips.sql is run)
      const trips = await supabase.from('inv_trips').select('id, name, site_ids').contains('site_ids', [siteId])
      const tripName = new Map((trips.error ? [] : trips.data || []).map(t => [t.id, t.name]))
      const here = tripName.size ? `site_id.eq.${siteId},trip_id.in.(${[...tripName.keys()].join(',')})` : `site_id.eq.${siteId}`
      const [items, bookings, moves] = await Promise.all([
        supabase.from('inv_items').select('*').or(here),
        supabase.from('inv_bookings').select('id, start_date, end_date, inv_items(tag, name)').eq('site_id', siteId),
        supabase.from('inv_moves').select('*, inv_consumables(name, unit, unit_cost)').or(here)
          .in('kind', ['used', 'site_used', 'out', 'in']).order('created_at').limit(2000),
      ])
      if (!alive || items.error) return
      const trip = r => (r.trip_id && tripName.get(r.trip_id)) || null
      const used = new Map()
      // Consumables still on site: taken out − brought back − counted as used
      const onSite = new Map()
      ;(moves.data || []).filter(m => m.consumable_id && m.inv_consumables && ['out', 'in', 'site_used'].includes(m.kind)).forEach(m => {
        const key = `${m.consumable_id}|${trip(m) || ''}`
        const cur = onSite.get(key) || { id: key, name: m.inv_consumables.name, unit: m.inv_consumables.unit, qty: 0, since: m.created_at, trip: trip(m) }
        if (cur.qty <= 0) cur.since = m.created_at
        cur.qty += (m.kind === 'out' ? 1 : -1) * Number(m.qty || 0)
        onSite.set(key, cur)
      })
      ;(moves.data || []).filter(m => ['used', 'site_used'].includes(m.kind) && m.inv_consumables).forEach(m => {
        const c = m.inv_consumables
        const key = `${c.name}|${trip(m) || ''}`
        const cur = used.get(key) || { key, name: c.name, unit: c.unit, qty: 0, cost: 0, trip: trip(m) }
        cur.qty += Number(m.qty); cur.cost += Number(m.qty) * Number(c.unit_cost || 0)
        used.set(key, cur)
      })
      setState({
        items: (items.data || []).filter(i => i.status === 'site').map(i => ({ ...i, trip: trip(i) })), bookings: bookings.data || [], used: [...used.values()],
        consOn: [...onSite.values()].map(c => ({ ...c, qty: Math.round(c.qty * 100) / 100 })).filter(c => c.qty > 0),
        everOut: new Set((moves.data || []).filter(m => m.kind === 'out' && m.item_id).map(m => m.item_id)).size,
      })
    })()
    return () => { alive = false }
  }, [siteId])

  if (!state || (!state.items.length && !state.consOn.length && !state.bookings.length && !state.used.length && !state.everOut)) return null
  const cost = state.used.filter(u => !u.trip).reduce((s, u) => s + u.cost, 0)

  return (
    <Card title="Equipment & consumables" className="iv-sitecard" action={<Link to="/inventory" className="iv-link">Inventory</Link>}>
      {state.items.length > 0 && <h4>On site now ({state.items.length})</h4>}
      {state.items.map(i => (
        <Link key={i.id} to={`/inventory?item=${encodeURIComponent(i.tag)}`} className="iv-sc-row" style={{ textDecoration: 'none' }}>
          <span>{i.name} <code>{i.tag}</code></span>
          <small>{i.trip && <em className="iv-sc-trip">{i.trip}</em>}{i.out_since && `since ${fmt(i.out_since)}`}</small>
        </Link>
      ))}
      {state.consOn.length > 0 && <h4>Consumables on site ({state.consOn.length})</h4>}
      {state.consOn.map(c => (
        <div key={c.id} className="iv-sc-row"><span>{c.name}</span><small>{c.trip && <em className="iv-sc-trip">{c.trip}</em>}{c.qty} {c.unit} · since {fmt(c.since)}</small></div>
      ))}
      {state.bookings.length > 0 && <h4>Booked</h4>}
      {state.bookings.map(b => (
        <div key={b.id} className="iv-sc-row"><span>{b.inv_items?.name} <code>{b.inv_items?.tag}</code></span><small>{fmt(b.start_date)} – {fmt(b.end_date)}</small></div>
      ))}
      {state.used.length > 0 && <h4>Consumables used</h4>}
      {state.used.map(u => (
        <div key={u.key} className="iv-sc-row"><span>{u.name}</span><small>{u.trip && <em className="iv-sc-trip" title="Counted once for the whole trip">{u.trip}</em>}{u.qty} {u.unit}{u.cost ? ` · ${rm(u.cost)}` : ''}</small></div>
      ))}
      <div className="iv-sc-foot">
        <span className="iv-mut">{state.everOut} item{state.everOut === 1 ? '' : 's'} sent here in total</span>
        {cost > 0 && <b>{rm(Math.round(cost * 100) / 100)}</b>}
      </div>
    </Card>
  )
}
