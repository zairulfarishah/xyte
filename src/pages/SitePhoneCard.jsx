import { AlertTriangle, Calendar, Check, CheckSquare, FileWarning, MapPin, Pencil, Square } from 'lucide-react'
import { StatusBadge } from '../components/ui'
import { SITE_STATUS } from '../components/ui/status'
import './SitePhoneCard.css'

// Simple Sites card for phones: who/where/when, then Update and Edit.
// Everything else (progress, report, DO, WhatsApp, more menu) stays on the PC card.
export default function SitePhoneCard({
  site, rel, location, dateText, pic, crewCount, overdue, stale,
  selectMode, selected, onOpen, onToggle, onUpdate, onEdit,
}) {
  const picName = pic?.team_members?.full_name
  const picShort = picName?.split(' ').slice(0, 2).join(' ')
  const initials = (picName || '?').split(' ').filter(Boolean).map(n => n[0]).join('').slice(0, 2).toUpperCase()
  const warn = overdue > 0 ? `Report overdue · ${overdue}d` : stale ? stale.split(' — ')[0] : null
  const WarnIcon = overdue > 0 ? FileWarning : AlertTriangle
  const stop = fn => e => { e.stopPropagation(); fn() }

  return (
    <div
      className={`sp-card${selected ? ' sel' : ''}`}
      role="link" tabIndex={0}
      onClick={e => {
        if (selectMode) { onToggle(); return }
        if (e.target.closest('button')) return
        onOpen()
      }}
      onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen() }}
    >
      <div className="sp-row">
        {selectMode && <span className="sp-check">{selected ? <CheckSquare size={18} /> : <Square size={18} />}</span>}
        <StatusBadge map={SITE_STATUS} value={site.site_status} />
        {site.outstation && <span className="sp-outst">Outstation</span>}
        {rel && <span className={`sp-when ${rel.tone}`}>{rel.text}</span>}
      </div>

      <h3 className="sp-name">{site.site_name}</h3>

      <div className="sp-meta">
        {(location || site.client_company_name) && (
          <div><MapPin size={14} /><span>{[location, site.client_company_name].filter(Boolean).join(' · ')}</span></div>
        )}
        {dateText && <div><Calendar size={14} /><span>{dateText}</span></div>}
        <div>
          {picName ? (<>
            <span className="sp-av">
              {pic.team_members.avatar_url ? <img src={pic.team_members.avatar_url} alt="" loading="lazy" /> : initials}
            </span>
            <span>{picShort}{crewCount > 0 ? ` +${crewCount}` : ''}</span>
          </>) : <span className="sp-na">No PIC yet</span>}
        </div>
      </div>

      {warn && !selectMode && (
        <button type="button" className="sp-warn" onClick={stop(onUpdate)}>
          <WarnIcon size={14} /><span>{warn}</span><b>Fix</b>
        </button>
      )}

      {!selectMode && (
        <div className="sp-btns">
          <button type="button" className="sp-btn pri" onClick={stop(onUpdate)}><Check size={16} strokeWidth={2.4} /> Update</button>
          <button type="button" className="sp-btn" onClick={stop(onEdit)}><Pencil size={15} /> Edit</button>
        </div>
      )}
    </div>
  )
}
