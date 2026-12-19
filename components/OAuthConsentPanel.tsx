'use client'
import { PermissionEditor } from './PermissionEditor'
import { useState } from 'react'
import { Card, Button } from '@/components/ui'
import { formatTypography } from '@/lib/typography'
import type { Grants } from '@/lib/integrations/contracts'
import type { permissionEntry } from '@/lib/integrations/registry'
export function OAuthConsentPanel({
  expected,
  uid,
  email,
  clientName,
  redirectUri,
  unverified,
  operations,
  initialGrants,
}: {
  expected: string
  uid: string
  email: string
  clientName: string
  redirectUri: string
  unverified: boolean
  operations: ReturnType<typeof permissionEntry>[]
  initialGrants: Grants
}) {
  const [grants, setGrants] = useState<Grants>(() =>
    Object.fromEntries(
      Object.entries(initialGrants).filter(([key]) =>
        operations.some((op) => op.permission === key)
      )
    )
  )
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function decide(deny = false) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(
        `/account/authorize/${encodeURIComponent(uid)}/decision`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deny, grants, days: 30, expected }),
        }
      )
      const body = await response.json()
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? 'Access changed. Start the connection again to review current permissions.'
            : 'Authorization could not be completed.'
        )
      window.location.assign(body.location)
    } catch (value) {
      setError(
        value instanceof Error
          ? value.message
          : 'Authorization could not be completed.'
      )
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h2 className="text-3xl font-bold">
        Authorize {formatTypography(clientName)}
      </h2>
      <Card>
        <p>Signed in as {email}.</p>
        <p>
          {unverified
            ? 'This application registered itself. Its name has not been independently verified.'
            : 'This application is registered with AxilDB.'}
        </p>
        <p className="break-all text-sm">
          Return address: <code>{redirectUri}</code>
        </p>
        <p>
          This connection can use only the operations and resources you approve.
          Authorization lasts up to 30 days and can be changed or revoked in
          Account → Integrations.
        </p>
      </Card>
      <p role="alert">{error}</p>
      <PermissionEditor
        consent
        operations={operations}
        initial={Object.fromEntries(
          Object.entries(initialGrants).filter(([key]) =>
            operations.some((o) => o.permission === key)
          )
        )}
        value={grants}
        change={setGrants}
        busy={busy}
        save={() => void decide()}
        saveLabel="Authorize connection"
        reviewLabel="Review access"
        context={
          <div>
            {Object.keys(initialGrants)
              .filter((k) => !operations.some((o) => o.permission === k))
              .map((k) => (
                <p key={k}>
                  Removed because unavailable · <code>{k}</code>
                </p>
              ))}
            <p>
              {Object.keys(grants).length} permissions for up to 30 days.
              Unselected permissions are removed from the existing connection.
            </p>
          </div>
        }
      />
      <Button disabled={busy} onClick={() => void decide(true)}>
        Deny
      </Button>
    </div>
  )
}
