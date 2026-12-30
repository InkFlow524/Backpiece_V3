import { calendarEvent, calendarFile } from '../lib/scheduling/export.mjs'
import { isBundledClient, publicWebOrigin } from '../lib/client-api.mjs'
import { normalizePublicOrigin } from '../lib/share-url.mjs'

// WKScriptMessageHandlerWithReply is installed by the app. Don't infer support
// from the user agent, and never retry a cancelled/failed sheet as a download.
export function hasBridge() {
  return typeof globalThis.window?.webkit?.messageHandlers?.backpiece?.postMessage === 'function'
}

async function send(message) {
  const reply = await window.webkit.messageHandlers.backpiece.postMessage(message)
  if (reply?.ok === false && reply.cancelled === true) throw new DOMException('Cancelled', 'AbortError')
  if (reply?.ok !== true) throw Error('Could not complete this action. Please try again.')
}

function sendFile(action, file) {
  if (file.size > 32 * 1024 * 1024) throw Error('This file exceeds the app’s 32 MiB limit. Try a smaller file or use the web version.')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    reader.readAsDataURL(file)
  }).then(base64 => send({ action, name: file.name, base64 }))
}

export async function exportFile(file) {
  if (hasBridge()) return sendFile('exportFile', file)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

export async function previewPDF(file, showInBrowser) {
  if (hasBridge()) return sendFile('previewPDF', file)
  showInBrowser(file)
}

export async function shareLink(title, url) {
  const link = new URL(url)
  const allowed = normalizePublicOrigin(isBundledClient() ? publicWebOrigin() : location.origin)
  if (normalizePublicOrigin(link.origin) !== allowed || link.username || link.password || !/^https?:$/.test(link.protocol))
    throw Error('Only Backpiece links can be shared.')
  if (hasBridge()) return send({ action: 'share', text: title, url })
  if (navigator.share) return navigator.share({ title, url })
  await navigator.clipboard.writeText(url)
  return 'copied'
}

export async function shareImage(file) {
  if (hasBridge()) return sendFile('share', file)
  const payload = { files: [file] }
  if (!navigator.canShare?.(payload)) throw Error('Use Save PNG to share this image from Files.')
  await navigator.share(payload)
}

export function exportCalendar(items) {
  return exportFile(new File([calendarFile(items)], 'backpiece.ics', { type: 'text/calendar;charset=utf-8' }))
}

export async function addToCalendar(item) {
  if (item.status !== 'scheduled') throw Error('Only scheduled visits can be added.')
  if (hasBridge()) return send({ action: 'calendar', ...calendarEvent(item) })
  return exportCalendar([item])
}
