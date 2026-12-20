'use client'

import { useEffect } from 'react'

// Old bookmarks had only a fragment. Follow the corresponding section link
// when the requested content lives on another server-rendered view.
export function SectionLinks({
  links,
  current,
}: {
  links: { id: string; title: string; href: string }[]
  current: string
}) {
  useEffect(() => {
    function followBookmark() {
      const hash = location.hash.slice(1)
      if (!hash || document.getElementById(hash)) return
      const link = links.find((item) => item.id === hash)
      if (link && link.id !== current) location.replace(link.href + '#' + hash)
    }
    followBookmark()
    window.addEventListener('hashchange', followBookmark)
    return () => window.removeEventListener('hashchange', followBookmark)
  }, [links, current])
  return (
    <nav aria-label="Page sections" className="care-sections">
      {links.map(({ id, title, href }) => (
        <a
          className="ax-section-link"
          key={id}
          href={href}
          aria-current={current === id ? 'page' : undefined}
        >
          {title}
        </a>
      ))}
    </nav>
  )
}
