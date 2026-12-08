import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MousePointer2, Spline, ArrowUpToLine, Home as HomeIcon, Copy, Scissors, Trash2, Maximize, List, X } from 'lucide-react'
import FrameViewer from './frameViewer'
import { buildingGhost } from './scene3d'
import { floorView } from './geometry'
import {
  SECTIONS, FAMILIES, section, newFrame, jointOf, memberLength, memberSlope, memberKg, totals, markOf,
  jointAt, addMember, removeMembers, removeJoint, splitMember, copyMembers, moveJoints,
  TEMPLATES, TEMPLATE_SECS, buildTemplate, insertParts, extent,
} from './frame'
import './SteelFrame.css'

// Layout's "Steel frame" mode: a steel frame of any shape (I-beams and C-channels) drawn in 3D,
// kept in plan.frame and saved with the layout. Joints sit anywhere; members join two joints.
// Templates give a quick start. Heights (h) are the same datum as the levels' elevations.
const EMPTY = newFrame()

const TOOLS = [
  { id: 'select', label: 'Select', key: 'V', Icon: MousePointer2 },
  { id: 'member', label: 'Member', key: 'M', Icon: Spline },
  { id: 'column', label: 'Post', key: 'C', Icon: ArrowUpToLine },
]
const HINTS = {
  select: 'Click a member or joint to pick it (Ctrl+click to add more). Drag a joint or member to move it; hold Shift while dragging to move it up or down. Drag empty space to turn the view, right-drag to pan.',
  member: 'Click a joint or a point on the work plane to start, then the next point. Keeps going from the last point; Esc or right-click to stop. Hold Shift to go straight up from the last point. Or type the point below.',
  column: 'Click a joint or a point on the work plane: a post of the height set above goes up from it.',
}

const fmtM = mm => `${(mm / 1000).toFixed(2)} m`
const fmtKg = kg => (kg >= 1000 ? `${(kg / 1000).toFixed(2)} t` : `${Math.round(kg)} kg`)
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null }

export default function SteelFrame({ plan, update: updatePlan, undo, redo }) {
  const frame = plan.frame || EMPTY
  const [tool, setToolRaw] = useState('select')
  const [sel, setSel] = useState({ joints: [], members: [] })
  const [pending, setPending] = useState(null)
  const [hover, setHover] = useState(null)
  const [colH, setColH] = useState(3000)
  const [showList, setShowList] = useState(true)
  const [ghost, setGhost] = useState(true)          // show the building, faint, behind the steel
  const [dlg, setDlg] = useState(null)               // 'template' | 'copy'
  const [typed, setTyped] = useState('')
  const [typedErr, setTypedErr] = useState('')
  const boxRef = useRef(null)
  const viewer = useRef(null)
  const dragBase = useRef(null)

  // changes go into the layout's plan, so its undo, draft and Save cover the frame
  const update = useCallback((fn, record = true) => updatePlan(p => {
    const f0 = p.frame || EMPTY
    const f1 = typeof fn === 'function' ? fn(f0) : fn
    return f1 === f0 ? p : { ...p, frame: f1 }
  }, record), [updatePlan])

  // selection that still exists
  const selJ = sel.joints.filter(id => frame.joints.some(j => j.id === id))
  const selM = sel.members.filter(id => frame.members.some(m => m.id === id))

  const setTool = useCallback(t => { setToolRaw(t); setPending(null); setHover(null); setTypedErr('') }, [])

  // ── the 3D view ───────────────────────────────────────────
  const cbRef = useRef({})
  useEffect(() => {
    const v = new FrameViewer(boxRef.current, {
      onPick: (...a) => cbRef.current.onPick(...a),
      onPoint: (...a) => cbRef.current.onPoint(...a),
      onHover: p => setHover(p),
      onDragStart: t => cbRef.current.onDragStart(t),
      onDrag: d => cbRef.current.onDrag(d),
      onDragEnd: d => cbRef.current.onDragEnd(d),
    })
    viewer.current = v
    v.setFrame(frame)
    v.fit()
    return () => { v.dispose(); viewer.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { viewer.current?.setFrame(frame) }, [frame])
  // the building changes only when its levels or grids do, not when the frame does
  const levels = plan.levels, grids = plan.grids
  useEffect(() => {
    viewer.current?.setContext(ghost ? buildingGhost(floorView({ ...plan, levels, grids })) : null)
  }, [ghost, levels, grids]) // eslint-disable-line react-hooks/exhaustive-deps
  const fitOnce = useRef(false)
  useEffect(() => { if (!fitOnce.current && viewer.current) { fitOnce.current = true; viewer.current.fit() } }, [])
  useEffect(() => { viewer.current?.setSelection(selJ, selM) }, [selJ.join(), selM.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewer.current?.setTool(tool) }, [tool])
  useEffect(() => { viewer.current?.setPending(pending) }, [pending])
  useEffect(() => { viewer.current?.setPlane(frame.planeH || 0, frame.snap ?? 100) }, [frame.planeH, frame.snap])
  useEffect(() => { if (viewer.current) viewer.current.colH = colH }, [colH])

  const sec = frame.sec || SECTIONS[0].name
  const roll = frame.roll || 0

  // a new member from point p to point q (points may be joints already)
  const drawTo = useCallback((p, q) => update(f => {
    let g = f, a, b
    ;[g, a] = p.joint ? [g, p.joint] : jointAt(g, p)
    ;[g, b] = q.joint ? [g, q.joint] : jointAt(g, q)
    return addMember(g, a, b, f.sec || SECTIONS[0].name, f.roll)
  }), [update])

  const placePoint = useCallback(p => {
    if (tool === 'column') {
      drawTo(p, { x: p.x, y: p.y, h: p.h + colH })
      return
    }
    if (tool !== 'member') return
    if (pending) {
      if (Math.hypot(p.x - pending.x, p.y - pending.y, p.h - pending.h) < 1) return
      drawTo(pending, p)
    }
    setPending({ x: p.x, y: p.y, h: p.h, joint: p.joint })
  }, [tool, pending, colH, drawTo])

  // the viewer calls these; refreshed after every render so they see the latest state
  useEffect(() => { cbRef.current = {
    onPick: (t, e) => {
      const add = e?.ctrlKey || e?.metaKey
      if (!t) { if (!add) setSel({ joints: [], members: [] }); return }
      const key = t.kind === 'joint' ? 'joints' : 'members'
      setSel(s => {
        if (!add) return { joints: [], members: [], [key]: [t.id] }
        const list = s[key].includes(t.id) ? s[key].filter(x => x !== t.id) : [...s[key], t.id]
        return { ...s, [key]: list }
      })
    },
    onPoint: placePoint,
    onDragStart: t => {
      // drag the picked items if the grabbed one is among them, else just the grabbed one
      const inSel = t.kind === 'joint' ? selJ.includes(t.id) : selM.includes(t.id)
      const s = inSel ? { joints: selJ, members: selM } : { joints: t.kind === 'joint' ? [t.id] : [], members: t.kind === 'member' ? [t.id] : [] }
      if (!inSel) setSel(s)
      const ids = new Set(s.joints)
      for (const id of s.members) { const m = frame.members.find(x => x.id === id); if (m) { ids.add(m.a); ids.add(m.b) } }
      dragBase.current = { frame, ids: [...ids] }
    },
    onDrag: d => { const b = dragBase.current; if (b) update(moveJoints(b.frame, b.ids, d), false) },
    onDragEnd: d => {
      const b = dragBase.current
      dragBase.current = null
      if (!b) return
      // back to where the drag started (no history), then the move as one undo step
      update(b.frame, false)
      update(moveJoints(b.frame, b.ids, d))
    },
  } })

  // ── typed point: "x, y, h" or "@dx, dy, dh" from the last point ──
  function typePoint() {
    const s = typed.trim()
    if (!s) return
    const rel = s.startsWith('@')
    const parts = s.replace('@', '').split(/[,\s]+/).filter(Boolean).map(num)
    if (parts.length !== 3 || parts.some(v => v === null)) { setTypedErr('Type three numbers: X, Y, H (or @dX, dY, dH from the last point).'); return }
    if (rel && !pending) { setTypedErr('@ means "from the last point": click or type a start point first.'); return }
    const [x, y, h] = parts
    const p = rel ? { x: pending.x + x, y: pending.y + y, h: pending.h + h } : { x, y, h }
    const hit = frame.joints.find(j => Math.abs(j.x - p.x) < 1 && Math.abs(j.y - p.y) < 1 && Math.abs(j.h - p.h) < 1)
    placePoint(hit ? { ...p, joint: hit.id } : p)
    setTyped(''); setTypedErr('')
  }

  // ── actions ───────────────────────────────────────────────
  const deleteSel = useCallback(() => {
    if (!selJ.length && !selM.length) return
    update(f => {
      let g = removeMembers(f, selM)
      for (const id of selJ) g = removeJoint(g, id)
      return g
    })
    setSel({ joints: [], members: [] })
  }, [selJ, selM, update])

  const setMember = (id, patch) => update(f => ({ ...f, members: f.members.map(m => (m.id === id ? { ...m, ...patch } : m)) }))
  const setMembers = (ids, patch) => update(f => ({ ...f, members: f.members.map(m => (ids.includes(m.id) ? { ...m, ...patch } : m)) }))
  const setJoint = (id, patch) => update(f => ({ ...f, joints: f.joints.map(j => (j.id === id ? { ...j, ...patch } : j)) }))

  // ── keys ──────────────────────────────────────────────────
  useEffect(() => {
    const onKey = e => {
      const tag = e.target.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || dlg) return
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return }
      if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Escape') { if (pending) setPending(null); else if (tool !== 'select') setTool('select'); else setSel({ joints: [], members: [] }); return }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); return }
      const t = TOOLS.find(x => x.key.toLowerCase() === k)
      if (t) setTool(t.id)
      if (k === 't') setDlg('template')
      if (k === 'f') viewer.current?.fit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dlg, pending, tool, setTool, undo, redo, deleteSel])

  // right-click stops a member chain
  const onContext = e => { if (pending) { e.preventDefault(); setPending(null) } }

  // work plane shortcuts: each level's floor and top
  const planes = useMemo(() => [...plan.levels].sort((a, b) => a.elevation - b.elevation).flatMap(l => [
    { h: l.elevation, label: `${l.name} floor (${l.elevation >= 0 ? '+' : ''}${l.elevation})` },
    { h: l.elevation + l.wallHeight, label: `${l.name} top (+${l.elevation + l.wallHeight})` },
  ]).filter((x, i, a) => a.findIndex(y => y.h === x.h) === i), [plan.levels])

  const tot = useMemo(() => totals(frame), [frame])
  const live = pending && hover ? { len: Math.hypot(hover.x - pending.x, hover.y - pending.y, hover.h - pending.h), slope: Math.round(Math.atan2(Math.abs(hover.h - pending.h), Math.hypot(hover.x - pending.x, hover.y - pending.y)) * 180 / Math.PI) } : null

  return (
    <div className="stl">
      {/* drawing settings and views */}
      <div className="stl-bar stl-bar2">
        <SectionPicker value={sec} onChange={v => update(f => ({ ...f, sec: v }), false)} label="New members" />
        <label className="stl-inline">Roll
          <select value={roll} onChange={e => update(f => ({ ...f, roll: +e.target.value || undefined }), false)}>
            {[0, 90, 180, 270].map(r => <option key={r} value={r}>{r}°</option>)}
          </select>
        </label>
        <span className="stl-sep" />
        <label className="stl-inline" title="Height of the grid you click on (same datum as the levels). Set it to draw higher up.">Work plane H
          <NumInput value={frame.planeH || 0} onChange={v => update(f => ({ ...f, planeH: v }), false)} step={100} />
          <select value="" onChange={e => e.target.value !== '' && update(f => ({ ...f, planeH: +e.target.value }), false)} aria-label="Work plane at a level">
            <option value="">At level…</option>
            {planes.map(x => <option key={x.h} value={x.h}>{x.label}</option>)}
          </select>
        </label>
        <label className="stl-inline">Snap
          <select value={frame.snap ?? 100} onChange={e => update(f => ({ ...f, snap: +e.target.value }), false)}>
            {[[0, 'Off'], [10, '10 mm'], [50, '50 mm'], [100, '100 mm'], [250, '250 mm'], [500, '500 mm'], [1000, '1 m']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {tool === 'column' && <label className="stl-inline">Post height <NumInput value={colH} onChange={v => setColH(Math.max(100, v))} step={100} /></label>}
        <span className="stl-grow" />
        {[['3d', '3D'], ['plan', 'Plan'], ['front', 'Front'], ['side', 'Side']].map(([k, l]) => (
          <button key={k} className="stl-btn" onClick={() => viewer.current?.view(k)}>{l}</button>
        ))}
        <button className="stl-icon" onClick={() => viewer.current?.fit()} title="Fit the frame in view (F)" aria-label="Fit"><Maximize size={16} /></button>
        <label className="stl-inline" title="Show the concrete structure, faint, behind the steel"><input type="checkbox" checked={ghost} onChange={e => setGhost(e.target.checked)} /> Building</label>
        <button className={`stl-btn ${showList ? 'on' : ''}`} onClick={() => setShowList(v => !v)}><List size={14} /> List</button>
      </div>

      <div className="stl-body">
        {/* tools */}
        <div className="stl-rail">
          {TOOLS.map(t => (
            <button key={t.id} className={`stl-tool ${tool === t.id ? 'on' : ''}`} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`}>
              <span className="stl-key">{t.key}</span><t.Icon size={18} />{t.label}
            </button>
          ))}
          <div className="stl-grp">Add</div>
          <button className="stl-tool" onClick={() => setDlg('template')} title="Insert a ready shape (T)"><span className="stl-key">T</span><HomeIcon size={18} />Template</button>
          <div className="stl-grp">Edit</div>
          <button className="stl-tool" onClick={() => setDlg('copy')} disabled={!selM.length} title="Copy the picked members"><Copy size={18} />Copy</button>
          <button className="stl-tool" onClick={() => { update(f => selM.reduce((g, id) => splitMember(g, id, 2), f)); setSel({ joints: [], members: [] }) }} disabled={!selM.length} title="Cut the picked members in half, with a joint in the middle"><Scissors size={18} />Split</button>
          <button className="stl-tool" onClick={deleteSel} disabled={!selM.length && !selJ.length} title="Delete (Del)"><Trash2 size={18} />Delete</button>
        </div>

        {/* 3D */}
        <div className="stl-view" onContextMenu={onContext}>
          <div ref={boxRef} className="stl-canvas" />
          {!frame.members.length && tool === 'select' && (
            <div className="stl-empty">
              <b>Draw a steel frame of any shape</b>
              <span>Pick Member (M) and click points on the grid, or start from a Template (T).</span>
              <div><button className="stl-btn pri" onClick={() => setTool('member')}><Spline size={14} /> Draw members</button>
                <button className="stl-btn" onClick={() => setDlg('template')}><HomeIcon size={14} /> Template</button></div>
            </div>
          )}
          <div className="stl-hint">
            <div>{HINTS[tool]}</div>
            {(tool === 'member' || tool === 'column') && hover && (
              <div className="stl-live">
                Point X {Math.round(hover.x)} · Y {Math.round(hover.y)} · H {Math.round(hover.h)}{hover.joint ? ' (joint)' : ''}
                {live && <> · <b>{fmtM(live.len)}</b> at {live.slope}°</>}
              </div>
            )}
            {tool === 'member' && (
              <div className="stl-type">
                <input value={typed} placeholder={pending ? 'Next point: X, Y, H  or  @dX, dY, dH' : 'Start point: X, Y, H'}
                  onChange={e => { setTyped(e.target.value); setTypedErr('') }} onKeyDown={e => { if (e.key === 'Enter') typePoint(); if (e.key === 'Escape') e.target.blur() }} />
                <button className="stl-btn" onClick={typePoint}>Place</button>
                {typedErr && <span className="stl-err">{typedErr}</span>}
              </div>
            )}
          </div>
        </div>

        {/* inspector */}
        <div className="stl-side">
          <Inspector frame={frame} selJ={selJ} selM={selM} tot={tot} setMember={setMember} setMembers={setMembers} setJoint={setJoint}
            onSplit={(id, n) => { update(f => splitMember(f, id, n)); setSel({ joints: [], members: [] }) }}
            onPlane={h => update(f => ({ ...f, planeH: h }), false)} onDelete={deleteSel} onCopy={() => setDlg('copy')} />
        </div>
      </div>

      {showList && <MemberList frame={frame} selM={selM} onPick={id => setSel({ joints: [], members: [id] })} />}

      {dlg === 'template' && <TemplateDialog frame={frame} onClose={() => setDlg(null)} onInsert={(parts) => {
        let ids
        update(f => { const [g, added] = insertParts(f, parts); ids = added; return g })
        setDlg(null); setTool('select')
        setTimeout(() => { setSel({ joints: [], members: ids || [] }); viewer.current?.fit() }, 0)
      }} />}
      {dlg === 'copy' && <CopyDialog n={selM.length} onClose={() => setDlg(null)} onCopy={(d, times) => {
        let ids = []
        update(f => {
          let g = f, src = selM
          for (let k = 0; k < times; k++) { const [h, added] = copyMembers(g, src, d); g = h; src = added; ids = added }
          return g
        })
        setDlg(null)
        setTimeout(() => setSel({ joints: [], members: ids }), 0)
      }} />}
    </div>
  )
}

// ── parts ───────────────────────────────────────────────────
function NumInput({ value, onChange, step = 1, min = -1e9 }) {
  const [s, setS] = useState(String(value))
  const [prev, setPrev] = useState(value)
  if (prev !== value) { setPrev(value); setS(String(value)) }
  const commit = () => { const v = num(s); if (v === null) setS(String(value)); else if (v !== value) onChange(Math.max(min, v)) }
  return <input className="stl-num" value={s} inputMode="decimal" step={step} onChange={e => setS(e.target.value)} onBlur={commit} onKeyDown={e => e.key === 'Enter' && commit()} />
}

function SectionPicker({ value, onChange, label }) {
  const s = section(value)
  return (
    <label className="stl-inline">{label}
      <select value={s.family} onChange={e => onChange(SECTIONS.find(x => x.family === e.target.value).name)} aria-label="Section type">
        {FAMILIES.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
      <select value={s.name} onChange={e => onChange(e.target.value)} aria-label="Section size">
        {SECTIONS.filter(x => x.family === s.family).map(x => <option key={x.name} value={x.name}>{x.name}</option>)}
      </select>
    </label>
  )
}

function Field({ label, children }) {
  return <label className="stl-f"><span>{label}</span>{children}</label>
}
function Info({ label, value }) {
  return <div className="stl-info"><span>{label}</span><b>{value}</b></div>
}

function Totals({ tot, n }) {
  if (!n) return <p className="stl-p">No members yet.</p>
  return (
    <table className="stl-tbl">
      <thead><tr><th>Section</th><th>No.</th><th>Length</th><th>Weight</th></tr></thead>
      <tbody>
        {tot.rows.map(r => <tr key={r.sec}><td>{r.sec}</td><td>{r.n}</td><td>{r.len.toFixed(1)} m</td><td>{fmtKg(r.kg)}</td></tr>)}
        <tr className="stl-total"><td>Total</td><td>{n}</td><td>{tot.len.toFixed(1)} m</td><td>{fmtKg(tot.kg)}</td></tr>
      </tbody>
    </table>
  )
}

function JointXYH({ j, setJoint }) {
  return (
    <div className="stl-xyh">
      {['x', 'y', 'h'].map(k => (
        <label key={k}><span>{k.toUpperCase()}</span><NumInput value={j[k]} onChange={v => setJoint(j.id, { [k]: Math.round(v) })} step={100} /></label>
      ))}
    </div>
  )
}

function Inspector({ frame, selJ, selM, tot, setMember, setMembers, setJoint, onSplit, onPlane, onDelete, onCopy }) {
  const [parts, setParts] = useState(2)
  if (selM.length === 1 && !selJ.length) {
    const m = frame.members.find(x => x.id === selM[0])
    const a = jointOf(frame, m.a), b = jointOf(frame, m.b)
    return (
      <>
        <h3>Member {markOf(frame.members, m.id, 'M')}</h3>
        <SectionPicker value={m.sec} onChange={v => setMember(m.id, { sec: v })} label="" />
        <Field label="Roll (turn on its axis)">
          <select value={m.roll || 0} onChange={e => setMember(m.id, { roll: +e.target.value || undefined })}>
            {[0, 90, 180, 270].map(r => <option key={r} value={r}>{r}°</option>)}
          </select>
        </Field>
        <div className="stl-hr" />
        <div className="stl-lab">Start {markOf(frame.joints, a.id, 'J')} (mm)</div>
        <JointXYH j={a} setJoint={setJoint} />
        <div className="stl-lab">End {markOf(frame.joints, b.id, 'J')} (mm)</div>
        <JointXYH j={b} setJoint={setJoint} />
        <p className="stl-p">Moving a joint moves every member on it.</p>
        <div className="stl-hr" />
        <Info label="Length" value={`${(memberLength(frame, m) / 1000).toFixed(3)} m`} />
        <Info label="Slope" value={`${memberSlope(frame, m)}°`} />
        <Info label="Weight" value={fmtKg(memberKg(frame, m))} />
        <label className="stl-check"><input type="checkbox" checked={!!m.verified} onChange={e => setMember(m.id, { verified: e.target.checked || undefined })} /> Measured on site</label>
        <div className="stl-hr" />
        <div className="stl-row">
          <button className="stl-btn" onClick={() => onSplit(m.id, parts)}><Scissors size={14} /> Split into</button>
          <select value={parts} onChange={e => setParts(+e.target.value)} aria-label="Parts">{[2, 3, 4, 5, 6, 8].map(n => <option key={n} value={n}>{n}</option>)}</select>
        </div>
        <div className="stl-row">
          <button className="stl-btn" onClick={onCopy}><Copy size={14} /> Copy</button>
          <button className="stl-btn danger" onClick={onDelete}><Trash2 size={14} /> Delete</button>
        </div>
      </>
    )
  }
  if (selJ.length === 1 && !selM.length) {
    const j = jointOf(frame, selJ[0])
    const n = frame.members.filter(m => m.a === j.id || m.b === j.id).length
    return (
      <>
        <h3>Joint {markOf(frame.joints, j.id, 'J')}</h3>
        <JointXYH j={j} setJoint={setJoint} />
        <Info label="Members on it" value={n} />
        <div className="stl-row">
          <button className="stl-btn" onClick={() => onPlane(j.h)} title="Draw at this joint's height">Work plane to H {j.h}</button>
        </div>
        <div className="stl-row"><button className="stl-btn danger" onClick={onDelete}><Trash2 size={14} /> Delete joint</button></div>
        <p className="stl-p">Deleting a joint deletes the members on it.</p>
      </>
    )
  }
  if (selM.length || selJ.length) {
    const ms = frame.members.filter(m => selM.includes(m.id))
    const kg = ms.reduce((s, m) => s + memberKg(frame, m), 0)
    const first = ms[0]
    return (
      <>
        <h3>{selM.length} members{selJ.length ? `, ${selJ.length} joints` : ''}</h3>
        {first && <SectionPicker value={first.sec} onChange={v => setMembers(selM, { sec: v })} label="Set all to" />}
        <Info label="Weight" value={fmtKg(kg)} />
        <Info label="Length" value={`${(ms.reduce((s, m) => s + memberLength(frame, m), 0) / 1000).toFixed(1)} m`} />
        <p className="stl-p">Drag any of them to move them together (Shift = up and down).</p>
        <div className="stl-row">
          {selM.length > 0 && <button className="stl-btn" onClick={onCopy}><Copy size={14} /> Copy</button>}
          <button className="stl-btn danger" onClick={onDelete}><Trash2 size={14} /> Delete</button>
        </div>
      </>
    )
  }
  return (
    <>
      <h3>Frame</h3>
      <Info label="Members" value={frame.members.length} />
      <Info label="Joints" value={frame.joints.length} />
      <div className="stl-hr" />
      <Totals tot={tot} n={frame.members.length} />
      <div className="stl-hr" />
      <p className="stl-p"><b>Sloped members:</b> draw to a joint at another height, set a joint's H on the right, or type the point (e.g. <code>@0, 4000, 3000</code>).</p>
      <p className="stl-p"><b>Higher levels:</b> pick a joint and use "Work plane to H", then draw on that level.</p>
    </>
  )
}

function MemberList({ frame, selM, onPick }) {
  return (
    <div className="stl-list">
      <table className="stl-tbl">
        <thead><tr><th>Mark</th><th>Section</th><th>From</th><th>To</th><th>Length</th><th>Slope</th><th>Weight</th><th>Measured</th></tr></thead>
        <tbody>
          {frame.members.map((m, i) => (
            <tr key={m.id} className={selM.includes(m.id) ? 'sel' : ''} onClick={() => onPick(m.id)}>
              <td>M{i + 1}</td><td>{m.sec}</td><td>{markOf(frame.joints, m.a, 'J')}</td><td>{markOf(frame.joints, m.b, 'J')}</td>
              <td>{(memberLength(frame, m) / 1000).toFixed(2)} m</td><td>{memberSlope(frame, m)}°</td><td>{fmtKg(memberKg(frame, m))}</td><td>{m.verified ? 'Yes' : ''}</td>
            </tr>
          ))}
          {!frame.members.length && <tr><td colSpan={8} className="stl-none">Members you draw are listed here.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="stl-scrim" onPointerDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`stl-dlg ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="stl-dlg-head"><h2>{title}</h2><button className="stl-icon" onClick={onClose} aria-label="Close"><X size={16} /></button></div>
        {children}
      </div>
    </div>
  )
}

const TPL_ICON = {
  pyramid: 'M20 62V38M100 62V38M20 38h80M20 38L60 10l40 28M45 38l15-28 15 28',
  gable: 'M15 62V36M105 62V36M15 36l45-22 45 22M15 36h90',
  canopy: 'M20 64V18M100 64V34M20 18l80 16',
  box: 'M15 62V24M60 62V24M105 62V24M15 24h90',
}
const SIZE_LABELS = { L: 'Length', W: 'Width', H: 'Height to eaves', R: 'Rise', n: 'Purlins per slope', bays: 'Bays' }

function TemplateDialog({ frame, onClose, onInsert }) {
  const [kind, setKind] = useState(TEMPLATES[0].id)
  const tpl = TEMPLATES.find(t => t.id === kind)
  const [P, setP] = useState({ ...tpl.P })
  const [secs, setSecs] = useState(TEMPLATE_SECS)
  const [err, setErr] = useState('')
  const pick = id => { setKind(id); setP({ ...TEMPLATES.find(t => t.id === id).P }); setErr('') }
  const roles = kind === 'box' ? ['column', 'beam'] : ['column', 'beam', 'rafter', 'purlin']
  const go = () => {
    const bad = Object.entries(P).find(([k, v]) => !(v >= (k === 'n' ? 0 : k === 'bays' ? 1 : 100)))
    if (bad) { setErr(`Check ${SIZE_LABELS[bad[0]].toLowerCase()}.`); return }
    // beside what is drawn already
    const e = extent(frame)
    onInsert(buildTemplate(kind, { ...P, n: Math.round(P.n || 0), bays: Math.round(P.bays || 1) }, secs, e ? { x: e.x1 + 3000, y: e.y0 } : { x: 0, y: 0 }))
  }
  return (
    <Modal title="Insert a template" onClose={onClose} wide>
      <div className="stl-cards">
        {TEMPLATES.map(t => (
          <button key={t.id} className={`stl-card ${t.id === kind ? 'on' : ''}`} onClick={() => pick(t.id)}>
            <svg viewBox="0 0 120 70"><path d={TPL_ICON[t.id]} fill="none" stroke="#13213d" strokeWidth="2.5" /></svg>
            <b>{t.name}</b><span>{t.sub}</span>
          </button>
        ))}
      </div>
      <div className="stl-cols">
        <div>
          <div className="stl-lab">Sizes (mm)</div>
          {Object.keys(P).map(k => (
            <Field key={k} label={SIZE_LABELS[k]}><NumInput value={P[k]} onChange={v => { setP(p => ({ ...p, [k]: v })); setErr('') }} /></Field>
          ))}
        </div>
        <div>
          <div className="stl-lab">Sections</div>
          {roles.map(r => (
            <div key={r} className="stl-secrow"><span>{r[0].toUpperCase() + r.slice(1)}s</span>
              <SectionPicker value={secs[r]} onChange={v => setSecs(s => ({ ...s, [r]: v }))} label="" />
            </div>
          ))}
        </div>
      </div>
      <p className="stl-p">It goes in beside what is drawn already. Everything can be moved, changed or deleted afterwards.</p>
      <div className="stl-actions">
        {err && <span className="stl-err">{err}</span>}
        <button className="stl-btn" onClick={onClose}>Cancel</button>
        <button className="stl-btn pri" onClick={go}>Insert</button>
      </div>
    </Modal>
  )
}

function CopyDialog({ n, onClose, onCopy }) {
  const [d, setD] = useState({ x: 4000, y: 0, h: 0 })
  const [times, setTimes] = useState(1)
  return (
    <Modal title={`Copy ${n} member${n === 1 ? '' : 's'}`} onClose={onClose}>
      <p className="stl-p">Each copy is moved by this much from the one before (mm).</p>
      <Field label="Across (X)"><NumInput value={d.x} onChange={v => setD(s => ({ ...s, x: v }))} /></Field>
      <Field label="Along (Y)"><NumInput value={d.y} onChange={v => setD(s => ({ ...s, y: v }))} /></Field>
      <Field label="Up (H)"><NumInput value={d.h} onChange={v => setD(s => ({ ...s, h: v }))} /></Field>
      <Field label="Number of copies"><NumInput value={times} onChange={v => setTimes(Math.min(50, Math.max(1, Math.round(v))))} /></Field>
      <div className="stl-actions">
        <button className="stl-btn" onClick={onClose}>Cancel</button>
        <button className="stl-btn pri" onClick={() => onCopy(d, times)} disabled={!d.x && !d.y && !d.h}>Copy</button>
      </div>
    </Modal>
  )
}
