// Inventory status per site for the Sites cards: what is out there now, and whether it all came back.
import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { consOnSites } from '../pages/inventory/invModel'

let cache = null   // Map siteId → { out, ever, back } — kept between visits so cards don't flicker

export async function loadSiteInventory() {
  const [items, moves] = await Promise.all([
    supabase.from('inv_items').select('site_id').eq('status', 'site'),
    supabase.from('inv_moves').select('kind, qty, item_id, consumable_id, site_id, created_at, member_id, by_id')
      .not('site_id', 'is', null).in('kind', ['out', 'in', 'return', 'site_used']).order('created_at').limit(20000),
  ])
  if (items.error || moves.error) return new Map()   // inventory tables not set up — show nothing
  const m = new Map()
  const get = id => { if (!m.has(id)) m.set(id, { out: 0, ever: false, back: null }); return m.get(id) }
  items.data.forEach(i => { if (i.site_id) get(i.site_id).out += 1 })
  consOnSites(moves.data.filter(x => x.consumable_id)).forEach(c => { get(c.site_id).out += 1 })
  moves.data.forEach(x => {
    const g = get(x.site_id)
    if (x.kind === 'out') g.ever = true
    else if (!g.back || x.created_at > g.back) g.back = x.created_at
  })
  return m
}

export function useSiteInventory() {
  const [map, setMap] = useState(cache)
  useEffect(() => {
    let live = true
    loadSiteInventory().then(m => { cache = m; if (live) setMap(m) }).catch(() => {})
    return () => { live = false }
  }, [])
  return map
}

// { tone, text, title } for one site, or null when there is nothing worth showing
export function siteInvChip(info, { workingToday, finished }) {
  if (info?.out > 0) return { tone: 'out', text: `${info.out} out`, title: `${info.out} inventory line${info.out === 1 ? '' : 's'} checked out to this site` }
  if (info?.ever) {
    const d = info.back ? new Date(info.back).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : ''
    return { tone: 'back', text: 'Returned', title: `All inventory returned${d ? ` · ${d}` : ''}` }
  }
  if (finished) return null
  if (workingToday) return { tone: 'none', text: 'Not out', title: 'Working today but no inventory checked out — tap to check out' }
  return { tone: 'idle', text: 'No items', title: 'No inventory checked out yet' }
}
