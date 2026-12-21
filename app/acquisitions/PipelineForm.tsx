'use client'

import { type ReactNode, useState, useEffect, useRef } from 'react'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui'

function Submit({ label, onCancel }: { label: string; onCancel: () => void }) {
  const { pending } = useFormStatus()
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : label}
      </Button>
      <button type="button" disabled={pending} className="rounded-md border px-4 py-2 text-sm" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}

export function PipelineForm({
  action,
  children,
  label,
  summary,
  open = false,
  id,
  primary = false,
}: {
  action: (data: FormData) => Promise<void>
  children: ReactNode
  label: string
  summary: string
  open?: boolean
  id: string
  primary?: boolean
}) {
  const [dirty, setDirty] = useState(false)
  const [reset, setReset] = useState(0)
  const disclosure = useRef<HTMLDetailsElement>(null)
  const confirmLeave = () => window.confirm('Discard unsaved changes to this form?')
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    function guard(e: MouseEvent | SubmitEvent) {
      if (
        e.type === 'click' &&
        (!(e.target instanceof Element) ||
          !e.target.closest('a[href]:not([href^="#"]):not([target])') ||
          (e instanceof MouseEvent && (e.ctrlKey || e.metaKey || e.shiftKey)))
      )
        return
      if (disclosure.current?.contains(e.target as Node) && e.type === 'submit') return
      if (!confirmLeave()) {
        e.preventDefault()
        e.stopPropagation()
      } else setDirty(false)
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', guard, true)
    document.addEventListener('submit', guard, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', guard, true)
      document.removeEventListener('submit', guard, true)
    }
  }, [dirty])
  function cancel() {
    if (dirty && !confirmLeave()) return
    setDirty(false)
    setReset((n) => n + 1)
    if (disclosure.current) {
      disclosure.current.open = false
      disclosure.current.querySelector('summary')?.focus()
    }
  }
  return (
    <details ref={disclosure} id={id} open={open} className="scroll-mt-24">
      <summary
        className={
          primary
            ? 'ax-action w-fit cursor-pointer rounded-md px-4 py-2.5 text-sm font-semibold'
            : 'w-fit cursor-pointer rounded-md border px-4 py-2.5 text-sm font-semibold text-[var(--ax-primary)]'
        }
      >
        {summary}
      </summary>
      <form
        key={reset}
        className="mt-4 grid min-w-0 gap-4 border-t pt-4"
        onChange={() => setDirty(true)}
        action={action}
        onSubmit={(event) => {
          const fd = new FormData(event.currentTarget)
          const ideal = fd.get('idealPurchasePrice'),
            max = fd.get('maximumPurchasePrice')
          if (ideal && max && Number(ideal) > Number(max)) {
            event.preventDefault()
            const field = event.currentTarget.elements.namedItem('maximumPurchasePrice') as HTMLInputElement
            field.setCustomValidity('Enter a maximum at least as high as the ideal price.')
            field.reportValidity()
            field.setCustomValidity('')
            return
          }
          setDirty(false)
        }}
      >
        {children}
        <Submit label={label} onCancel={cancel} />
      </form>
    </details>
  )
}

export function InstanceOptions({ children }: { children: ReactNode }) {
  const [create, setCreate] = useState(false)
  return (
    <div className="space-y-3">
      <label className="grid gap-1 text-sm font-medium">
        Accessioned specimens
        <select
          className="ax-control rounded-md border p-2"
          required
          name="createInstances"
          defaultValue=""
          onChange={(e) => setCreate(e.target.value === '1')}
        >
          <option value="">Choose how to record this acquisition</option>
          <option value="0">Acquisition record only</option>
          <option value="1">I received these plants · create one accession per specimen</option>
        </select>
      </label>
      {create && <div className="grid gap-3 sm:grid-cols-2">{children}</div>}
    </div>
  )
}
