'use client'
import { useState } from 'react'
import { useApp } from '../ui'

export const stageName = {
  revision: 'Design',
  progress: 'In progress',
  work: 'Finished',
  healed: 'Healed',
}

export function useCommunityAction() {
  const { act } = useApp()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(type, data) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      return await act('community.' + type, data, setError)
    } finally {
      setBusy(false)
    }
  }
  return { save, busy, error: error && <p className="error" role="alert">{error}</p> }
}
