// Reads the stockcard Excel (PRODUCT ID · DESCRIPTION · SERIAL NO. · CONDITION · CATEGORY ·
// REMARKS · LOCATION · UNIT · QTY · REORDER QTY · COST) into rows for ImportStock.
import { categories, nextTag } from './invModel'

const HEADERS = {
  code: ['PRODUCT ID', 'PRODUCT CODE', 'ITEM CODE', 'CODE', 'TAG'],
  name: ['DESCRIPTION', 'ITEM', 'NAME', 'ITEM NAME'],
  serial: ['SERIAL NO.', 'SERIAL NO', 'SERIAL NUMBER', 'SERIAL', 'S/N'],
  condition: ['CONDITION'],
  category: ['CATEGORY'],
  remarks: ['REMARKS', 'REMARK', 'NOTES'],
  location: ['LOCATION', 'STORAGE', 'LOCATION IN STORE'],
  unit: ['UNIT', 'UOM'],
  qty: ['QTY', 'QUANTITY'],
  reorder: ['REORDER QTY', 'REORDER LEVEL', 'MIN QTY'],
  cost: ['COST', 'UNIT COST', 'PRICE'],
}

const cellText = v => {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result)
    if (v.richText) return v.richText.map(r => r.text).join('')
    if (v.text) return String(v.text)
    if ('formula' in v) return ''
    return ''
  }
  return String(v).trim()
}
const numOr = (v, d = null) => { const n = Number(String(v).replace(/[^\d.-]/g, '')); return v === '' || Number.isNaN(n) ? d : n }

// One of your own categories that matches the row: by name (ignoring case), else by the Product ID
// code you set on a category (X-CF-… → the category with code CF). No match → blank, pick before import.
export function sheetCategory({ code, category }) {
  const list = categories()
  const typed = category.trim().toLowerCase()
  const byName = typed && list.find(c => c.name.toLowerCase() === typed)
  if (byName) return byName.name
  const seg = code.toUpperCase().split('-')[1]
  return list.find(c => c.code && c.code === seg)?.name || ''
}

// Best guess of equipment (tracked one by one) vs stock (counted), from the code and the category
export function guessKind({ code, name = '', category, remarks, qty, serial }) {
  const c = code.toUpperCase()
  const cat = category.toLowerCase()
  const many = (qty ?? 1) > 1
  if (/^X-OF-/.test(c) || cat.includes('office')) {
    return /laptop|tablet|ipad|phone|printer|monitor|computer|(^|[^a-z])pc([^a-z]|$)/i.test(name) ? 'item' : 'stock'
  }
  if (/^X-(CF|SP|AC)-/.test(c) || /marking|spare|accessor|consum/.test(cat) || /marking/i.test(remarks)) return 'stock'
  if (cat === 'ppe' || /glove|glasses|glassess|helmet|vest|boot|mask|earplug/i.test(`${remarks} ${name}`)) return 'stock'
  if (/^X-SF-/.test(c) || cat.includes('safety')) return many ? 'stock' : 'item'
  if (/^X-TL-/.test(c) || cat.includes('tool')) return many && !serial ? 'stock' : 'item'
  if (/^X-EQ-/.test(c) || cat.includes('scan') || cat.includes('equipment')) return 'item'
  return many ? 'stock' : 'item'
}

export async function parseStockcard(file) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const out = []
  const seen = []
  for (const ws of wb.worksheets) {
    if (ws.state && ws.state !== 'visible') continue
    let cols = null
    ws.eachRow((row) => {
      const vals = row.values.map(cellText)
      if (!cols) {
        const upper = vals.map(v => v.toUpperCase())
        const find = names => upper.findIndex(v => names.includes(v))
        if (find(HEADERS.code) >= 0 && find(HEADERS.name) >= 0) cols = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, find(names)]))
        return
      }
      const get = k => (cols[k] >= 0 ? vals[cols[k]] || '' : '')
      let code = get('code').toUpperCase()
      const name = get('name')
      if (!code || !name) return
      // The same code twice in the sheet: give the second one the next free number
      let renamed = ''
      if (seen.includes(code)) {
        renamed = code
        code = nextTag(seen, code.replace(/-\d+$/, ''))
      }
      seen.push(code)
      const qtyRaw = get('qty')
      const r = {
        code, name, serial: get('serial'), condition: get('condition'), category: get('category'), remarks: get('remarks'),
        location: get('location'), unit: get('unit'), qty: numOr(qtyRaw), reorder: numOr(get('reorder')), cost: numOr(get('cost')),
      }
      out.push({ ...r, renamed, kind: guessKind(r), cat: sheetCategory(r) })
    })
  }
  return out
}
