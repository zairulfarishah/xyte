import { toBlob } from 'html-to-image'

// Fonts used by the site brief poster (components/SitePoster.jsx)
export const POSTER_FONTS_URL = 'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Space+Grotesk:wght@500;700&display=swap'

// Web fonts inlined as data URLs so the saved picture uses them (Google's CSS can't be read cross-origin)
let fontCss = null
async function posterFontCss() {
  if (fontCss) return fontCss
  try {
    let css = await (await fetch(POSTER_FONTS_URL)).text()
    const urls = [...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map(m => m[1]))]
    for (const u of urls) {
      const blob = await (await fetch(u)).blob()
      const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob) })
      css = css.split(u).join(data)
    }
    fontCss = css
  } catch {
    fontCss = '' // falls back to system fonts rather than failing
  }
  return fontCss
}

// The poster as a PNG, 2x for a sharp picture in WhatsApp
export async function posterPng(node) {
  await document.fonts?.ready
  const fontEmbedCSS = await posterFontCss()
  return toBlob(node, { pixelRatio: 2, cacheBust: true, fontEmbedCSS, backgroundColor: '#e9e6e1' })
}
