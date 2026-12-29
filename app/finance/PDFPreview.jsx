'use client'
import { useEffect, useState } from 'react'
import { Modal } from '../ui'

// Browser preview stays local, including for private receipts and draft invoices.
export default function PDFPreview({ file, close }) {
  const [url, setURL] = useState('')
  useEffect(() => {
    const src = URL.createObjectURL(file)
    setURL(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return <Modal title="PDF preview" onClose={close}>
    {url && <div className="stack">
      <iframe title={file.name} src={url} style={{ width: '100%', height: '55dvh', border: 0 }} />
      <a className="btn ghost" href={url} download={file.name}>Download PDF</a>
    </div>}
  </Modal>
}
