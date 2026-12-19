'use client'

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { previewAction, protocolAction } from '@/app/workflow-actions'
import { formatTypography } from '@/lib/typography'

export function PreviewForm({children}:{children:ReactNode}) {
  const [error,setError]=useState('')
  const [pending,start]=useTransition()
  const alert=useRef<HTMLParagraphElement>(null)
  useEffect(()=>{
    if(error&&!pending) alert.current?.focus()
  },[error,pending])

  return <form action={protocolAction} aria-busy={pending} onSubmit={event=>{
    event.preventDefault()
    if(pending) return
    const data=new FormData(event.currentTarget)
    setError('')
    start(async()=>{
      const message=await previewAction(data)
      if(message) setError(message)
    })
  }}>
    {error&&<p tabIndex={-1} ref={alert} role="alert" className="mb-3 break-words font-semibold">
      {formatTypography(error)}
    </p>}
    <fieldset className="grid min-w-0 gap-4" disabled={pending}>{children}</fieldset>
  </form>
}
