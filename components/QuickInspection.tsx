'use client'

import { ClipboardCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

export function QuickInspection({collectionSlug,plantInstanceId}:{collectionSlug:string;plantInstanceId:string}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef<string | null>(null)
  const busy = useRef(false)
  const router = useRouter()
  const [pending,setPending] = useState(false)
  const [message,setMessage] = useState('')
  const [saved,setSaved] = useState(false)

  async function submit(form: HTMLFormElement) {
    if (busy.current) return
    if (!request.current) {
      const checks = new FormData(form).getAll('completedCheck')
      if (!checks.length) { setMessage('Select at least one check you completed.'); return }
      request.current = JSON.stringify({action:'complete',operationId:crypto.randomUUID(),issuedAt:Date.now(),
        fields:[['collectionSlug',collectionSlug],['plantInstanceId',plantInstanceId],['quickCare','on'],
          ['taskType','INSPECTION'],...checks.map(check=>['completedCheck',check])]})
    }
    busy.current = true
    setPending(true)
    setMessage('')
    try {
      const response = await fetch('/api/care-queue',{method:'POST',headers:{'Content-Type':'application/json'},
        body:request.current,signal:AbortSignal.timeout(20000)})
      const body = await response.json()
      if (!response.ok) {
        if (response.status < 500) request.current = null
        setMessage(body.error || 'Check the inspection details and try again.')
        return
      }
      request.current = null
      setSaved(true)
      setMessage([body.result.events ? `${body.result.events} ${body.result.events===1?'check':'checks'} recorded.` : '',
        body.result.skipped ? `${body.result.skipped} already recorded today.` : ''].filter(Boolean).join(' '))
      router.refresh()
    } catch {
      setMessage('Delivery is unconfirmed. Retry to check the same inspection.')
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return <>
    <button className="ax-quick-care semantic-color-fern" type="button" title="Record inspection" aria-label="Record inspection"
      onClick={()=>dialog.current?.showModal()}><ClipboardCheck className="h-4 w-4" aria-hidden="true"/></button>
    <dialog ref={dialog} aria-label="Record inspection" onCancel={event=>{if (pending) event.preventDefault()}}
      onClose={event=>{
        if (request.current) return
        event.currentTarget.querySelector('form')?.reset()
        setMessage('')
        setSaved(false)
      }} className="ax-quick-care-dialog m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border p-5 text-left shadow-xl backdrop:bg-black/40">
      <form className="grid gap-3" onSubmit={event=>{event.preventDefault(); void submit(event.currentTarget)}}>
        <fieldset disabled={pending || saved || Boolean(request.current)} className="grid gap-2">
          <legend className="mb-3 font-serif text-xl font-semibold">Record today’s inspection</legend>
          <label><input type="checkbox" name="completedCheck" value="HEALTH_CHECK"/> I completed the health check</label>
          <label><input type="checkbox" name="completedCheck" value="PEST_CHECK"/> I completed the pest check</label>
        </fieldset>
        {message && <p role={saved?'status':'alert'}>{message}</p>}
        <div className="flex flex-wrap gap-2">
          {!saved && <button type="submit" disabled={pending} className="min-h-11 rounded border px-3">
            {pending?'Saving…':request.current?'Retry inspection':'Save inspection'}</button>}
          <button type="button" className="min-h-11 px-3" disabled={pending} onClick={()=>dialog.current?.close()}>
            {saved||request.current?'Close':'Cancel'}</button>
        </div>
      </form>
    </dialog>
  </>
}
