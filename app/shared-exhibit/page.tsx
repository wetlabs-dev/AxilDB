'use client'
import { useState } from 'react'
export default function Exhibit() {
  const [message, set] = useState('')
  async function download() {
    set('Preparing PDF…')
    try {
      const response = await fetch('/shared-exhibit/download', {
        method: 'POST',
        credentials: 'omit',
        headers: { Authorization: 'Bearer ' + location.hash.slice(1) },
      })
      if (!response.ok) throw Error()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await response.blob())
      link.download = 'exhibit.pdf'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      set('Download requested.')
    } catch {
      set('This link is unavailable or has expired.')
    }
  }
  return (
    <main className="mx-auto max-w-xl space-y-5 p-6">
      <h1 className="text-2xl font-bold">Botanical exhibit</h1>
      <p>
        Keep this temporary link private. It provides access to a botanical name
        list.
      </p>
      <button className="rounded border p-3" onClick={download}>
        Download PDF
      </button>
      <p role="status">{message}</p>
    </main>
  )
}
