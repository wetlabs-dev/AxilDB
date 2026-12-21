'use client'

import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'

export function WishlistSelectionControls({
  exportQuery,
  canAcquire,
}: {
  exportQuery: string
  canAcquire: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const boxes = () =>
    Array.from(root.current?.closest('form')?.querySelectorAll<HTMLInputElement>('input[name="definition"]') || [])
  function update() {
    setSelected(
      boxes()
        .filter((box) => box.checked)
        .map((box) => box.value)
    )
    setMessage('')
  }
  useEffect(() => {
    const form = root.current?.closest('form')
    update()
    form?.addEventListener('change', update)
    return () => form?.removeEventListener('change', update)
  }, [])
  function selectAll(checked: boolean) {
    boxes().forEach((box) => {
      box.checked = checked
    })
    update()
  }
  async function download(mode: string) {
    const query = new URLSearchParams(exportQuery)
    if (selected.length) {
      query.set('scope', 'selected')
      for (const id of selected) query.append('definition', id)
    }
    const format = mode === 'csv' ? 'csv' : 'pdf'
    query.set('format', format)
    if (format === 'pdf') query.set('layout', mode)
    setPending(true)
    setMessage('Preparing download…')
    try {
      const response = await fetch('/api/exports/wishlist?' + query)
      if (!response.ok || !response.headers.get('content-type')?.includes(format)) {
        const data = await response.json().catch(() => null)
        setMessage(data?.error || 'Export failed. Refresh the list and try again.')
        return
      }
      const url = URL.createObjectURL(await response.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = query.get('collection') + '-wishlist.' + format
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
      setMessage(format.toUpperCase() + ' prepared.')
    } catch {
      setMessage('Download unavailable. Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }
  const count = selected.length
  return (
    <div ref={root} className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        {count > 0 && <strong role="status">{count} selected</strong>}
        <button
          type="button"
          onClick={() => selectAll(true)}
          className="min-h-10 font-medium underline underline-offset-4"
        >
          Select all visible
        </button>
        {count > 0 && (
          <>
            <button
              type="button"
              onClick={() => selectAll(false)}
              className="min-h-10 underline underline-offset-4"
            >
              Clear selection
            </button>
            {canAcquire &&
              (count <= 50 ? (
                <button className="ax-action rounded-lg px-3 py-2 font-semibold">Acquire selected</button>
              ) : (
                <span>Acquire up to 50 plants at a time.</span>
              ))}
          </>
        )}
      </div>
      <details>
        <summary className="cursor-pointer rounded-lg border px-3 py-2 font-semibold">
          <Download className="mx-1 inline-block h-4 w-4" aria-hidden /> Export {count ? 'selected' : 'results'}
        </summary>
        <div className="mt-1 flex flex-wrap gap-1">
          {['catalog', 'checklist', 'csv'].map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={pending}
              onClick={() => download(mode)}
              className="min-h-10 rounded-md border px-2"
            >
              {mode === 'catalog' ? 'Catalog PDF' : mode === 'checklist' ? 'Checklist PDF' : 'CSV'}
            </button>
          ))}
        </div>
      </details>
      {message && (
        <p role="status" className="w-full">
          {message}
        </p>
      )}
    </div>
  )
}
