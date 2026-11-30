// Phone photos are often several MB; scale down to a JPEG so uploads are quick and
// every page that shows them later loads faster. Anything that isn't a still
// image (PDFs, GIFs, documents) or is already small comes back unchanged.
export async function shrinkPhoto(file, maxSide = 1600) {
  if (!file?.type?.startsWith('image/') || file.type === 'image/gif' || file.size < 400 * 1024) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.82))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

// Burn a date-time stamp into the bottom-right corner (timestamp-camera style) and
// scale down to a JPEG. `when` defaults to the file's time, which for a photo just
// taken with the camera is the moment it was taken. Non-images come back unchanged.
export async function stampPhoto(file, when = new Date(file?.lastModified || Date.now()), maxSide = 1600) {
  if (!file?.type?.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()

    const p = n => String(n).padStart(2, '0')
    const text = `${p(when.getDate())}/${p(when.getMonth() + 1)}/${when.getFullYear()} ${p(when.getHours())}:${p(when.getMinutes())}`
    const size = Math.max(16, Math.round(Math.min(canvas.width, canvas.height) * 0.045))
    const pad = Math.round(size * 0.6)
    ctx.font = `bold ${size}px Arial, sans-serif`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'bottom'
    ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(3, size / 6)
    ctx.strokeStyle = 'rgba(0,0,0,.75)'
    ctx.strokeText(text, canvas.width - pad, canvas.height - pad)
    ctx.fillStyle = '#ffb020'
    ctx.fillText(text, canvas.width - pad, canvas.height - pad)

    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85))
    if (!blob) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}
