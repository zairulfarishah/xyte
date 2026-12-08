import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Box, Eye, Layers, Maximize, MoveHorizontal, Square } from 'lucide-react'
import { makeMaterials, build, view, clear } from './scene3d'

// 3D view of the plan, built from the 2D data every time it changes.
// The scene itself is built in scene3d.js.

export default function View3D({ plan }) {
  const boxRef = useRef(null)
  const ctx = useRef(null)
  const fittedRef = useRef(false)
  const [only, setOnly] = useState(false)       // true = just the level being edited
  const [xray, setXray] = useState(false)       // see-through walls

  // ── one renderer for the life of the view ──────────────────
  useEffect(() => {
    const el = boxRef.current
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor('#f1f5f9')
    el.appendChild(renderer.domElement)
    renderer.domElement.style.display = 'block'

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000)
    camera.position.set(30, 25, 30)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.screenSpacePanning = true
    controls.maxPolarAngle = Math.PI * 0.499

    scene.add(new THREE.HemisphereLight('#ffffff', '#94a3b8', 1.6))
    const sun = new THREE.DirectionalLight('#ffffff', 1.4)
    sun.position.set(40, 80, 25)
    scene.add(sun)

    const group = new THREE.Group()
    scene.add(group)
    const helpers = new THREE.Group()
    scene.add(helpers)

    const render = () => renderer.render(scene, camera)
    controls.addEventListener('change', render)

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      render()
    })
    ro.observe(el)

    ctx.current = { renderer, scene, camera, controls, group, helpers, render, mats: makeMaterials() }
    return () => {
      ro.disconnect()
      controls.dispose()
      clear(group); clear(helpers)
      Object.values(ctx.current.mats).forEach(m => m.dispose())
      renderer.dispose()
      renderer.domElement.remove()
      ctx.current = null
    }
  }, [])

  // ── rebuild the model when the plan or options change ──────
  useEffect(() => {
    const c = ctx.current
    if (!c) return
    for (const m of [c.mats.wall, c.mats.rcwall]) {
      m.transparent = xray
      m.opacity = xray ? 0.25 : 1
      m.depthWrite = !xray
      m.needsUpdate = true
    }
    build(c, plan, only)
    if (!fittedRef.current) { fittedRef.current = true; view(c, 'iso') } else c.render()
  }, [plan, only, xray])

  const go = v => ctx.current && view(ctx.current, v)
  const shot = () => {
    const c = ctx.current
    if (!c) return
    c.render()
    const a = document.createElement('a')
    a.href = c.renderer.domElement.toDataURL('image/png')
    a.download = `${plan.name || 'layout'} 3D.png`
    a.click()
  }

  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <div ref={boxRef} style={{ position: 'absolute', inset: 0 }} />
      <div style={S.bar}>
        <button style={S.btn} onClick={() => go('iso')} title="3D view"><Box size={14} /> 3D</button>
        <button style={S.btn} onClick={() => go('top')} title="Look down"><Square size={14} /> Top</button>
        <button style={S.btn} onClick={() => go('front')} title="Look from the front (bottom of the plan)"><MoveHorizontal size={14} /> Front</button>
        <button style={S.btn} onClick={() => go('fit')} title="Zoom to fit"><Maximize size={14} /> Fit</button>
        <span style={S.sep} />
        <button style={{ ...S.btn, ...(only ? S.on : null) }} onClick={() => setOnly(v => !v)} title="Show only the level you are editing">
          <Layers size={14} /> {only ? 'This level' : 'All levels'}
        </button>
        <button style={{ ...S.btn, ...(xray ? S.on : null) }} onClick={() => setXray(v => !v)} title="See-through walls">
          <Eye size={14} /> See-through
        </button>
        <button style={S.btn} onClick={shot} title="Download this view as a picture">Save image</button>
      </div>
      <div style={S.hint}>Drag to turn · Right-drag to move · Scroll to zoom</div>
    </div>
  )
}

const S = {
  bar: { position: 'absolute', top: '10px', left: '10px', right: '10px', display: 'flex', gap: '6px', flexWrap: 'wrap', pointerEvents: 'none' },
  btn: { pointerEvents: 'auto', display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 10px', fontSize: '12.5px', fontWeight: 600, borderRadius: '7px',
    border: '1px solid #cbd5e1', background: 'rgba(255,255,255,.95)', color: '#334155', cursor: 'pointer', whiteSpace: 'nowrap' },
  on: { background: '#eff6ff', border: '1px solid #2563eb', color: '#1d4ed8' },
  sep: { width: '1px', background: '#cbd5e1', margin: '2px 2px' },
  hint: { position: 'absolute', left: '10px', bottom: '10px', padding: '6px 10px', fontSize: '12.5px', color: '#334155',
    background: 'rgba(255,255,255,.92)', border: '1px solid #e2e8f0', borderRadius: '8px', pointerEvents: 'none' },
}
