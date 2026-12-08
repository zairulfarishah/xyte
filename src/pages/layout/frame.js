// Steel frame model: free joints in 3D joined by steel members (I-sections or C-channels).
// All lengths are millimetres. x, y = plan position (y towards the viewer in plan),
// h = height above the base.
//
// frame  = { v, name, joints: [joint], members: [member], snap, planeH }
// joint  = { id, x, y, h }
// member = { id, a, b (joint ids), sec (section name), roll? (degrees about its own axis), verified? }
import { STEEL_SECTIONS } from './steel'

// Parallel flange channels (BS EN 10365). h = depth, b = flange width, tw = web, tf = flange, kg/m.
const PFC = [
  { name: 'PFC 100x50x10', h: 100, b: 50, tw: 5.0, tf: 8.5, kg: 10.2 },
  { name: 'PFC 125x65x15', h: 125, b: 65, tw: 5.5, tf: 9.5, kg: 14.8 },
  { name: 'PFC 150x75x18', h: 150, b: 75, tw: 5.5, tf: 10.0, kg: 17.9 },
  { name: 'PFC 180x75x20', h: 180, b: 75, tw: 6.0, tf: 10.5, kg: 20.3 },
  { name: 'PFC 200x90x30', h: 200, b: 90, tw: 7.0, tf: 14.0, kg: 29.7 },
  { name: 'PFC 230x90x32', h: 230, b: 90, tw: 7.5, tf: 14.0, kg: 32.2 },
  { name: 'PFC 260x90x35', h: 260, b: 90, tw: 8.0, tf: 14.0, kg: 34.8 },
  { name: 'PFC 300x90x41', h: 300, b: 90, tw: 9.0, tf: 15.5, kg: 41.4 },
]

// kind: 'I' (UB / UC) or 'C' (PFC)
export const SECTIONS = [
  ...STEEL_SECTIONS.map(s => ({ ...s, kind: 'I', family: s.name.slice(0, 2) })),
  ...PFC.map(s => ({ ...s, kind: 'C', family: 'PFC' })),
]
export const FAMILIES = [
  { id: 'UB', label: 'I-beam (UB)' },
  { id: 'UC', label: 'I-column (UC)' },
  { id: 'PFC', label: 'C-channel (PFC)' },
]
export const DEFAULT_SEC = 'UB 203x133x25'
export const section = name => SECTIONS.find(s => s.name === name) || SECTIONS[0]

export const uid = () => Math.random().toString(36).slice(2, 10)

export function newFrame() {
  return { v: 1, name: 'Untitled frame', joints: [], members: [], snap: 100, planeH: 0, sec: DEFAULT_SEC }
}

export const jointOf = (f, id) => f.joints.find(j => j.id === id)

export function memberLength(f, m) {
  const a = jointOf(f, m.a), b = jointOf(f, m.b)
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y, b.h - a.h) : 0
}
// Angle from horizontal, degrees (90 = vertical).
export function memberSlope(f, m) {
  const a = jointOf(f, m.a), b = jointOf(f, m.b)
  if (!a || !b) return 0
  return Math.round(Math.atan2(Math.abs(b.h - a.h), Math.hypot(b.x - a.x, b.y - a.y)) * 180 / Math.PI)
}
export const memberKg = (f, m) => memberLength(f, m) / 1000 * section(m.sec).kg

// Members grouped by section: count, metres, kg.
export function totals(f) {
  const by = new Map()
  for (const m of f.members) {
    const v = by.get(m.sec) || { sec: m.sec, n: 0, len: 0, kg: 0 }
    v.n++; v.len += memberLength(f, m) / 1000; v.kg += memberKg(f, m)
    by.set(m.sec, v)
  }
  const rows = [...by.values()].sort((a, b) => b.kg - a.kg)
  return { rows, kg: rows.reduce((s, r) => s + r.kg, 0), len: rows.reduce((s, r) => s + r.len, 0) }
}

// Marks in drawing order: M1, M2 ... and J1, J2 ...
export const markOf = (list, id, p) => `${p}${list.findIndex(x => x.id === id) + 1}`

// Joint at (about) this point, or a new one. Returns [frame, jointId].
export function jointAt(f, p, tol = 1) {
  const hit = f.joints.find(j => Math.abs(j.x - p.x) <= tol && Math.abs(j.y - p.y) <= tol && Math.abs(j.h - p.h) <= tol)
  if (hit) return [f, hit.id]
  const j = { id: uid(), x: Math.round(p.x), y: Math.round(p.y), h: Math.round(p.h) }
  return [{ ...f, joints: [...f.joints, j] }, j.id]
}

export function addMember(f, a, b, sec, roll) {
  if (a === b) return f
  if (f.members.some(m => (m.a === a && m.b === b) || (m.a === b && m.b === a))) return f
  return { ...f, members: [...f.members, { id: uid(), a, b, sec, ...(roll ? { roll } : null) }] }
}

// Remove members, then joints no member uses any more (unless asked to keep them).
export function removeMembers(f, ids) {
  const members = f.members.filter(m => !ids.includes(m.id))
  const used = new Set(members.flatMap(m => [m.a, m.b]))
  return { ...f, members, joints: f.joints.filter(j => used.has(j.id)) }
}
export function removeJoint(f, id) {
  const members = f.members.filter(m => m.a !== id && m.b !== id)
  const used = new Set(members.flatMap(m => [m.a, m.b]))
  return { ...f, members, joints: f.joints.filter(j => j.id !== id && used.has(j.id)) }
}

// Divide a member into n equal parts, with new joints between (for purlins, bracing ...).
export function splitMember(f, id, n = 2) {
  const m = f.members.find(x => x.id === id)
  if (!m || n < 2) return f
  const a = jointOf(f, m.a), b = jointOf(f, m.b)
  let g = f
  const ids = [m.a]
  for (let k = 1; k < n; k++) {
    const t = k / n
    let jid
    ;[g, jid] = jointAt(g, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: a.h + (b.h - a.h) * t })
    ids.push(jid)
  }
  ids.push(m.b)
  const parts = ids.slice(1).map((jid, k) => ({ ...m, id: k ? uid() : m.id, a: ids[k], b: jid }))
  return { ...g, members: g.members.flatMap(x => (x.id === id ? parts : [x])) }
}

// Copy members (with their joints) moved by d = { x, y, h }.
export function copyMembers(f, ids, d) {
  let g = f
  const map = new Map()
  const newJoint = jid => {
    if (map.has(jid)) return map.get(jid)
    const j = jointOf(f, jid)
    let nid
    ;[g, nid] = jointAt(g, { x: j.x + d.x, y: j.y + d.y, h: j.h + d.h })
    map.set(jid, nid)
    return nid
  }
  const added = []
  for (const m of f.members.filter(x => ids.includes(x.id))) {
    const a = newJoint(m.a), b = newJoint(m.b)
    const before = g.members.length
    g = addMember(g, a, b, m.sec, m.roll)
    if (g.members.length > before) added.push(g.members[g.members.length - 1].id)
  }
  return [g, added]
}

// Move joints by d.
export const moveJoints = (f, ids, d) => ({
  ...f, joints: f.joints.map(j => (ids.includes(j.id) ? { ...j, x: j.x + d.x, y: j.y + d.y, h: j.h + d.h } : j)),
})

// ── templates: a quick start, edited freely afterwards ──────────────
// Each returns { joints, members } in its own coordinates, placed at (ox, oy).
export const TEMPLATES = [
  { id: 'pyramid', name: 'Pyramid roof', sub: '4 hips to an apex', P: { L: 8000, W: 8000, H: 4000, R: 3000, n: 3 } },
  { id: 'gable', name: 'Gable roof', sub: 'Two slopes and a ridge', P: { L: 12000, W: 8000, H: 4500, R: 1800, n: 2, bays: 3 } },
  { id: 'canopy', name: 'Mono-pitch canopy', sub: 'One slope', P: { L: 10000, W: 5000, H: 3000, R: 800, n: 2, bays: 2 } },
  { id: 'box', name: 'Box frame', sub: 'Columns and beams', P: { L: 6000, W: 4000, H: 3500, bays: 2 } },
]
export const TEMPLATE_SECS = { column: 'UC 203x203x46', beam: 'UB 254x146x31', rafter: 'UB 203x133x25', purlin: 'PFC 100x50x10' }

export function buildTemplate(kind, P, secs, at = { x: 0, y: 0 }) {
  const joints = [], members = []
  const j = (x, y, h) => {
    const p = { x: Math.round(at.x + x), y: Math.round(at.y + y), h: Math.round(h) }
    const hit = joints.find(q => q.x === p.x && q.y === p.y && q.h === p.h)
    if (hit) return hit
    const q = { id: uid(), ...p }
    joints.push(q)
    return q
  }
  const m = (a, b, role) => members.push({ id: uid(), a: a.id, b: b.id, sec: secs[role] })
  const lerp = (a, b, t) => j(a.x - at.x + (b.x - a.x) * t, a.y - at.y + (b.y - a.y) * t, a.h + (b.h - a.h) * t)
  const { L, W, H, R = 0, n = 0, bays = 1 } = P
  if (kind === 'pyramid') {
    const base = [[0, 0], [L, 0], [L, W], [0, W]]
    const foot = base.map(([x, y]) => j(x, y, 0)), eave = base.map(([x, y]) => j(x, y, H))
    const apex = j(L / 2, W / 2, H + R)
    for (let i = 0; i < 4; i++) { m(foot[i], eave[i], 'column'); m(eave[i], eave[(i + 1) % 4], 'beam'); m(eave[i], apex, 'rafter') }
    for (let k = 1; k <= n; k++) {
      const ring = eave.map(e => lerp(e, apex, k / (n + 1)))
      for (let i = 0; i < 4; i++) m(ring[i], ring[(i + 1) % 4], 'purlin')
    }
  } else if (kind === 'gable') {
    let prev = null
    for (let i = 0; i <= bays; i++) {
      const x = i * L / bays
      const c = { f0: j(x, 0, 0), f1: j(x, W, 0), e0: j(x, 0, H), e1: j(x, W, H), r: j(x, W / 2, H + R) }
      m(c.f0, c.e0, 'column'); m(c.f1, c.e1, 'column'); m(c.e0, c.r, 'rafter'); m(c.r, c.e1, 'rafter')
      if (prev) {
        m(prev.e0, c.e0, 'beam'); m(prev.e1, c.e1, 'beam'); m(prev.r, c.r, 'purlin')
        for (let k = 1; k <= n; k++) {
          const t = k / (n + 1)
          m(lerp(prev.e0, prev.r, t), lerp(c.e0, c.r, t), 'purlin')
          m(lerp(prev.e1, prev.r, t), lerp(c.e1, c.r, t), 'purlin')
        }
      }
      prev = c
    }
  } else if (kind === 'canopy') {
    let prev = null
    for (let i = 0; i <= bays; i++) {
      const x = i * L / bays
      const c = { f0: j(x, 0, 0), f1: j(x, W, 0), t0: j(x, 0, H + R), t1: j(x, W, H) }
      m(c.f0, c.t0, 'column'); m(c.f1, c.t1, 'column'); m(c.t0, c.t1, 'rafter')
      if (prev) {
        m(prev.t0, c.t0, 'beam'); m(prev.t1, c.t1, 'beam')
        for (let k = 1; k <= n; k++) m(lerp(prev.t0, prev.t1, k / (n + 1)), lerp(c.t0, c.t1, k / (n + 1)), 'purlin')
      }
      prev = c
    }
  } else if (kind === 'box') {
    let prev = null
    for (let i = 0; i <= bays; i++) {
      const x = i * L / bays
      const c = { f0: j(x, 0, 0), f1: j(x, W, 0), t0: j(x, 0, H), t1: j(x, W, H) }
      m(c.f0, c.t0, 'column'); m(c.f1, c.t1, 'column'); m(c.t0, c.t1, 'beam')
      if (prev) { m(prev.t0, c.t0, 'beam'); m(prev.t1, c.t1, 'beam') }
      prev = c
    }
  }
  return { joints, members }
}

// Put a template's joints and members into the frame, sharing joints that land on existing ones.
export function insertParts(f, parts) {
  let g = f
  const map = new Map()
  for (const q of parts.joints) {
    let id
    ;[g, id] = jointAt(g, q)
    map.set(q.id, id)
  }
  const ids = []
  for (const m of parts.members) {
    const before = g.members.length
    g = addMember(g, map.get(m.a), map.get(m.b), m.sec)
    if (g.members.length > before) ids.push(g.members[g.members.length - 1].id)
  }
  return [g, ids]
}

// Plan extent of the frame, for placing a new template beside it.
export function extent(f) {
  if (!f.joints.length) return null
  const xs = f.joints.map(j => j.x), ys = f.joints.map(j => j.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}
