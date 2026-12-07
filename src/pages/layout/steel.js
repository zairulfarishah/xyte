// Steel I-sections (BS 4-1 universal beams and columns) for steel beams and columns.
// h = overall depth, b = flange width, tw = web, tf = flange, all mm; kg = mass per metre.
export const STEEL_SECTIONS = [
  { name: 'UB 203x133x25', h: 203.2, b: 133.2, tw: 5.7, tf: 7.8, kg: 25.1 },
  { name: 'UB 254x146x31', h: 251.4, b: 146.1, tw: 6.0, tf: 8.6, kg: 31.1 },
  { name: 'UB 305x165x40', h: 303.4, b: 165.0, tw: 6.0, tf: 10.2, kg: 40.3 },
  { name: 'UB 356x171x51', h: 355.0, b: 171.5, tw: 7.4, tf: 11.5, kg: 51.0 },
  { name: 'UB 406x178x60', h: 406.4, b: 177.9, tw: 7.9, tf: 12.8, kg: 60.1 },
  { name: 'UB 457x191x74', h: 457.0, b: 190.4, tw: 9.0, tf: 14.5, kg: 74.3 },
  { name: 'UB 533x210x92', h: 533.1, b: 209.3, tw: 10.1, tf: 15.6, kg: 92.1 },
  { name: 'UB 610x229x113', h: 607.6, b: 228.2, tw: 11.1, tf: 17.3, kg: 113.0 },
  { name: 'UC 152x152x23', h: 152.4, b: 152.2, tw: 5.8, tf: 6.8, kg: 23.0 },
  { name: 'UC 152x152x37', h: 161.8, b: 154.4, tw: 8.0, tf: 11.5, kg: 37.0 },
  { name: 'UC 203x203x46', h: 203.2, b: 203.6, tw: 7.2, tf: 11.0, kg: 46.1 },
  { name: 'UC 203x203x60', h: 209.6, b: 205.8, tw: 9.4, tf: 14.2, kg: 60.0 },
  { name: 'UC 254x254x73', h: 254.1, b: 254.6, tw: 8.6, tf: 14.2, kg: 73.1 },
  { name: 'UC 254x254x89', h: 260.3, b: 256.3, tw: 10.3, tf: 17.3, kg: 88.9 },
  { name: 'UC 305x305x97', h: 307.9, b: 305.3, tw: 9.9, tf: 15.4, kg: 96.9 },
  { name: 'UC 305x305x118', h: 314.5, b: 307.4, tw: 12.0, tf: 18.7, kg: 117.9 },
]

export const DEFAULT_STEEL = { column: 'UC 254x254x73', beam: 'UB 305x165x40' }

export const isSteel = it => it?.material === 'steel' && !!it.steel

export const findSection = name => STEEL_SECTIONS.find(s => s.name === name)

// Mass per metre of an I-section from its plates (steel 7850 kg/m³).
export const kgPerM = s => +((2 * s.b * s.tf + Math.max(0, s.h - 2 * s.tf) * s.tw) * 0.00785).toFixed(1)

// The fields that make a column or beam steel with section s (its box size follows the section).
export function steelFields(type, s) {
  const steel = { name: s.name, h: s.h, b: s.b, tw: s.tw, tf: s.tf, kg: s.kg ?? kgPerM(s) }
  return type === 'beam'
    ? { material: 'steel', steel, width: Math.round(s.b), depth: Math.round(s.h) }
    : { material: 'steel', steel, shape: 'rect', w: Math.round(s.b), d: Math.round(s.h) }
}

// Back to concrete, keeping the current box size.
export const concreteFields = () => ({ material: undefined, steel: undefined })

export const steelName = s => s.name || `I ${Math.round(s.h)}x${Math.round(s.b)}`

// I outline in local coordinates: flanges along x (width b), depth h along y, centred on 0,0.
export function iOutline({ h, b, tw, tf }) {
  const x = b / 2, y = h / 2, w = tw / 2, f = y - tf
  return [
    [-x, -y], [x, -y], [x, -f], [w, -f], [w, f], [x, f],
    [x, y], [-x, y], [-x, f], [-w, f], [-w, -f], [-x, -f],
  ]
}

// The I of a steel column on plan, turned by its rot (degrees clockwise).
export function columnI(c) {
  const r = (c.rot || 0) * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r)
  return iOutline(c.steel).map(([lx, ly]) => ({ x: c.x + lx * cs - ly * sn, y: c.y + lx * sn + ly * cs }))
}
