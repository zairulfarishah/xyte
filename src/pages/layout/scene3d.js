// Layout's 3D scene: the building built from the plan (levels, grids, steel frame), and the
// camera views. Used by View3D and, as a faint ghost, by the Steel frame mode.
// Plan x → 3D x, plan y → 3D z, heights → 3D y. Units are metres in 3D.
import * as THREE from 'three'
import { activeLevel, wallAxes, same, gridPoint, dist, beamAxis, pointInPoly, centroid, columnCorners, pileLayout } from './geometry'
import { isSteel, iOutline } from './steel'
import { frameMeshes } from './frameViewer'

const M = 0.001

export function makeMaterials() {
  const std = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...extra })
  return {
    wall: std('#e5e7eb'),
    rcwall: std('#a8a29e'),
    slab: std('#cbd5e1'),
    column: std('#94a3b8'),
    footing: std('#b8a48c'),
    pile: std('#a8a29e', { transparent: true, opacity: 0.6 }),
    beam: std('#fdba74'),
    steel: std('#3b5b8f', { metalness: 0.4, roughness: 0.55 }),
    frameC: std('#0f766e', { metalness: 0.4, roughness: 0.55 }),
    glass: std('#93c5fd', { transparent: true, opacity: 0.35, depthWrite: false }),
    edge: new THREE.LineBasicMaterial({ color: '#334155' }),
    grid: new THREE.LineDashedMaterial({ color: '#dc2626', dashSize: 0.6, gapSize: 0.25 }),
  }
}

// The building (every level, no steel frame) as a faint see-through ghost, for drawing the
// steel frame against. plan should be the floor view (see floorView). Returns a THREE.Group.
export function buildingGhost(plan) {
  const mats = makeMaterials()
  for (const m of Object.values(mats)) {
    if (!m.isMeshStandardMaterial) continue
    m.transparent = true
    m.opacity = 0.22
    m.depthWrite = false
  }
  mats.edge = new THREE.LineBasicMaterial({ color: '#94a3b8', transparent: true, opacity: 0.5 })
  const c = { group: new THREE.Group(), helpers: new THREE.Group(), mats }
  build(c, { ...plan, frame: null }, false)
  c.group.add(c.helpers.children.find(o => o.isLineSegments && o.material === mats.grid) || new THREE.Group())
  return c.group
}

export function clear(group) {
  for (const o of [...group.children]) {
    o.traverse(n => n.geometry?.dispose())
    group.remove(o)
  }
}

export function build(c, plan, only) {
  const { group, helpers, mats } = c
  clear(group); clear(helpers)
  const current = activeLevel(plan)
  const levels = only ? [current] : plan.levels

  const addBox = (mat, cx, cy, cz, sx, sy, sz, rotY = 0, edges = true) => {
    if (sx <= 0 || sy <= 0 || sz <= 0) return
    const geo = new THREE.BoxGeometry(sx, sy, sz)
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(cx, cy, cz)
    mesh.rotation.y = rotY
    group.add(mesh)
    if (edges) {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mats.edge)
      e.position.copy(mesh.position)
      e.rotation.copy(mesh.rotation)
      group.add(e)
    }
  }

  // A steel I-section run along a length (all in metres). The section's depth is across
  // its local y; the run is along the extrusion, which is then stood up or laid along a beam.
  const iGeometry = (s, len) => {
    const pts = iOutline(s).map(([x, y]) => new THREE.Vector2(x * M, y * M))
    return new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: len, bevelEnabled: false })
  }
  const addMesh = (geo, mat, setup) => {
    const mesh = new THREE.Mesh(geo, mat)
    setup(mesh)
    group.add(mesh)
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mats.edge)
    e.position.copy(mesh.position)
    e.rotation.copy(mesh.rotation)
    group.add(e)
  }
  // steel column standing from y0 (m) for h (m)
  const addSteelColumn = (col, y0, h) => {
    const geo = iGeometry(col.steel, h)
    geo.rotateX(-Math.PI / 2)               // extrusion goes up; section depth lies along plan y
    addMesh(geo, mats.steel, m => { m.position.set(col.x * M, y0, col.y * M); m.rotation.y = -(col.rot || 0) * Math.PI / 180 })
  }

  for (const lv of levels) {
    const base = lv.elevation
    const items = lv.items
    const walls = items.filter(i => i.type === 'wall')

    // floor slabs: top of slab at the level's floor
    const voids = items.filter(i => i.type === 'void' && i.pts.length >= 3)
    // rooms stand in for the floor only where no structural slab is drawn (as in sections and loads)
    const hasSlab = items.some(i => i.type === 'slab')
    for (const r of items.filter(i => (i.type === 'slab' || (i.type === 'room' && !hasSlab)) && i.pts.length >= 3)) {
      const shape = new THREE.Shape(r.pts.map(p => new THREE.Vector2(p.x * M, -p.y * M)))
      // slab openings (lift, stair) that sit in this slab are cut out
      for (const o of voids) {
        if (pointInPoly(centroid(o.pts), r.pts)) shape.holes.push(new THREE.Path(o.pts.map(p => new THREE.Vector2(p.x * M, -p.y * M))))
      }
      const t = (r.type === 'slab' ? r.thickness : r.slab ?? lv.slab) * M
      if (t <= 0) continue
      const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false })
      geo.rotateX(-Math.PI / 2)
      const mesh = new THREE.Mesh(geo, mats.slab)
      mesh.position.y = (base - (r.drop || 0)) * M - t
      group.add(mesh)
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mats.edge)
      e.position.copy(mesh.position)
      group.add(e)
    }

    // walls, split around doors and windows
    for (const w of walls) {
      const { len, u } = wallAxes(w)
      if (len < 1) continue
      const joined = end => walls.some(o => o.id !== w.id && (same(o.a, end) || same(o.b, end)))
      const extA = joined(w.a) ? w.thickness / 2 : 0, extB = joined(w.b) ? w.thickness / 2 : 0
      const H = w.height
      const rot = -Math.atan2(u.y, u.x)
      const piece = (s0, s1, z0, z1, mat = w.kind === 'rc' ? mats.rcwall : mats.wall, thick = w.thickness, edges = true) => {
        if (s1 - s0 < 1 || z1 - z0 < 1) return
        const mid = (s0 + s1) / 2
        addBox(mat, (w.a.x + u.x * mid) * M, (base + (z0 + z1) / 2) * M, (w.a.y + u.y * mid) * M,
          (s1 - s0) * M, (z1 - z0) * M, thick * M, rot, edges)
      }
      const ops = items.filter(o => o.type === 'opening' && o.wallId === w.id).sort((a, b) => a.offset - b.offset)
      let cur = -extA
      for (const o of ops) {
        const s0 = o.offset - o.width / 2, s1 = o.offset + o.width / 2
        const sill = Math.max(0, Math.min(o.sill || 0, H)), top = Math.min(H, sill + o.height)
        if (s0 > cur) piece(cur, s0, 0, H)
        piece(Math.max(s0, cur), s1, 0, sill)
        piece(Math.max(s0, cur), s1, top, H)
        if (o.kind === 'window') piece(s0, s1, sill, top, mats.glass, 20, false)
        cur = Math.max(cur, s1)
      }
      piece(cur, len + extB, 0, H)
    }

    // columns stand on the floor
    for (const col of items.filter(i => i.type === 'column')) {
      const h = col.height * M
      if (isSteel(col)) {
        addSteelColumn(col, base * M, h)
      } else if (col.shape === 'round') {
        const geo = new THREE.CylinderGeometry(col.w / 2 * M, col.w / 2 * M, h, 32)
        const mesh = new THREE.Mesh(geo, mats.column)
        mesh.position.set(col.x * M, base * M + h / 2, col.y * M)
        group.add(mesh)
      } else {
        addBox(mats.column, col.x * M, base * M + h / 2, col.y * M, col.w * M, h, col.d * M, -(col.rot || 0) * Math.PI / 180)
      }
    }

    // footings below the floor, with the column carried down to them and pile stubs under pile caps
    for (const f of items.filter(i => i.type === 'footing')) {
      const top = base - (f.top ?? 0), rot = -(f.rot || 0) * Math.PI / 180
      addBox(mats.footing, f.x * M, (top - f.h / 2) * M, f.y * M, f.w * M, f.h * M, f.d * M, rot)
      const col = items.find(c => c.type === 'column' && (c.shape === 'round' ? dist(c, f) <= Math.max(f.w, f.d) / 2 : pointInPoly(c, columnCorners(f))))
      if (col && f.top > 0) {
        if (isSteel(col)) addSteelColumn(col, (base - f.top) * M, f.top * M)
        else if (col.shape === 'round') {
          const mesh = new THREE.Mesh(new THREE.CylinderGeometry(col.w / 2 * M, col.w / 2 * M, f.top * M, 24), mats.column)
          mesh.position.set(col.x * M, (base - f.top / 2) * M, col.y * M)
          group.add(mesh)
        } else addBox(mats.column, col.x * M, (base - f.top / 2) * M, col.y * M, col.w * M, f.top * M, col.d * M, -(col.rot || 0) * Math.PI / 180)
      }
      if (f.kind === 'pile') {
        const L = 3000, D = f.pileDia || 300
        for (const q of pileLayout(f)) {
          const mesh = new THREE.Mesh(new THREE.CylinderGeometry(D / 2 * M, D / 2 * M, L * M, 20), mats.pile)
          mesh.position.set(q.x * M, (top - f.h - L / 2) * M, q.y * M)
          group.add(mesh)
        }
      }
    }

    // beams hang under the slab above (top of beam at floor + wall height)
    for (const b0 of items.filter(i => i.type === 'beam')) {
      const b = beamAxis(b0)
      const len = dist(b.a, b.b)
      if (len < 1) continue
      const top = base + lv.wallHeight
      if (isSteel(b0)) {
        // section in the vertical plane across the beam, run along the beam
        const geo = iGeometry(b0.steel, len * M)
        geo.translate(0, 0, -len * M / 2)
        const ang = Math.atan2(b.b.y - b.a.y, b.b.x - b.a.x)
        addMesh(geo, mats.steel, m => {
          m.position.set((b.a.x + b.b.x) / 2 * M, (top - b0.steel.h / 2) * M, (b.a.y + b.b.y) / 2 * M)
          m.rotation.y = Math.PI / 2 - ang
        })
        continue
      }
      addBox(mats.beam, (b.a.x + b.b.x) / 2 * M, (top - b0.depth / 2) * M, (b.a.y + b.b.y) / 2 * M,
        len * M, b0.depth * M, b0.width * M, -Math.atan2(b.b.y - b.a.y, b.b.x - b.a.x))
    }

  }

  // the steel frame (Steel frame mode), same height datum as the levels
  if (!only) for (const mesh of frameMeshes(plan.frame, (m, s) => (s.kind === 'C' ? mats.frameC : mats.steel))) group.add(mesh)

  // gridlines (shared by every level) on the lowest floor shown
  const floor = Math.min(...levels.map(l => l.elevation))
  for (const g of plan.grids || []) {
    const W = g.xs.reduce((s, v) => s + v, 0), H = g.ys.reduce((s, v) => s + v, 0)
    const over = 1500, y = floor * M + 0.01
    const v = (lx, ly) => { const p = gridPoint(g, lx, ly); return new THREE.Vector3(p.x * M, y, p.y * M) }
    const pts = []
    let at = 0
    for (let i = 0; i <= g.xs.length; i++) { pts.push(v(at, -over), v(at, H + over)); at += g.xs[i] || 0 }
    at = 0
    for (let j = 0; j <= g.ys.length; j++) { pts.push(v(-over, at), v(W + over, at)); at += g.ys[j] || 0 }
    const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mats.grid)
    line.computeLineDistances()
    helpers.add(line)
  }

  // ground grid under the lowest level, 1 m squares
  const box = new THREE.Box3().setFromObject(group)
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
    const n = Math.ceil(Math.max(size.x, size.z) + 10)
    const gh = new THREE.GridHelper(n, n, '#cbd5e1', '#e2e8f0')
    gh.position.set(Math.round(mid.x), box.min.y - 0.002, Math.round(mid.z))
    helpers.add(gh)
  }
}

export function view(c, kind) {
  const { camera, controls, group, render } = c
  const box = new THREE.Box3().setFromObject(group)
  if (box.isEmpty()) box.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 3, 10))
  const centre = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2 || 10
  const d = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.05
  const dirs = { iso: [1, 0.8, 1.15], top: [0, 1, 0.0001], front: [0, 0.25, 1] }
  const dir = kind === 'fit'
    ? camera.position.clone().sub(controls.target).normalize()
    : new THREE.Vector3(...dirs[kind]).normalize()
  controls.target.copy(centre)
  camera.position.copy(centre).addScaledVector(dir, d)
  camera.near = Math.max(0.01, d / 1000)
  camera.far = d * 20
  camera.updateProjectionMatrix()
  controls.update()
  render()
}
