'use client'

import type { ReactNode } from 'react'

// Resolve streamed route children in a component so that a suspended child
// can retry without claiming the enclosing HTML element a second time.
export function RouteContent({ children }: { children: ReactNode }) {
  return children
}
