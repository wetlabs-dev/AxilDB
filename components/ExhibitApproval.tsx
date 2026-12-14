'use client'
import { useState } from 'react'
export function ExhibitApproval({ id }: { id: string }) {
  const [link, set] = useState(''),
    [digest, save] = useState('')
  async function generate() {
    const hex = (v: Uint8Array) =>
      Array.from(v, (x) => x.toString(16).padStart(2, '0')).join('')
    const key = hex(crypto.getRandomValues(new Uint8Array(32)))
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(key)
    )
    set(location.origin + '/shared-exhibit#' + id + '.' + key)
    save(hex(new Uint8Array(hash)))
  }
  return (
    <div className="space-y-3">
      {link ? (
        <>
          <p>
            Save this link now. It appears once and works only after the
            integration commits the share.
          </p>
          <textarea
            className="w-full rounded border p-2"
            readOnly
            value={link}
            rows={5}
          />
          <input type="hidden" name="digest" value={digest} />
          <label className="block">
            <input type="checkbox" required /> I saved the temporary link
            securely.
          </label>
        </>
      ) : (
        <button type="button" className="rounded border p-3" onClick={generate}>
          Create private link for approval
        </button>
      )}
    </div>
  )
}
