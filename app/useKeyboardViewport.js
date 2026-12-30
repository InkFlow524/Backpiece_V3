import { useEffect } from 'react'

// WebKit pans its visual viewport over the layout viewport when editing.
// Track both edges: a keyboard can move a fixed header as well as the dock.
export default function useKeyboardViewport() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    let frame
    function sync() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const field = document.activeElement
        const editing = field?.matches('input, textarea, select, [contenteditable="true"]')
        // Never reposition UI during a pinch or browser toolbar animation.
        const keyboard = editing && viewport.scale === 1 && innerHeight - viewport.height > 100
        const top = keyboard ? Math.max(0, viewport.offsetTop) : 0
        const bottom = keyboard ? Math.max(0, innerHeight - viewport.height - top) : 0
        root.style.setProperty('--keyboard-inset', `${bottom}px`)
        root.style.setProperty('--keyboard-top', `${top}px`)
        root.toggleAttribute('data-keyboard', keyboard)
        root.toggleAttribute('data-short-keyboard', keyboard && viewport.height < 325)
        if (!keyboard || field.closest('.thread')) return

        const rect = field.getBoundingClientRect()
        const dialog = field.closest('dialog')
        const bar = dialog ? dialog.querySelector('header') : document.querySelector('.bar')
        const upper = Math.max(top, bar?.getBoundingClientRect().bottom || 0)
        const lower = dialog
          ? dialog.getBoundingClientRect().bottom
          : Math.min(top + viewport.height, document.querySelector('.bottom')?.getBoundingClientRect().top || Infinity)
        if (rect.top < upper || rect.bottom > lower) {
          const target = upper + Math.max(0, (lower - upper - rect.height) / 2)
          const delta = rect.top - target
          if (Math.abs(delta) > 1) (dialog || window).scrollBy(0, delta)
        }
      })
    }
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      document.removeEventListener('focusin', sync)
      document.removeEventListener('focusout', sync)
      root.style.removeProperty('--keyboard-inset')
      root.style.removeProperty('--keyboard-top')
      root.removeAttribute('data-keyboard')
      root.removeAttribute('data-short-keyboard')
    }
  }, [])
}
