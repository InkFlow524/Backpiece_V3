'use client'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { BadgeCheck, ImagePlus, X, LoaderCircle, Check } from 'lucide-react'

export const AppContext = createContext(null)
export const useApp = () => useContext(AppContext)
export function Avatar({ user, size = 40 }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.35 }}>
      {user?.avatar ? (
        <img src={user.avatar} alt="" />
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
async function scale(file) {
  if (file.size > 25000000) throw Error('Choose a photo under 25 MB.')
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1, 1950 / Math.max(bitmap.width, bitmap.height))
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('Unsupported photo.'))), 'image/jpeg', 0.9),
  )
}
export function Upload({ value, onChange, label = 'Add a photo', purpose, onBusy }) {
  const { act, toast, me } = useApp()
  const [loading, set] = useState(false)
  async function upload(file) {
    if (!file) return
    set(true)
    onBusy?.(true)
    try {
      const data = new FormData()
      data.append('file', await scale(file), 'image.jpg')
      data.append('actor', me.id)
      if (purpose === 'receipt') data.append('purpose', purpose)
      const result = await act('upload', data)
      if (result) onChange(result.src)
    } catch (e) {
      toast(e.name === 'InvalidStateError' ? 'Choose a JPEG, PNG or WebP image.' : e.message)
    } finally {
      set(false)
      onBusy?.(false)
    }
  }
  return (
    <div className={'upload ' + (value ? 'filled' : '')}>
      <label>
        {value && <img src={value} alt={label} />}
        <span className="row">
          {loading ? <LoaderCircle className="spin" /> : <ImagePlus size={21} />}
          {loading ? 'Uploading…' : label}
        </span>
        <input
          type="file"
          disabled={loading}
          accept="image/jpeg,image/png,image/webp,image/avif,image/heic"
          onChange={(e) => {
            upload(e.target.files[0])
            e.target.value = ''
          }}
        />
      </label>
      {value && (
        <button className="icon-btn" type="button" aria-label="Remove photo" onClick={() => onChange('')}>
          <X size={18} />
        </button>
      )}
    </div>
  )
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
