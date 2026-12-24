'use client'
import { useRef, useState } from 'react'
import { Maximize2, X } from 'lucide-react'

export function ManualIllustration({
  src,
  title,
  alt,
  caption,
  width,
  height,
}: {
  src: string
  title: string
  alt: string
  caption: string
  width?: number
  height?: number
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [opened, setOpened] = useState(false)
  const [zoom, setZoom] = useState(false)
  return (
    <figure className="overflow-hidden rounded-xl border border-stone-300 bg-white shadow-sm">
      <button
        type="button"
        aria-label={'Enlarge ' + title}
        aria-haspopup="dialog"
        className="block w-full cursor-zoom-in text-left focus-visible:outline-offset-[-4px]"
        onClick={() => {
          setOpened(true)
          ref.current?.showModal()
        }}
      >
        <img src={src} alt={alt} loading="lazy" width={width} height={height} className="h-auto w-full" />
        <span className="flex items-center gap-2 border-t px-4 pt-3 text-sm font-semibold text-emerald-900">
          <Maximize2 size={15} aria-hidden />
          Enlarge illustration
        </span>
      </button>
      <figcaption className="px-4 pb-4 pt-1 text-sm text-stone-700">{caption}</figcaption>
      <dialog
        aria-label={title}
        ref={ref}
        onClose={() => {
          setZoom(false)
          setOpened(false)
        }}
        className="fixed inset-0 m-auto max-h-[94dvh] w-[96vw] max-w-6xl rounded-xl bg-white text-stone-900 shadow-xl backdrop:bg-black/70"
      >
        <div className="flex items-center gap-3 p-3 text-sm font-semibold">
          <span className="mr-auto">{title}</span>
          <button className="shrink-0 rounded border p-2" onClick={() => setZoom(!zoom)}>
            {zoom ? 'Fit image' : 'Actual size'}
          </button>
          <button aria-label="Close illustration" className="p-2" onClick={() => ref.current?.close()}>
            <X />
          </button>
        </div>
        <div tabIndex={0} className="max-h-[68dvh] overflow-auto bg-stone-100">
          {!opened ? null : zoom ? (
            <img src={src} alt={alt} className="mx-auto max-w-none" />
          ) : (
            <img src={src} alt={alt} className="mx-auto max-h-[68dvh] max-w-full object-contain" />
          )}
        </div>
        <p className="p-4 text-sm">{caption}</p>
      </dialog>
    </figure>
  )
}
