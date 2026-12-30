import { isBundledClient, resolveApiUrl } from '../lib/client-api.mjs'
import { mobileAuthHeaders } from './mobile-auth.js'

const uploadLimit = 3_200_000 // leave room for the form in the 3.3 MB API request
const formats = /^image\/(jpeg|png|webp|avif|heic|heif)$/
const unsupported = 'Choose a JPEG, PNG or WebP image. In Procreate, use Share → PNG first.'

// WebKit can decode HEIC via <img> even where createImageBitmap rejects it.
// Object URLs avoid making another full-sized copy of the original as base64.
async function withImage(blob, process) {
  const url = URL.createObjectURL(blob)
  const image = new Image()
  const canvas = document.createElement('canvas')
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(Error(/^image\/hei/.test(blob.type)
        ? 'This browser cannot read HEIC. Export as JPEG or PNG from Photos or Files first.'
        : unsupported))
      image.src = url
    })
    const width = image.naturalWidth, height = image.naturalHeight
    if (!width || !height) throw Error(unsupported)
    function draw(ratio) {
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw Error('Not enough memory. Try a smaller image.')
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    }
    function encode(type, quality) {
      return new Promise((resolve, reject) => canvas.toBlob(
        result => result ? resolve(result) : reject(Error('Could not process this image. Try a smaller copy.')),
        type, quality,
      ))
    }
    return await process({ width, height, draw, encode })
  } finally {
    canvas.width = canvas.height = 0
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

export async function prepareUpload(file, artwork) {
  if (file.size > 25_000_000) throw Error('Choose an image up to 25 MB. Export a smaller copy first.')
  // Files providers sometimes omit the MIME type.
  if (!file.type) {
    const ext = file.name.split('.').pop().toLowerCase()
    file = file.slice(0, file.size, `image/${ext === 'jpg' ? 'jpeg' : ext}`)
  }
  if (!formats.test(file.type)) throw Error(unsupported)
  return withImage(file, async ({ width, height, draw, encode }) => {
    const heic = /^image\/hei/.test(file.type)
    const photo = heic || file.type === 'image/jpeg'
    const edge = Math.max(width, height)
    // Skip the canvas round-trip for artwork that already fits. Sharp rotates,
    // strips metadata and re-encodes every upload, including these originals.
    if (!heic && file.size <= uploadLimit && edge <= 4096) return file
    // Bound the working canvas for camera images. Keep transparent formats
    // transparent, including on Safari where WebP encoding falls back to PNG.
    let ratio = Math.min(1, (artwork ? (photo ? 3072 : 4096) : 2000) / edge)
    for (let attempt = 0; attempt < 5; attempt++) {
      draw(ratio)
      let result = await encode(photo ? 'image/jpeg' : 'image/png', 0.94)
      if (result.size <= uploadLimit) return result
      result = await encode(photo ? 'image/jpeg' : 'image/webp', photo ? 0.84 : 0.95)
      if (result.size <= uploadLimit) return result
      ratio *= Math.min(0.85, Math.sqrt(uploadLimit / result.size) * 0.9)
    }
    throw Error('Could not fit this image within the 3.2 MB upload limit. Export a smaller copy.')
  })
}

export async function artworkPNG(src) {
  // Recheck access at export time. No private URL, credentials, or cookies
  // leave the browser; only the pixels of the selected image are shared.
  const href = resolveApiUrl(src)
  const url = new URL(href, isBundledClient() ? href : location.origin)
  const local = !isBundledClient() && url.origin === location.origin
  const bundled = isBundledClient() && /^\/(api\/media|art|flash)\/[^/]+$/.test(new URL(href).pathname)
  if ((!local && !bundled) || !/^\/(api\/media|art|flash)\/[^/]+$/.test(url.pathname))
    throw Error('Not a Backpiece image.')
  const response = await fetch(url, {
    mode: isBundledClient() ? 'cors' : 'same-origin',
    credentials: isBundledClient() ? 'omit' : 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'X-Backpiece': '1', ...(await mobileAuthHeaders()), ...(isBundledClient() ? { 'X-Backpiece-Client': 'mobile' } : {}) },
  })
  if (!response.ok || !formats.test(response.headers.get('Content-Type'))) throw Error('Image unavailable. Refresh and try again.')
  return withImage(await response.blob(), async ({ draw, encode }) => {
    draw(1)
    return new File([await encode('image/png')], 'Backpiece-artwork.png', { type: 'image/png' })
  })
}
