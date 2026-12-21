'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus, Leaf, X, BookOpen } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { BotanicalText } from '@/components/BotanicalName'
import { collectionPath } from '@/lib/collection-path'
import { MAX_PHOTO_BYTES, PHOTO_ACCEPT, SUPPORTED_PHOTO_TYPES } from '@/lib/photo-upload'
import { previewWish, confirmWish, recentWishes, cancelWish } from '@/app/wishlist-quick-actions'

type Review = NonNullable<Awaited<ReturnType<typeof previewWish>>['review']>
type Recent = Awaited<ReturnType<typeof recentWishes>>[number]
const statusText: Record<string, string> = {
  QUEUED: 'Research queued',
  RUNNING: 'Research in progress',
  COMPLETED: 'Review ready',
  DEFERRED: 'Research deferred',
  FAILED: 'Research failed',
  CANCELLED: 'Cancelled',
  WAITING_FOR_HUMAN: 'Research incomplete',
}
const primary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#2f6b45] px-4 py-2 font-semibold text-white disabled:opacity-50'
const secondary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[var(--ax-border)] px-4 py-2 font-semibold'
const field =
  'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-[var(--ax-border)] bg-[var(--ax-field)] px-3 py-2 text-base font-normal'
const targetLabel = (s: string | null) => (s ? s.toLowerCase().replaceAll('_', ' ') : 'existing definition')

export function WishlistQuickAdd({ collectionSlug: slug }: { collectionSlug: string }) {
  const params = useSearchParams()
  const dialog = useRef<HTMLDialogElement>(null)
  const opened = useRef(false)
  const [request, setRequest] = useState('')
  const [name, setName] = useState('')
  const [maximum, setMaximum] = useState('')
  const [file, setFile] = useState<File>()
  const [source, setSource] = useState('')
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState('')
  const [review, setReview] = useState<Review>()
  const [jobs, setJobs] = useState<Recent[]>([])
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState('')
  const [note, setNote] = useState('')
  const [label, setLabel] = useState('')
  const [approved, setApproved] = useState(false)
  const draft = review?.draft
  const proposed = draft?.proposal

  useEffect(() => {
    if (!file) {
      setPreview('')
      return
    }
    const local = URL.createObjectURL(file)
    setPreview(local)
    return () => URL.revokeObjectURL(local)
  }, [file])
  function reset() {
    setRequest(crypto.randomUUID())
    setReview(undefined)
    setFile(undefined)
    setSource('')
    setUrl('')
    setName('')
    setMaximum('')
    setSaved('')
    setMessage('')
    setApproved(false)
  }
  async function show(useLink = false) {
    reset()
    dialog.current?.showModal()
    if (useLink) {
      setName((params.get('quickAdd') || '').slice(0, 160))
      setMaximum((params.get('maximum') || '').slice(0, 12))
    }
    const recent = await recentWishes(slug).catch(() => [])
    if (!dialog.current?.open) return
    setJobs(recent)
    if (useLink && params.get('draft')) {
      const found = recent.find((j) => j.id === params.get('draft'))
      if (found) await load('reopen', found)
      else setMessage('This draft is unavailable. You can still add a plant manually.')
    }
  }
  useEffect(() => {
    if (!opened.current && (params.get('quickAdd') || params.get('draft'))) {
      opened.current = true
      void show(true)
    }
  }, [params])

  function displayReview(next: Review, initial: string) {
    setReview(next)
    setLabel(initial)
    setChoice(next.matches.length ? '' : 'new')
    setApproved(false)
    setNote('')
    if (dialog.current) dialog.current.scrollTop = 0
  }
  async function load(mode: 'research' | 'manual' | 'reopen', job?: Recent) {
    if (busy) return
    if (job) {
      reset()
      setName(job.name)
      setMaximum(job.maximum)
    }
    setBusy(true)
    setMessage('')
    try {
      const result = await previewWish(
        slug,
        { name: job?.name ?? name, maximum: job?.maximum ?? maximum },
        mode,
        job?.id ?? draft?.id
      )
      if (!result.review) {
        setMessage(result.error || 'Draft unavailable.')
        return
      }
      displayReview(result.review, job?.name ?? name.trim())
      setMessage(result.message)
    } catch {
      setMessage('Unable to load this review. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  async function discard(id: string) {
    setBusy(true)
    try {
      await cancelWish(slug, id)
      setJobs(jobs.filter((j) => j.id !== id))
      setReview(undefined)
      setMessage('Draft discarded. Work already in progress may still incur charges.')
    } catch {
      setMessage('Unable to confirm cancellation. Check recent research before trying again.')
    } finally {
      setBusy(false)
    }
  }
  function finish(id: string) {
    dialog.current?.close()
    const path = collectionPath(slug, '/wishlist')
    const hash = '#wish-' + encodeURIComponent(id)
    if (window.location.pathname === path && !window.location.search) {
      window.history.replaceState(window.history.state, '', path + hash)
      window.location.reload()
    } else window.location.assign(path + hash)
  }
  async function save() {
    if (!review || busy) return
    setBusy(true)
    setMessage('')
    let id = saved
    try {
      if (!id) {
        const result = await confirmWish(slug, {
          name,
          maximum,
          choice,
          review: review.review,
          id: draft?.id ?? '',
          note,
          request,
          label,
          acknowledged: approved,
        })
        if (!('id' in result) || !result.id) {
          setMessage(result.error || 'Unable to save.')
          return
        }
        id = result.id
        setSaved(id)
      }
      if (file) {
        const body = new FormData()
        body.set('photo', file)
        body.set('entityType', 'PLANT_DEFINITION')
        body.set('entityId', id)
        body.set('collectionSlug', slug)
        body.set('clientUploadId', request)
        body.set('source', source || 'Wishlist reference')
        body.set('sourceUrl', url)
        body.set('caption', 'Wishlist reference photograph')
        const response = await fetch('/api/photos', {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body,
        })
        if (!response.ok || (await response.json()).photoId !== request) throw Error('Upload unavailable')
      }
      finish(id)
    } catch {
      setMessage(
        id
          ? 'Wishlist saved. The photograph could not be confirmed. Retry the upload or finish without it.'
          : 'Unable to confirm the save. Reload your wishlist before trying again.'
      )
    } finally {
      setBusy(false)
    }
  }
  const match = review?.matches.find((m) => m.id === choice)
  return (
    <>
      <button className={primary} type="button" onClick={() => void show()}>
        <Plus size={17} aria-hidden />
        Quick Add
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="wish-heading"
        className="m-auto max-h-[90dvh] w-[min(36rem,95vw)] overflow-y-auto rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-surface-solid)] p-5 text-left text-sm font-normal text-[var(--ax-text)] shadow-xl backdrop:bg-black/50"
        onCancel={(e) => {
          if (busy) e.preventDefault()
        }}
        onClose={reset}
      >
        <header className="mb-4 flex items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1 text-xs font-bold uppercase tracking-widest">
              <Leaf size={15} />
              Plant Wishlist
            </p>
            <h2 id="wish-heading" className="mt-1 font-serif text-2xl font-bold">
              {saved ? 'Reference photograph' : review ? 'Review your entry' : 'Add to your wishlist'}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close Quick Add"
            className={secondary}
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </header>
        <div aria-live="polite">
          {message && <p className="mb-3 rounded-lg border border-amber-500 p-3">{message}</p>}
          {busy && <p>Working…</p>}
        </div>
        {saved ? (
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy} onClick={() => void save()}>
              Retry upload
            </button>
            <button className={secondary} disabled={busy} onClick={() => finish(saved)}>
              Finish
            </button>
          </div>
        ) : (
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            {!review ? (
              <label className="block font-semibold">
                Plant name
                <input
                  className={field}
                  autoFocus
                  placeholder="Scientific, common or trade name"
                  value={name}
                  maxLength={160}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            ) : (
              <p>
                Requested{' '}
                <strong className="break-words">
                  <BotanicalText text={name} />
                </strong>
              </p>
            )}
            <label className="block font-semibold">
              Maximum price (USD, optional)
              <input
                className={field}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="35.00"
                value={maximum}
                onChange={(e) => {
                  setMaximum(e.target.value)
                  setApproved(false)
                }}
              />
            </label>
            {!review && (
              <label className="block font-semibold">
                Reference photograph (optional)
                <input
                  key={request}
                  className={field}
                  type="file"
                  accept={PHOTO_ACCEPT}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f && (!SUPPORTED_PHOTO_TYPES.has(f.type) || f.size > MAX_PHOTO_BYTES)) {
                      setMessage('Select a supported photograph up to 25 MB.')
                      e.target.value = ''
                      setFile(undefined)
                    } else {
                      setFile(f)
                      setSource('')
                      setUrl('')
                      setMessage('')
                    }
                  }}
                />
              </label>
            )}
            {preview && (
              <div className="space-y-2">
                <img src={preview} className="h-32 w-full rounded-lg object-contain" alt="Selected reference" />
                <p>
                  This will become the definition’s type image and may appear on public pages. It remains local
                  until confirmation. Reselect it if you reopen a draft.
                </p>
                {!review && (
                  <label className="block">
                    Photo credit
                    <input
                      className={field}
                      maxLength={500}
                      value={source}
                      onChange={(e) => setSource(e.target.value)}
                    />
                  </label>
                )}
                {!review && (
                  <label className="block">
                    Source URL
                    <input
                      type="url"
                      className={field}
                      maxLength={1500}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </label>
                )}
                <button
                  className="underline"
                  onClick={() => {
                    setFile(undefined)
                    setRequest(crypto.randomUUID())
                    setApproved(false)
                  }}
                >
                  Remove photo
                </button>
              </div>
            )}
            {!review ? (
              <>
                <p>
                  Research sends only the plant name to the configured AI provider for web research. Usage
                  counts against the Curator budget. Both options open a review first.
                </p>
                <div className="flex flex-wrap gap-2">
                  {(['research', 'manual'] as const).map((mode) => (
                    <button
                      key={mode}
                      className={mode === 'manual' ? secondary : primary}
                      disabled={!name.trim()}
                      onClick={() => {
                        if (file && url && (!URL.canParse(url) || !/^https?:\/\//i.test(url))) {
                          setMessage('Use an HTTP or HTTPS source URL.')
                          return
                        }
                        void load(mode)
                      }}
                    >
                      {mode === 'manual' ? 'Add manually' : 'Research & preview'}
                    </button>
                  ))}
                </div>
                {!!jobs.length && (
                  <section className="border-t pt-3">
                    <h3 className="font-semibold">Recent research · 7 days</h3>
                    {jobs.map((j) => (
                      <button
                        className="block min-h-11 w-full break-words text-left underline"
                        key={j.id}
                        onClick={() => void load('reopen', j)}
                      >
                        {j.name} · {statusText[j.status] || 'Review'}
                      </button>
                    ))}
                  </section>
                )}
              </>
            ) : (
              <>
                {draft && (
                  <section className="space-y-2 rounded-xl border p-3">
                    <h3 className="flex gap-2 font-semibold">
                      <BookOpen size={18} />
                      {draft.status === 'COMPLETED' && !proposed?.sources.length
                        ? 'Research incomplete'
                        : statusText[draft.status] || 'Review'}
                    </h3>
                    {proposed ? (
                      <div className="space-y-2 break-words">
                        <p>Suggested identity · {proposed.confidence}</p>
                        {[proposed.identity, ...proposed.alternatives].filter(Boolean).map((n, i) => (
                          <button
                            key={i}
                            className="block min-h-10 text-left underline"
                            onClick={() => {
                              setLabel(n)
                              setChoice('new')
                              setApproved(false)
                            }}
                          >
                            <BotanicalText text={n} /> · use provisional label
                          </button>
                        ))}
                        {!!proposed.aliases.length && <p>Possible names · {proposed.aliases.join(', ')}</p>}
                        <p>{proposed.guidance || 'No usable web evidence. Verify the identity yourself.'}</p>
                        <p>
                          AI suggestions require verification. Treat pet safety as unknown until confirmed for
                          this exact plant.
                        </p>
                        {!!proposed.sources.length && (
                          <>
                            <p>Search sources · {draft.completedAt?.slice(0, 10)}</p>
                            {proposed.sources.map((src) => (
                              <a
                                className="block min-h-8 underline"
                                key={src}
                                href={src}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {src}
                              </a>
                            ))}
                            <button
                              className="underline"
                              onClick={() => {
                                setNote(
                                  [proposed.identity, proposed.aliases.join(', '), proposed.guidance]
                                    .filter(Boolean)
                                    .join('\n')
                                    .slice(0, 2000)
                                )
                                setApproved(false)
                              }}
                            >
                              Copy suggestions into journal for editing
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <p>
                        Continue manually or return to Quick Add for results. Only reviewed content is saved.
                        Refreshing resets unsaved review edits.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-3">
                      {!proposed && (
                        <button className={secondary} onClick={() => void load('reopen')}>
                          Refresh status
                        </button>
                      )}
                      <button className="underline" onClick={() => void discard(draft.id)}>
                        Discard research
                      </button>
                    </div>
                  </section>
                )}
                <label className="block font-semibold">
                  Definition
                  <select
                    value={choice}
                    className={field}
                    onChange={(e) => {
                      setChoice(e.target.value)
                      setApproved(false)
                    }}
                  >
                    <option value="">Choose a target</option>
                    <option value="new">Create a separate provisional definition</option>
                    {review.matches.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {targetLabel(m.status)} · {m.owned} active
                        {m.exact ? ' · same name' : m.alias ? ' · alias' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {review.matches.length > 0 && (
                  <p>Review similar plants before adding another. Up to 20 possible matches are shown.</p>
                )}
                {choice === 'new' && (
                  <label className="block font-semibold">
                    Provisional label
                    <input
                      className={field}
                      maxLength={160}
                      value={label}
                      onChange={(e) => {
                        setLabel(e.target.value)
                        setApproved(false)
                      }}
                    />
                  </label>
                )}
                {match && (
                  <p className="break-words">
                    <BotanicalText text={match.name} /> · {targetLabel(match.status)} · {match.owned} active.
                    Current maximum {match.maximum ? '$' + match.maximum : 'unknown'}.{' '}
                    {maximum ? 'The new maximum will replace it.' : 'The existing budget will stay unchanged.'}{' '}
                    {match.status !== 'ACTIVELY_SEEKING' && 'Status will change to Wishlist.'}
                  </p>
                )}
                <label className="block font-semibold">
                  Collection journal note (optional)
                  <textarea
                    className={field}
                    rows={3}
                    maxLength={2000}
                    value={note}
                    onChange={(e) => {
                      setNote(e.target.value)
                      setApproved(false)
                    }}
                  />
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={approved}
                    onChange={(e) => setApproved(e.target.checked)}
                  />
                  I reviewed the identity, possible duplicates and budget. This records interest only.
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={primary}
                    disabled={!choice || !approved || !label.trim()}
                    onClick={() => void save()}
                  >
                    Confirm wishlist entry
                  </button>
                  <button
                    className={secondary}
                    onClick={() => {
                      setReview(undefined)
                      setMessage('')
                    }}
                  >
                    Back
                  </button>
                </div>
              </>
            )}
          </fieldset>
        )}
      </dialog>
    </>
  )
}
