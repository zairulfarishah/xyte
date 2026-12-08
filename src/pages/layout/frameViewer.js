// The steel frame in 3D, with picking, joint snapping and dragging.
// Frame x, y (plan) and h (height) in mm → 3D (x, h, y) in metres.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { section, jointOf } from './frame'

const M = 0.001
const v3 = p => new THREE.Vector3(p.x * M, p.h * M, p.y * M)
const fromV = v => ({ x: v.x / M, y: v.z / M, h: v.y / M })
const JOINT_PX = 12     // how close (screen px) the pointer must be to snap to a joint

// I or C outline in the member's own section plane: x across the flanges, y up the web.
function profile(s) {
  const { h, b, tw, tf } = s
  const x = b / 2 * M, y = h / 2 * M, w = tw / 2 * M, f = tf * M, t = tw * M
  const pts = s.kind === 'C'
    ? [[-x, -y], [x, -y], [x, -y + f], [-x + t, -y + f], [-x + t, y - f], [x, y - f], [x, y], [-x, y]]
    : [[-x, -y], [x, -y], [x, -y + f], [w, -y + f], [w, y - f], [x, y - f], [x, y], [-x, y], [-x, y - f], [-w, y - f], [-w, -y + f], [-x, -y + f]]
  return new THREE.Shape(pts.map(([a, c]) => new THREE.Vector2(a, c)))
}

// Basis for a member from a to b: z along it, x level across it, y "up" the web; turned by roll.
function basis(A, B, roll = 0) {
  const z = B.clone().sub(A).normalize()
  let x = new THREE.Vector3(0, 1, 0).cross(z)
  if (x.lengthSq() < 1e-8) x = new THREE.Vector3(1, 0, 0)
  x.normalize()
  let y = z.clone().cross(x)
  if (roll) {
    const r = roll * Math.PI / 180, c = Math.cos(r), s = Math.sin(r)
    const x2 = x.clone().multiplyScalar(c).add(y.clone().multiplyScalar(s))
    y = y.clone().multiplyScalar(c).sub(x.clone().multiplyScalar(s))
    x = x2
  }
  return { x, y, z }
}

// Meshes for every member of the frame (real I / C shapes). mat(member, section) picks the material.
export function frameMeshes(frame, mat) {
  const out = [], cache = new Map()
  for (const m of frame?.members || []) {
    const a = jointOf(frame, m.a), b = jointOf(frame, m.b)
    if (!a || !b) continue
    const A = v3(a), B = v3(b), L = A.distanceTo(B)
    if (L < 1e-4) continue
    const s = section(m.sec)
    const key = `${s.name}|${L.toFixed(4)}`
    let geo = cache.get(key)
    if (!geo) { geo = new THREE.ExtrudeGeometry(profile(s), { depth: L, bevelEnabled: false }); cache.set(key, geo) }
    const mesh = new THREE.Mesh(geo, mat(m, s))
    const { x, y, z } = basis(A, B, m.roll)
    mesh.matrixAutoUpdate = false
    mesh.matrix.makeBasis(x, y, z).setPosition(A)
    mesh.userData.member = m.id
    out.push(mesh)
  }
  return out
}

export default class FrameViewer {
  // cb: { onPick(target | null, e), onPoint(pt, e), onHover(pt | null), onDragStart(target), onDrag(delta), onDragEnd(moved) }
  constructor(el, cb) {
    this.el = el
    this.cb = cb
    this.tool = 'select'
    this.planeH = 0
    this.snap = 100
    this.pending = null           // joint position a member is being drawn from
    this.sel = { joints: new Set(), members: new Set() }
    this.frame = null

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    r.setClearColor('#eef2f7')
    r.domElement.style.display = 'block'
    r.domElement.style.touchAction = 'none'
    el.appendChild(r.domElement)

    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 2000)
    this.camera.position.set(14, 10, 16)

    // our pointer handler goes first, so a joint drag can switch the orbit off before it starts
    this.down = null
    r.domElement.addEventListener('pointerdown', this.onDown)
    this.controls = new OrbitControls(this.camera, r.domElement)
    this.controls.enableDamping = true
    this.controls.screenSpacePanning = true
    r.domElement.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    r.domElement.addEventListener('pointerleave', () => { if (!this.drag) { this.hover = null; this.drawCursor(); this.cb.onHover?.(null) } })

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8796ad', 1.6))
    const sun = new THREE.DirectionalLight('#ffffff', 1.5)
    sun.position.set(30, 60, 20)
    this.scene.add(sun)

    this.grid = new THREE.Group()
    this.scene.add(this.grid)
    this.group = new THREE.Group()
    this.scene.add(this.group)
    this.overlay = new THREE.Group()
    this.scene.add(this.overlay)
    this.context = new THREE.Group()        // the building, faint, for reference only
    this.scene.add(this.context)
    this.axes = new THREE.AxesHelper(1.2)
    this.scene.add(this.axes)

    const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.55, ...extra })
    this.mats = {
      I: mat('#4b6a9b'), C: mat('#0f766e'),
      sel: mat('#2563eb', { emissive: '#1d4ed8', emissiveIntensity: 0.45 }),
      ok: mat('#64748b'),
    }
    this.jointMat = new THREE.PointsMaterial({ color: '#13213d', size: 8, sizeAttenuation: false })
    this.jointSelMat = new THREE.PointsMaterial({ color: '#2563eb', size: 13, sizeAttenuation: false })
    this.cursorMat = new THREE.PointsMaterial({ color: '#f07c1e', size: 12, sizeAttenuation: false, depthTest: false })
    this.lineMat = new THREE.LineDashedMaterial({ color: '#f07c1e', dashSize: 0.15, gapSize: 0.1, depthTest: false })
    this.guideMat = new THREE.LineBasicMaterial({ color: '#94a3b8', transparent: true, opacity: 0.8 })

    this.ray = new THREE.Raycaster()
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(el)
    this.resize()
    this.drawGrid()
    this.live = true
    const loop = () => {
      if (!this.live) return
      this.controls.update()
      this.renderer.render(this.scene, this.camera)
      requestAnimationFrame(loop)
    }
    loop()
  }

  dispose() {
    this.live = false
    this.ro.disconnect()
    window.removeEventListener('pointerup', this.onUp)
    this.controls.dispose()
    this.clear(this.group); this.clear(this.overlay); this.clear(this.grid); this.clear(this.context)
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  clear(g) {
    for (const o of [...g.children]) {
      g.remove(o)
      o.geometry?.dispose()
      if (o.children?.length) this.clear(o)
    }
  }

  // ── state from the page ───────────────────────────────────
  setContext(group) {
    this.clear(this.context)
    if (group) this.context.add(group)
  }
  setFrame(frame) { this.frame = frame; this.build() }
  setSelection(joints, members) { this.sel = { joints: new Set(joints), members: new Set(members) }; this.build() }
  setTool(tool) { this.tool = tool; this.pending = null; this.drawCursor() }
  setPending(p) { this.pending = p; this.drawCursor() }
  setPlane(h, snap) {
    const moved = h !== this.planeH
    this.planeH = h; this.snap = snap
    if (moved) this.drawGrid()
  }

  // work plane: a 1 m grid at the plane height, bigger than the frame
  drawGrid() {
    this.clear(this.grid)
    const e = this.frame?.joints.length ? this.bounds() : null
    const size = Math.max(30, e ? Math.ceil(Math.max(e.getSize(new THREE.Vector3()).x, e.getSize(new THREE.Vector3()).z) / 10) * 10 + 20 : 30)
    const g = new THREE.GridHelper(size, size, '#9fb0c8', '#d3dbe6')
    g.position.y = this.planeH * M
    if (e) { const c = e.getCenter(new THREE.Vector3()); g.position.x = Math.round(c.x); g.position.z = Math.round(c.z) }
    this.grid.add(g)
  }

  bounds() {
    const b = new THREE.Box3()
    for (const j of this.frame.joints) b.expandByPoint(v3(j))
    return b
  }

  build() {
    const f = this.frame
    this.clear(this.group)
    if (!f) return
    for (const mesh of frameMeshes(f, (m, s) => (this.sel.members.has(m.id) ? this.mats.sel : this.mats[s.kind]))) this.group.add(mesh)
    const pts = (list, mat) => {
      if (!list.length) return
      const g = new THREE.BufferGeometry().setFromPoints(list.map(v3))
      const p = new THREE.Points(g, mat)
      p.renderOrder = 2
      this.group.add(p)
    }
    pts(f.joints.filter(j => !this.sel.joints.has(j.id)), this.jointMat)
    pts(f.joints.filter(j => this.sel.joints.has(j.id)), this.jointSelMat)
    // drop lines from raised joints of the selection to the plane, to read heights
    for (const j of f.joints.filter(q => this.sel.joints.has(q.id) && q.h !== this.planeH)) {
      const g = new THREE.BufferGeometry().setFromPoints([v3(j), v3({ ...j, h: this.planeH })])
      this.group.add(new THREE.Line(g, this.guideMat))
    }
    this.drawCursor()
  }

  // orange point under the pointer, and the member being drawn
  drawCursor() {
    this.clear(this.overlay)
    const p = this.hover
    if (p && this.tool !== 'select') {
      const g = new THREE.BufferGeometry().setFromPoints([v3(p)])
      const pt = new THREE.Points(g, this.cursorMat)
      pt.renderOrder = 3
      this.overlay.add(pt)
      if (p.h !== this.planeH) {
        const d = new THREE.BufferGeometry().setFromPoints([v3(p), v3({ ...p, h: this.planeH })])
        this.overlay.add(new THREE.Line(d, this.guideMat))
      }
    }
    const end = p || null
    const ends = this.tool === 'column' && p ? [p, { ...p, h: p.h + (this.colH || 3000) }]
      : this.pending && end ? [this.pending, end] : null
    if (ends) {
      const g = new THREE.BufferGeometry().setFromPoints(ends.map(v3))
      const line = new THREE.Line(g, this.lineMat)
      line.computeLineDistances()
      line.renderOrder = 3
      this.overlay.add(line)
    }
  }

  // ── camera ────────────────────────────────────────────────
  fit(dir = new THREE.Vector3(0.9, 0.65, 1.1)) {
    const has = this.frame?.joints.length
    const ctx = new THREE.Box3().setFromObject(this.context)
    const box = has ? this.bounds().union(ctx.isEmpty() ? this.bounds() : ctx) : !ctx.isEmpty() ? ctx : new THREE.Box3(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5))
    const c = box.getCenter(new THREE.Vector3())
    const r = Math.max(4, box.getSize(new THREE.Vector3()).length())
    this.controls.target.copy(c)
    this.camera.position.copy(c).add(dir.clone().normalize().multiplyScalar(r * 1.25))
    this.camera.up.set(0, 1, 0)
    this.controls.update()
    this.drawGrid()
  }
  view(kind) {
    const dirs = { '3d': new THREE.Vector3(0.9, 0.65, 1.1), plan: new THREE.Vector3(0, 1, 0.0001), front: new THREE.Vector3(0, 0.0001, 1), side: new THREE.Vector3(1, 0.0001, 0) }
    this.fit(dirs[kind] || dirs['3d'])
  }

  // ── pointer ───────────────────────────────────────────────
  ndc(e) {
    const r = this.renderer.domElement.getBoundingClientRect()
    return { v: new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), sx: e.clientX - r.left, sy: e.clientY - r.top, w: r.width, h: r.height }
  }

  // nearest joint on screen within JOINT_PX
  jointNear(e) {
    if (!this.frame) return null
    const { sx, sy, w, h } = this.ndc(e)
    let best = null, bd = JOINT_PX
    for (const j of this.frame.joints) {
      const p = v3(j).project(this.camera)
      if (p.z > 1) continue
      const d = Math.hypot((p.x + 1) / 2 * w - sx, (1 - p.y) / 2 * h - sy)
      if (d < bd) { bd = d; best = j }
    }
    return best
  }

  memberAt(e) {
    this.ray.setFromCamera(this.ndc(e).v, this.camera)
    const hit = this.ray.intersectObjects(this.group.children.filter(o => o.userData.member), false)[0]
    return hit ? hit.object.userData.member : null
  }

  // where the pointer meets a plane: horizontal at height h, or vertical through p facing the camera
  onPlane(e, h, vertical = null) {
    this.ray.setFromCamera(this.ndc(e).v, this.camera)
    let plane
    if (vertical) {
      const n = this.camera.getWorldDirection(new THREE.Vector3()); n.y = 0
      if (n.lengthSq() < 1e-6) n.set(0, 0, 1)
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), v3(vertical))
    } else plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -h * M)
    const out = new THREE.Vector3()
    return this.ray.ray.intersectPlane(plane, out) ? fromV(out) : null
  }

  snapV = v => (this.snap > 0 ? Math.round(v / this.snap) * this.snap : Math.round(v))

  // the point a click would place: a joint, or on the plane (snapped); Shift = straight up/down from the start
  pointFor(e) {
    const j = this.jointNear(e)
    if (j) return { x: j.x, y: j.y, h: j.h, joint: j.id }
    if (e.shiftKey && this.pending) {
      const p = this.onPlane(e, 0, this.pending)
      return p && { x: this.pending.x, y: this.pending.y, h: this.snapV(p.h) }
    }
    const p = this.onPlane(e, this.planeH)
    return p && { x: this.snapV(p.x), y: this.snapV(p.y), h: this.planeH }
  }

  onDown = e => {
    if (e.button !== 0) return
    this.down = { x: e.clientX, y: e.clientY }
    if (this.tool !== 'select' || e.ctrlKey || e.metaKey) return
    // press on a joint or member starts a drag; orbit stays off until the button is let go
    const j = this.jointNear(e)
    const m = j ? null : this.memberAt(e)
    if (!j && !m) return
    const target = j ? { kind: 'joint', id: j.id } : { kind: 'member', id: m }
    const ref = j || this.memberMid(m)
    this.drag = { target, ref, start: null, moved: false, delta: { x: 0, y: 0, h: 0 } }
    this.controls.enabled = false
  }

  memberMid(id) {
    const m = this.frame.members.find(x => x.id === id)
    const a = jointOf(this.frame, m.a), b = jointOf(this.frame, m.b)
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, h: (a.h + b.h) / 2 }
  }

  onMove = e => {
    if (this.drag) {
      const d = this.drag
      if (!d.moved && this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 4) return
      // Shift moves up and down, otherwise across the level of the grabbed point
      const vertical = e.shiftKey
      const p = this.onPlane(e, d.ref.h, vertical ? d.ref : null)
      if (!p) return
      if (!d.start || d.vertical !== vertical) { d.start = { ...p, ...{ base: d.delta } }; d.vertical = vertical }
      const delta = vertical
        ? { x: d.start.base.x, y: d.start.base.y, h: d.start.base.h + this.snapV(p.h - d.start.h) }
        : { x: d.start.base.x + this.snapV(p.x - d.start.x), y: d.start.base.y + this.snapV(p.y - d.start.y), h: d.start.base.h }
      if (!d.moved) { d.moved = true; this.cb.onDragStart?.(d.target) }
      if (delta.x !== d.delta.x || delta.y !== d.delta.y || delta.h !== d.delta.h) { d.delta = delta; this.cb.onDrag?.(delta) }
      return
    }
    if (this.tool === 'select') {
      const over = this.jointNear(e) || this.memberAt(e)
      this.renderer.domElement.style.cursor = over ? 'pointer' : ''
      return
    }
    this.renderer.domElement.style.cursor = 'crosshair'
    this.hover = this.pointFor(e)
    this.drawCursor()
    this.cb.onHover?.(this.hover)
  }

  onUp = e => {
    const down = this.down
    this.down = null
    if (this.drag) {
      const d = this.drag
      this.drag = null
      this.controls.enabled = true
      if (d.moved) { this.cb.onDragEnd?.(d.delta); return }
      this.cb.onPick?.(d.target, e)
      return
    }
    if (!down || e.target !== this.renderer.domElement || e.button !== 0) return
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return      // was an orbit
    if (this.tool === 'select') {
      const j = this.jointNear(e), m = j ? null : this.memberAt(e)
      this.cb.onPick?.(j ? { kind: 'joint', id: j.id } : m ? { kind: 'member', id: m } : null, e)
      return
    }
    const p = this.pointFor(e)
    if (p) this.cb.onPoint?.(p, e)
  }
}
