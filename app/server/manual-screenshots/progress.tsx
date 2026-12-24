'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
export function ManualProgress() {
  const router = useRouter()
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh()
    }, 5000)
    return () => clearInterval(timer)
  }, [router])
  return null
}
