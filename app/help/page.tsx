import { ManualIllustration } from '@/components/ManualIllustration'
import { readManualState } from '@/lib/admin/manual-screenshots'
import fs from 'node:fs'
import path from 'node:path'
import Link from 'next/link'
import { Card, LinkButton } from '@/components/ui'
import { collectionPath, getCollectionContext } from '@/lib/collections'
import { manualSections } from '@/lib/user-manual'

const globalRoutes = new Set(['/account', '/collections', '/server'])

function sectionHref(route: string | undefined, slug: string) {
  if (!route) return '#'
  if (globalRoutes.has(route)) {
    return route === '/server' ? route : `${route}?collection=${encodeURIComponent(slug)}`
  }
  return collectionPath(slug, route)
}

function screenshotExists(file?: string) {
  if (!file) return false
  return fs.existsSync(path.join(process.cwd(), 'public', 'manual', 'screenshots', file))
}

export default async function HelpPage() {
  const context = await getCollectionContext()
  const slug = context.collection.slug
  const published = context.user ? await readManualState().then(s => s.published).catch(() => undefined) : undefined

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-4xl font-semibold">AxilDB User Manual</h1>
          <p className="mt-2 max-w-3xl text-stone-700">
            A guided reference for collection setup, accession records, photos, husbandry, transfers, server
            management, and everyday recordkeeping.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Link className="font-semibold text-[var(--ax-primary)] underline underline-offset-4" href="/help/changes">Change log</Link>
          <LinkButton href="/help/download" className="bg-[#3a7350]">
            Markdown manual
          </LinkButton>
        </div>
      </div>

      <Card className="bg-[#f4f8ed]/80">
        <h2 className="font-serif text-2xl font-semibold">Contents</h2>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {manualSections.map((section) => (
            <Link
              key={section.id}
              href={`#${section.id}`}
              className="rounded-md border border-stone-200 bg-white/55 px-3 py-2 text-sm font-medium text-stone-800 transition hover:border-[#8fa58f] hover:bg-[#e8efdd]"
            >
              {section.title}
            </Link>
          ))}
        </div>
      </Card>

      <div className="space-y-5">
        {manualSections.map((section) => {
          const live = published && section.screenshot && section.route && published.files?.includes(section.screenshot) ? published : undefined
          const description = section.screenshot && live?.showcase ? live.descriptions?.[section.screenshot] : undefined
          const hasScreenshot = live || screenshotExists(section.screenshot)
          return (
            <Card key={section.id} id={section.id} className="scroll-mt-24">
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,28rem)]">
                <div className="space-y-4">
                  <div>
                    <h2 id={section.id === 'workflows' ? 'greenhouse-workflows' : undefined}
                      className="scroll-mt-24 font-serif text-2xl font-semibold">{section.title}</h2>
                    <p className="mt-2 text-stone-700">{section.purpose}</p>
                  </div>

                  {section.route && (
                    <Link
                      href={sectionHref(section.route, slug)}
                      className="inline-flex rounded-full border border-[#b7c7a9] bg-[#f4f8ed] px-3 py-1 text-sm font-medium text-[#2f6b45] transition hover:bg-[#dfead2]"
                    >
                      Open this area
                    </Link>
                  )}

                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-stone-500">How it is used</h3>
                    <ul className="mt-2 grid gap-2 text-sm text-stone-700">
                      {section.howTo.map((item) => (
                        <li key={item} className="flex gap-2">
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2f6b45]" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {section.notes?.length ? (
                    <div>
                      <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-stone-500">Notes</h3>
                      <ul className="mt-2 grid gap-2 text-sm text-stone-700">
                        {section.notes.map((item) => (
                          <li key={item} className="flex gap-2">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8fa58f]" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {section.warnings?.length ? (
                    <div className="rounded-lg border border-[#e0b5a5] bg-[#fff3eb] p-3">
                      <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-[#9a3f35]">Warnings</h3>
                      <ul className="mt-2 grid gap-2 text-sm text-stone-700">
                        {section.warnings.map((item) => (
                          <li key={item} className="flex gap-2">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#9a3f35]" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>

                <div className="min-w-0">
                  {hasScreenshot ? (
                    <ManualIllustration
                      src={live ? `/help/screenshots/${live.id}/${section.screenshot}` : `/manual/screenshots/${section.screenshot}`}
                      title={section.title}
                      width={description?.width}
                      height={description?.height}
                      alt={description ? description.alt : section.title + ' screenshot'}
                      caption={description ? description.caption : section.title}
                    />
                  ) : (
                    <div className="flex min-h-52 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-white/50 p-5 text-center text-sm text-stone-600">
                      No screenshot available yet. Server administrators can refresh images in Server Management → Documentation Illustrations.
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
