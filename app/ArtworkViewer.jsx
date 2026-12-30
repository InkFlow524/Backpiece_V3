'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { resolveApiUrl } from '../lib/client-api.mjs'
import { Modal } from './ui'

export default function ArtworkViewer({ title, alt, images, photo = 0, onPhoto, onClose }) {
  const [zoom, setZoom] = useState(false)
  const stage = useRef(null)
  const start = useRef(null)
  const multiple = images.length > 1
  function step(offset) {
    setZoom(false)
    onPhoto((photo + images.length + offset) % images.length)
  }
  useLayoutEffect(() => {
    const el = stage.current
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
  }, [zoom, photo])

  return (
    <Modal title={title} onClose={onClose}>
      <div
        className="art-stage"
        ref={stage}
        onTouchStart={(e) => {
          start.current = multiple && !zoom && e.touches.length === 1 ? e.touches[0] : null
        }}
        onTouchEnd={(e) => {
          if (!start.current || window.visualViewport?.scale > 1) return
          const end = e.changedTouches[0]
          const dx = end.clientX - start.current.clientX
          const dy = end.clientY - start.current.clientY
          start.current = null
          if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 2)) step(dx < 0 ? 1 : -1)
        }}
      >
        <img className={zoom ? 'magnified' : ''} alt={alt || title} src={resolveApiUrl(images[photo])} />
      </div>
      <div className="art-controls row">
        {multiple && (
          <>
            <button className="icon-btn" aria-label="Previous photo" onClick={() => step(-1)}>
              <ChevronLeft />
            </button>
            <span aria-live="polite">{photo + 1} / {images.length}</span>
            <button className="icon-btn" aria-label="Next photo" onClick={() => step(1)}>
              <ChevronRight />
            </button>
          </>
        )}
        <button className="btn" onClick={() => setZoom(!zoom)}>
          {zoom ? <ZoomOut size={19} /> : <ZoomIn size={19} />}
          {zoom ? 'Fit' : 'Zoom'}
        </button>
      </div>
    </Modal>
  )
}

export function Attachment({ src, title = 'Message attachment', onLoad }) {
  const [open, set] = useState(false)
  return (
    <>
      <button type="button" onClick={() => set(true)} aria-label={`Expand ${title}`}>
        <img src={resolveApiUrl(src)} alt={title} onLoad={onLoad} />
      </button>
      {open && <ArtworkViewer title={title} images={[src]} onClose={() => set(false)} />}
    </>
  )
}
