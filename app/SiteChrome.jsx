'use client'

import { useState } from 'react'

const links = [
  ['/product', 'Product'],
  ['/preview', 'iPhone & iPad'],
  ['/beta', 'Beta'],
  ['/support', 'Support'],
]

export default function SiteChrome({ children }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header className="site-header">
        <a className="brand" href="/" aria-label="Backpiece home">
          <img src="/brand/wordmark.svg" alt="Backpiece" width="180" height="42" />
        </a>
        <nav className="site-nav" aria-label="Primary">
          {links.map(([href, label]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
          <a className="btn primary" href="/beta">
            Request beta access
          </a>
        </nav>
        <button
          className="menu-btn"
          type="button"
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Close' : 'Menu'}
        </button>
      </header>
      {open && (
        <nav id="mobile-nav" className="mobile-nav" aria-label="Mobile">
          {links.map(([href, label]) => (
            <a key={href} href={href} onClick={() => setOpen(false)}>
              {label}
            </a>
          ))}
          <a className="btn primary" href="/beta" onClick={() => setOpen(false)}>
            Request beta access
          </a>
        </nav>
      )}
      <main id="content">{children}</main>
      <footer className="site-footer">
        <div>
          <img src="/brand/wordmark.svg" alt="" width="140" height="32" />
          <p>Tattoo network and studio workspace for collectors, artists, and studios.</p>
        </div>
        <nav aria-label="Footer">
          <a href="/product">Product</a>
          <a href="/preview">iPhone & iPad</a>
          <a href="/beta">Beta interest</a>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href="/support">Support</a>
          <a href="mailto:ryan@backpiece.app">ryan@backpiece.app</a>
        </nav>
        <p className="fine">© {new Date().getFullYear()} Backpiece. Operated by Ryan Sander.</p>
      </footer>
    </>
  )
}
