import { forwardRef, useEffect } from 'react'
import { POSTER_FONTS_URL } from '../utils/sitePoster'
import './SitePoster.css'

// "Concrete & orange" site brief poster for WhatsApp groups (approved preview: preview-site-poster-v2.html #cs).
// jobs — [{ site, typeLabel, time, place, picName, crewNames }] earliest first. Drawn at 540px wide, saved at 2x.

const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

const day = iso => { const d = new Date(`${String(iso || '').slice(0, 10)}T00:00:00`); return Number.isNaN(d.getTime()) ? null : d }
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const nice = (d, withYear) => d.toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) })

function daysOf(site) {
  const n = Number(site.site_duration_days)
  if (n > 1) return n
  const a = day(site.scheduled_date), b = day(site.end_date)
  return a && b ? Math.round((b - a) / 864e5) + 1 : 1
}

// "3 JOBS / THIS WEEK" + "Wed 3 – Thu 4 Dec 2026"
function headline(jobs) {
  const dates = jobs.map(j => day(j.site.scheduled_date)).filter(Boolean).sort((a, b) => a - b)
  const first = dates[0], last = dates[dates.length - 1]
  const now = new Date(); now.setHours(0, 0, 0, 0)
  const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1)
  const sameDay = first && iso(first) === iso(last)
  let when = 'COMING UP'
  if (sameDay && iso(first) === iso(now)) when = 'TODAY'
  else if (sameDay && iso(first) === iso(tmr)) when = 'TOMORROW'
  else if (first && first >= now && (last - now) / 864e5 <= 7) when = 'THIS WEEK'
  const range = !first ? '' : sameDay ? nice(first, true)
    : `${nice(first, first.getFullYear() !== last.getFullYear())} – ${nice(last, true)}`
  return { n: jobs.length, word: jobs.length === 1 ? 'JOB' : 'JOBS', when, range }
}

const SitePoster = forwardRef(function SitePoster({ jobs }, ref) {
  // On-screen preview needs the poster fonts too
  useEffect(() => {
    if (document.querySelector('link[data-poster-fonts]')) return
    const l = document.createElement('link')
    l.rel = 'stylesheet'; l.href = POSTER_FONTS_URL; l.dataset.posterFonts = '1'
    document.head.appendChild(l)
  }, [])

  const h = headline(jobs)
  const stamp = new Date().toLocaleString('en-MY', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <div className="pst" ref={ref}>
      <div className="pst-hero">
        <div className="pst-top"><img src="/xradar-logo.png" alt="Xradar" /><span>Site brief</span></div>
        <div className="pst-big">
          <b>{h.n}</b>
          <div><strong>{h.word}<br />{h.when}</strong><small>{h.range}</small></div>
        </div>
      </div>
      <div className="pst-list">
        {jobs.map(({ site, typeLabel, time, place, picName, crewNames }) => {
          const d = day(site.scheduled_date)
          const n = daysOf(site)
          const crew = (crewNames || []).filter(c => c && c !== picName)
          const job = String(site.scope_of_work || '').trim()
          return (
            <div key={site.id} className="pst-job">
              <div className="pst-d">
                {d ? <><small>{DOW[d.getDay()]}</small><b>{String(d.getDate()).padStart(2, '0')}</b><span>{MON[d.getMonth()]}</span></> : <b>—</b>}
              </div>
              <div className="pst-t">
                <h3>{site.site_name}</h3>
                <div className="pst-tags">
                  {(time || n > 1) && <span className="o">{[time, n > 1 && `${n} days`].filter(Boolean).join(' · ')}</span>}
                  {typeLabel && <span>{typeLabel}</span>}
                </div>
                <div className="pst-kv">
                  {place && <div>{place}</div>}
                  {site.client_company_name && <div className="pst-client">{site.client_company_name}</div>}
                  <div>{picName ? <><b>{picName}</b> (PIC)</> : <b>PIC to be confirmed</b>}{crew.length > 0 && ` · ${crew.join(', ')}`}</div>
                  {job && <div className="pst-job-txt">{job}</div>}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <div className="pst-ft"><span>Sent from Xyte</span><span>{stamp}</span></div>
    </div>
  )
})

export default SitePoster

