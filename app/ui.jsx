'use client'
import { useEffect, useRef, useState } from 'react'
import { BadgeCheck, ImagePlus, X, LoaderCircle, Check } from 'lucide-react'
import { prepareUpload } from './images.mjs'
import { apiBackedPath, isBundledClient, resolveApiUrl } from '../lib/client-api.mjs'
import { mobileAuthHeaders } from './mobile-auth.js'

import { AppContext, useApp } from './context.jsx'
export { AppContext, useApp }

function useAuthedMediaSrc(src) {
  const staticSrc = resolveApiUrl(src)
  const [blobUrl, setBlobUrl] = useState(staticSrc)
  useEffect(() => {
    if (!src || !isBundledClient() || !apiBackedPath(src)) {
      setBlobUrl(staticSrc)
      return
    }
    let objectUrl
    let cancelled = false
    ;(async () => {
      const headers = await mobileAuthHeaders()
      const response = await fetch(resolveApiUrl(src), {
        headers: { ...headers, 'X-Backpiece': '1', 'X-Backpiece-Client': 'mobile' },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      })
      if (cancelled || !response.ok) return
      objectUrl = URL.createObjectURL(await response.blob())
      setBlobUrl(objectUrl)
    })().catch(() => {})
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src, staticSrc])
  return blobUrl
}

export function BpImg({ src, alt = '', ...props }) {
  const url = useAuthedMediaSrc(src)
  if (!src) return null
  return <img src={url} alt={alt} {...props} />
}

export function mediaSrc(src) {
  return resolveApiUrl(src)
}

export function Avatar({ user, size = 40 }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.35 }}>
      {user?.avatar ? (
        <BpImg src={user.avatar} alt="" />
      ) : (
        user?.name
          ?.split(' ')
          .map((s) => s[0])
          .join('')
          .slice(0, 2)
      )}
    </span>
  )
}
export function Name({ user }) {
  return (
    <strong className="member-name">
      {user?.name}
      {user?.verified && <BadgeCheck size={15} fill="var(--ink)" color="var(--bg)" strokeWidth={2.4} />}
    </strong>
  )
}
export function Byline({ user, sub, size = 38 }) {
  const { go } = useApp()
  return (
    <button type="button" className="row byline" onClick={() => go('profile/' + user.id)}>
      <Avatar user={user} size={size} />
      <span>
        <Name user={user} />
        <small>{sub ?? (user.location || '@' + user.handle)}</small>
      </span>
    </button>
  )
}
export function Follow({ user }) {
  const { me, act } = useApp()
  if (user.id === me.id || user.unavailable) return null
  const following = user.followers.includes(me.id)
  return (
    <button
      type="button"
      className={'btn small ' + (following ? 'ghost' : '')}
      onClick={() => act('follow', { user: user.id })}
    >
      {following && <Check size={14} />}
      {following ? 'Following' : 'Follow'}
    </button>
  )
}
export function Modal({ title, onClose, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = overflow
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={onClose}
      aria-label={typeof title === 'string' ? title : 'Backpiece menu'}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div>
        <header className="between">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={21} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Upload({ value, onChange, label = 'Add a photo', purpose, onBusy }) {
  const { act, me } = useApp()
  const [loading, set] = useState(false)
  const [error, setError] = useState('')
  async function upload(file) {
    if (!file) return
    setError('')
    set(true)
    onBusy?.(true)
    try {
      const data = new FormData()
      const image = await prepareUpload(file, purpose === 'artwork')
      data.append('file', image, `image.${image.type.slice(6)}`)
      data.append('actor', me.id)
      if (purpose) data.append('purpose', purpose)
      const result = await act('upload', data, setError)
      if (result) onChange(result.src)
    } catch (e) {
      setError(e.message || 'Could not read this image. Try a smaller JPEG or PNG.')
    } finally {
      set(false)
      onBusy?.(false)
    }
  }
  return <>
    <div className={'upload ' + (value ? 'filled' : '')}>
      <label>
        {value && <BpImg src={value} alt={label} />}
        <span className="row">
          {loading ? <LoaderCircle className="spin" /> : <ImagePlus size={21} />}
          {loading ? 'Uploading…' : label}
        </span>
        <input
          type="file"
          disabled={loading}
          accept="image/*"
          onChange={(e) => {
            upload(e.target.files[0])
            e.target.value = ''
          }}
        />
      </label>
      {value && (
        <button className="icon-btn" type="button" disabled={loading} aria-label="Remove photo" onClick={() => onChange('')}>
          <X size={18} />
        </button>
      )}
    </div>
    {purpose === 'artwork' && <small>
      Choose Photos, camera or Files. From Procreate, share a PNG or JPEG (up to 25 MB).
      Images may be resized to fit 4096 px and 3 MB. Keep your original layers.
    </small>}
    {error && <p className="error" role="alert">{error}</p>}
  </>
}
export function Tabs({ options, value, onChange }) {
  const selected = useRef(null)
  useEffect(() => {
    const button = selected.current
    if (!button) return
    const strip = button.parentElement
    const reveal = () => {
      if (strip.scrollWidth <= strip.clientWidth) return
      const item = button.getBoundingClientRect()
      const bounds = strip.getBoundingClientRect()
      if (item.left < bounds.left || item.right > bounds.right)
        strip.scrollLeft += item.left - bounds.left - (bounds.width - item.width) / 2
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [value])
  return (
    <div className="tabs">
      {options.map((opt) => (
        <button key={opt} type="button" ref={opt === value ? selected : null} onClick={() => onChange(opt)} aria-pressed={opt === value}>
          {opt}
        </button>
      ))}
    </div>
  )
}
export function Empty({ title, children }) {
  return (
    <div className="empty stack">
      <h2>{title}</h2>
      {children}
    </div>
  )
}
export function relative(date) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000))
  return minutes < 1
    ? 'Just now'
    : minutes < 60
      ? minutes + 'm'
      : minutes < 1440
        ? Math.floor(minutes / 60) + 'h'
        : Math.floor(minutes / 1440) + 'd'
}
