'use client'

import { useEffect, useState } from 'react'

export default function BetaForm() {
  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('sent') === '1') {
      setStatus('sent')
      setMessage('Thank you. We received your beta interest and will follow up by email.')
    } else if (params.get('error') === '1') {
      setStatus('error')
      setMessage('Could not save your request. Email ryan@backpiece.app instead.')
    }
  }, [])

  async function onSubmit(event) {
    event.preventDefault()
    setStatus('sending')
    setMessage('')
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    try {
      const response = await fetch('/api/beta', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      })
      const result = await response.json()
      if (!response.ok) {
        setStatus('error')
        setMessage(result.error || 'Could not save your request. Email ryan@backpiece.app instead.')
        return
      }
      setStatus('sent')
      setMessage('Thank you. We received your beta interest and will follow up by email.')
      form.reset()
    } catch {
      setStatus('error')
      setMessage('Could not save your request. Email ryan@backpiece.app instead.')
    }
  }

  return (
    <form className="form" method="post" action="/api/beta" onSubmit={onSubmit}>
      <label className="hp" aria-hidden="true">
        Company
        <input name="company" tabIndex={-1} autoComplete="off" />
      </label>
      <label>
        Name
        <input name="name" required maxLength={80} autoComplete="name" />
      </label>
      <label>
        Email
        <input name="email" type="email" required maxLength={120} autoComplete="email" />
      </label>
      <label>
        I am a
        <select name="role" required defaultValue="collector">
          <option value="collector">Collector</option>
          <option value="artist">Artist</option>
          <option value="studio">Studio</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label>
        Devices
        <select name="devices" required defaultValue="iphone">
          <option value="iphone">iPhone</option>
          <option value="ipad">iPad</option>
          <option value="both">iPhone and iPad</option>
          <option value="web">Web only</option>
        </select>
      </label>
      <label>
        Note
        <textarea name="note" maxLength={1000} placeholder="Studio name, city, or what you want to try." />
      </label>
      <p>
        By sending this form you agree that Backpiece may store these details to contact you about
        the beta. Read the <a href="/privacy">privacy policy</a>.
      </p>
      <button className="btn primary" type="submit" disabled={status === 'sending'}>
        {status === 'sending' ? 'Sending…' : 'Send beta interest'}
      </button>
      {message && (
        <p className={status === 'error' ? 'notice error' : 'notice'} role="status">
          {message}
        </p>
      )}
    </form>
  )
}
