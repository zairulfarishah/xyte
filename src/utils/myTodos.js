// "My to-do today" on the dashboard: the logged-in member's own jobs, worked out from
// site data. Items clear themselves once the data changes (timecard keyed in, site
// closed, report submitted); "call client" can't be detected, so it has a tick box
// remembered per day in localStorage.
import { memberDayStatus } from './memberDay'
import { doApplies } from './completionMeta'

const pad = n => String(n).padStart(2, '0')
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return isoOf(d) }
const fmt = (s, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(`${s}T00:00:00`).toLocaleDateString('en-MY', o)
const telOf = n => String(n || '').replace(/[^\d+]/g, '')

export const TIMECARD_LOOKBACK = 7

// sev: red (overdue) → amber (needs doing) → blue (today's work) → grey (later today)
// timecardDates: Map work_date -> '' (keyed in) | 'half' (time in or out empty) | 'none',
// or null when unknown (skip timecard items). A date missing from the map has nothing keyed in.
export function buildMyTodos({ sites, leaves, jobIndex, memberId, today, timecardDates, isZairul, dueTasks = [], onUpdate }) {
  if (!memberId) return []
  const out = []
  const jobsOn = date => {
    const st = memberDayStatus(jobIndex, leaves, memberId, date)
    return st.kind === 'site' ? st.jobs : []
  }
  const siteNames = jobs => [...new Set(jobs.map(j => j.site.site_name))].join(', ')

  // Timecards: past days on site with nothing keyed in or a time in / out still empty, then today
  if (timecardDates) {
    const gapOn = d => timecardDates.get(d) ?? 'none'
    for (let i = TIMECARD_LOOKBACK; i >= 1; i--) {
      const d = addDays(today, -i)
      const jobs = jobsOn(d)
      const gap = gapOn(d)
      if (jobs.length && gap) out.push({
        key: `tc-${d}`, sev: 'red', when: d, kind: 'timecard',
        title: `${gap === 'half' ? 'Finish' : 'Key in'} timecard — ${fmt(d)}`,
        sub: `You were at ${siteNames(jobs)} · ${gap === 'half' ? 'time in or out not keyed in' : 'not keyed in'}`, go: 'Key in', link: '/timecard',
      })
    }
    const todayJobs = jobsOn(today)
    const todayGap = gapOn(today)
    if (todayJobs.length && todayGap) out.push({
      key: `tc-${today}`, sev: 'grey', when: today, kind: 'timecard',
      title: todayGap === 'half' ? 'Key in today\'s time out' : 'Key in today\'s timecard',
      sub: `After you finish at ${siteNames(todayJobs)}`, go: 'Key in', link: '/timecard',
    })
  }

  // Sites where I'm PIC
  const tomorrow = addDays(today, 1)
  const picToday = new Set(jobsOn(today).filter(j => j.role === 'PIC').map(j => j.site.id))
  const picTomorrow = new Set(jobsOn(tomorrow).filter(j => j.role === 'PIC').map(j => j.site.id))
  const iAmPic = site => (site.site_assignments || []).some(a => (a.member_id || a.team_members?.id) === memberId && String(a.assignment_role || '').toLowerCase() === 'pic')

  for (const site of sites) {
    const status = site.site_status
    if (['cancelled', 'postponed'].includes(status)) continue
    const end = site.end_date || site.scheduled_date
    const pic = iAmPic(site)

    if (pic && end && end < today && ['upcoming', 'ongoing'].includes(status)) {
      const needsDo = doApplies(site.site_type)
      out.push({
        key: `close-${site.id}`, sev: 'amber', when: end, kind: 'close',
        title: `${needsDo ? 'Close site + DO number' : 'Close site'} — ${site.site_name}`,
        sub: `Ended ${fmt(end)} · still marked ${status}`, go: 'Close', run: () => onUpdate(site),
      })
    }

    if (pic && status === 'completed' && site.site_type === 'site_scanning' && ['pending', 'in_progress'].includes(site.report_status)) out.push({
      key: `rep-${site.id}`, sev: 'amber', when: end || '', kind: 'report',
      title: `Submit report — ${site.site_name}`,
      sub: `Site done ${end ? fmt(end) : '—'} · report ${site.report_status === 'pending' ? 'not started' : 'in progress'}`,
      go: 'Report', run: () => onUpdate(site),
    })

    if (isZairul && site.report_status === 'submitted') out.push({
      key: `appr-${site.id}`, sev: 'amber', when: end || '', kind: 'approve',
      title: `Approve report — ${site.site_name}`, sub: 'Report submitted, waiting for you', go: 'Review', run: () => onUpdate(site),
    })

    if (status === 'completed') continue
    const callDay = picToday.has(site.id) ? today : picTomorrow.has(site.id) ? tomorrow : null
    if (callDay) {
      const who = [site.client_name, site.client_company_name].filter(Boolean).join(', ')
      const tel = telOf(site.client_number)
      out.push({
        key: `call-${site.id}-${callDay}`, sev: callDay === today ? 'blue' : 'grey', when: callDay, kind: 'call', tickable: true,
        title: `${callDay === today ? 'Call client' : 'Confirm with client'} — ${site.site_name}`,
        sub: `${callDay === today ? 'You are PIC today' : 'Tomorrow, you are PIC'} · ${tel ? [who, site.client_number].filter(Boolean).join(' · ') : 'no client number on the site'}`,
        go: tel ? 'Call' : 'Open', href: tel ? `tel:${tel}` : null, link: tel ? null : `/sites/${site.id}`,
      })
    }
    if (picToday.has(site.id) && status === 'upcoming') out.push({
      key: `upd-${site.id}`, sev: 'blue', when: today, kind: 'update',
      title: `Update site — ${site.site_name}`, sub: 'Set to Ongoing now that you are on site', go: 'Update', run: () => onUpdate(site),
    })
  }

  const tasks = dueTasks.map(t => ({ ...t, kind: 'task' }))
  const order = { red: 0, amber: 1, blue: 2, grey: 3 }
  return [...out, ...tasks].sort((a, b) => order[a.sev] - order[b.sev] || String(a.when).localeCompare(String(b.when)))
}

// Ticks for "call client" items, kept per member for today only
const tickKey = (memberId, today) => `xyte-todo-ticks:${memberId}:${today}`
export function loadTicks(memberId, today) {
  try { return new Set(JSON.parse(localStorage.getItem(tickKey(memberId, today)) || '[]')) } catch { return new Set() }
}
export function saveTicks(memberId, today, ticks) {
  try {
    localStorage.setItem(tickKey(memberId, today), JSON.stringify([...ticks]))
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k?.startsWith(`xyte-todo-ticks:${memberId}:`) && k !== tickKey(memberId, today)) localStorage.removeItem(k)
    }
  } catch { /* storage blocked: ticks just won't persist */ }
}
