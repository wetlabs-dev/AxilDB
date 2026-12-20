'use client'

import { useEffect, useState } from 'react'
import { PermissionEditor } from './PermissionEditor'
import Link from 'next/link'
import { Button, Card, Field } from '@/components/ui'
import { formatTypography } from '@/lib/typography'
import { formatDate, defaultTimeZone } from '@/lib/time'
import type { Grants } from '@/lib/integrations/contracts'
import type { managementData } from '@/lib/integrations/management'

type Data = Awaited<ReturnType<typeof managementData>>
type Overview = Extract<Data, { userId: string }>
type Client = Overview['clients'][number]
type Authorization = Overview['authorizations'][number]
const control = 'ax-control w-full rounded-md border p-2'
const date = (value: Date | string | null) =>
  value ? formatDate(new Date(value), defaultTimeZone()) : 'Never'

import { Plug, ChevronRight } from 'lucide-react'
import {
  sections,
  summary,
  type Limits,
} from '@/lib/integrations/permission-draft'
const quiet = 'text-sm text-[var(--ax-muted)]'
const link = 'min-h-11 text-sm font-medium underline underline-offset-4'
const blank = {
  operation: '',
  interface: '',
  outcome: '',
  authorizationId: '',
  actorId: '',
  dateFrom: '',
  dateTo: '',
  offset: '0',
}
type Editor =
  | { kind: 'grant'; client: Client; auth?: Authorization }
  | { kind: 'policy' }
  | { kind: 'client'; client?: Client }
function flags(ids: string[]): Grants {
  return Object.fromEntries(ids.map((id) => [id, [{ type: 'self' }]]))
}
function restrictions(data: Overview, client: Client) {
  const disabled: string[] = JSON.parse(
      data.policy?.disabledOperations || '[]'
    ),
    maximum: string[] = JSON.parse(client.maxPermissions)
  const limits: Limits = {}
  for (const op of data.operations) {
    const reason = !data.deploymentEnabled
      ? 'Disabled on server'
      : !data.policy?.enabled || disabled.includes(op.id)
      ? 'Site policy'
      : !client.enabled || !maximum.includes(op.permission)
      ? 'Client limit'
      : ''
    if (reason) limits[op.id] = reason
  }
  return limits
}
function Settings({
  data,
  editor,
  busy,
  save,
  cancel,
}: {
  data: Overview
  editor: Editor
  busy: boolean
  save: (body: unknown) => void
  cancel: () => void
}) {
  const policy = editor.kind === 'policy',
    personal = editor.kind === 'grant'
  const client = policy ? undefined : editor.client
  const auth = personal ? editor.auth : undefined
  const disabled: string[] = JSON.parse(data.policy?.disabledOperations || '[]')
  const initial: Grants = personal
    ? JSON.parse(auth?.grantsJson || '{}')
    : policy
    ? flags(
        data.operations.filter((o) => !disabled.includes(o.id)).map((o) => o.id)
      )
    : flags(JSON.parse(client?.maxPermissions || '[]'))
  const [value, change] = useState(initial)
  const [name, rename] = useState(client?.name || ''),
    [description, describe] = useState(client?.description || '')
  const [enabled, toggle] = useState(
    policy ? !!data.policy?.enabled : client?.enabled ?? true
  )
  const [days, duration] = useState(30),
    [keep, preserve] = useState(!!auth)
  const limits = personal ? restrictions(data, editor.client) : {}
  const title = policy
    ? 'Site integration policy'
    : personal
    ? formatTypography(editor.client.name)
    : client
    ? 'Allowed capabilities · ' + formatTypography(client.name)
    : 'Register a client'
  const note = policy
    ? 'Changes affect every integration. Reopening access can reactivate existing permissions.'
    : personal
    ? 'Changes apply on the next request. Refresh the integration’s tool list after saving.'
    : 'This sets the most any account can allow this client. Existing permissions can become effective again when limits are lifted.'
  function submit() {
    if (editor.kind === 'policy')
      save({
        action: 'policy',
        expected: data.policyRevision,
        enabled,
        disabledOperations: data.operations
          .filter((o) => !value[o.id])
          .map((o) => o.id),
      })
    else if (editor.kind === 'client')
      save({
        action: 'client',
        expected: client?.revision ?? data.policyRevision,
        id: client?.id,
        name,
        description,
        type: client?.type || 'PERSONAL',
        oauthClientId: client?.oauthClientId ?? null,
        enabled,
        maxPermissions: Object.keys(value),
      })
    else
      save({
        action: 'authorize',
        expected: editor.client.revision,
        id: auth?.id,
        version: auth?.version,
        clientId: editor.client.id,
        grants: value,
        days,
        keepExpiry: keep,
      })
  }
  const expiry =
    keep && auth
      ? 'Expires ' + date(auth.expiresAt)
      : days +
        ' days' +
        (auth && client?.type === 'OAUTH'
          ? ' or until the existing expiration, whichever comes first'
          : '')
  return (
    <div className="space-y-3">
      <button
        className={link}
        type="button"
        disabled={busy}
        onClick={() => {
          if (
            JSON.stringify(value) === JSON.stringify(initial) ||
            confirm('Discard pending permission changes?')
          )
            cancel()
        }}
      >
        Back to integrations
      </button>
      <h2 className="text-2xl font-bold">{title}</h2>
      <p>{note}</p>
      {personal && (
        <div className={quiet}>
          {auth ? 'Connected' : 'New connection'} · {expiry}
          {client?.description && <p>{formatTypography(client.description)}</p>}
          <details>
            <summary className="py-2">Connection duration</summary>
            {auth && (
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={keep}
                  onChange={(e) => preserve(e.target.checked)}
                />
                Keep expiration date
              </label>
            )}
            {!keep && (
              <Field
                label="Authorization duration in days"
                type="number"
                min={1}
                max={client?.type === 'OAUTH' ? 30 : 365}
                value={days}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  duration(Number(e.target.value))
                }
              />
            )}
          </details>
        </div>
      )}
      {editor.kind === 'client' && (
        <>
          <Field
            label="Client name"
            maxLength={100}
            value={name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              rename(e.target.value)
            }
          />
          <Field
            label="Description"
            maxLength={500}
            value={description}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              describe(e.target.value)
            }
          />
          <p>
            {client?.type || 'PERSONAL'} <code>{client?.oauthClientId}</code>
          </p>
          {!data.policy?.enabled || !data.deploymentEnabled ? (
            <p>Site access is off.</p>
          ) : (
            disabled.length > 0 && (
              <details>
                <summary>
                  {disabled.length} operations restricted by site policy
                </summary>
                {data.operations
                  .filter((o) => disabled.includes(o.id))
                  .map((o) => (
                    <p key={o.id}>{o.displayName}</p>
                  ))}
              </details>
            )
          )}
        </>
      )}
      {!personal && (
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => toggle(e.target.checked)}
          />
          {policy ? 'Enable external integrations' : 'Client enabled'}
        </label>
      )}
      <PermissionEditor
        operations={data.operations}
        initial={initial}
        value={value}
        change={change}
        binary={!personal}
        limits={limits}
        busy={busy}
        save={submit}
        disabled={
          personal
            ? !keep &&
              (!Number.isInteger(days) ||
                days < 1 ||
                days > (client?.type === 'OAUTH' ? 30 : 365))
            : !policy && !name.trim()
        }
        reviewLabel={personal ? 'Review final authorization' : 'Review changes'}
        saveLabel={
          personal
            ? 'Confirm authorization'
            : policy
            ? 'Save site policy'
            : 'Save client'
        }
        context={
          <p>
            {personal
              ? Object.keys(value).length +
                ' explicit permissions' +
                (keep ? ' · ' + expiry : ' for ' + expiry) +
                '.'
              : (policy ? 'Site policy' : name) +
                ' · ' +
                (enabled ? 'Enabled' : 'Disabled')}
          </p>
        }
      />
    </div>
  )
}
export function IntegrationsPanel({ accountEmail }: { accountEmail: string }) {
  const [data, setData] = useState<Overview>(),
    [editor, edit] = useState<Editor>(),
    [view, show] = useState<'connections' | 'admin' | 'activity'>('connections')
  const [message, setMessage] = useState(''),
    [error, report] = useState(''),
    [token, setToken] = useState(''),
    [busy, setBusy] = useState(false)
  const [activityFilter, setActivityFilter] = useState(blank)
  const [reload, refresh] = useState(0)
  useEffect(() => {
    if (editor) return
    const controller = new AbortController()
    fetch('/api/integrations/manage?' + new URLSearchParams(activityFilter), {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const result = await response.json()
        if (!controller.signal.aborted) {
          setData(result)
          report('')
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          report(
            'Could not load integrations. Check your connection and refresh.'
          )
      })
    return () => controller.abort()
  }, [activityFilter, reload, editor])
  function begin(next?: Editor) {
    setMessage('')
    report('')
    edit(next)
    window.scrollTo(0, 0)
  }
  async function save(body: unknown) {
    setBusy(true)
    setMessage('')
    report('')
    try {
      const response = await fetch('/api/integrations/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const result = await response.json()
      if (!response.ok) {
        report(
          response.status === 409
            ? 'Access changed or expired. Reload and review the latest permissions.'
            : response.status === 413
            ? 'Too many selected resources. Reduce the selection and try again.'
            : 'Unable to save. Check your access and resource selections.'
        )
        window.scrollTo(0, 0)
        return
      }
      if (result.token) setToken(result.token)
      begin()
      setMessage('Changes saved.')
      setData(undefined)
      refresh((n) => n + 1)
    } catch {
      report(
        'Unable to confirm the update. Reload and verify access before retrying.'
      )
      window.scrollTo(0, 0)
    } finally {
      setBusy(false)
    }
  }
  function connections(own: boolean) {
    if (!data) return null
    const model = data
    return model.authorizations
      .filter((auth) => (auth.userId === model.userId) === own)
      .map((auth) => {
        const client = model.clients.find((c) => c.id === auth.clientId)
        const active =
          !auth.revokedAt &&
          !auth.needsReauthorization &&
          new Date(auth.expiresAt) > new Date()
        const status = auth.revokedAt
          ? 'Access removed'
          : auth.needsReauthorization
          ? 'Reconnect required'
          : !active
          ? 'Expired'
          : !client?.enabled ||
            !model.policy?.enabled ||
            !model.deploymentEnabled
          ? 'Disabled'
          : 'Connected'
        const grants: Grants = JSON.parse(auth.grantsJson)
        const info = summary(
          model.operations,
          grants,
          client ? restrictions(model, client) : {}
        )
        const groups = sections(model.operations).filter((g) =>
          g.rows.some((o) => grants[o.permission])
        )
        return (
          <Card key={auth.id}>
            <div className="flex flex-wrap items-center gap-3">
              <Plug aria-hidden className="text-[var(--ax-primary)]" />
              <div className="min-w-0 flex-[1_1_14rem]">
                <h3 className="font-semibold">
                  {formatTypography(auth.client.name)}
                </h3>
                {!own && (
                  <p className={quiet}>
                    Other account · <code>{auth.userId}</code>
                  </p>
                )}
                <p className={quiet}>
                  {status} · {Object.keys(grants).length} permissions · Expires{' '}
                  {date(auth.expiresAt)}
                </p>
                <p className={quiet}>
                  {groups.length
                    ? (model.operations.some(
                        (o) => grants[o.permission] && o.accessType === 'write'
                      )
                        ? 'Includes changes'
                        : 'Read only') +
                      ' · ' +
                      groups.length +
                      ' groups'
                    : 'No access granted'}
                  {info.restricted
                    ? ' · ' + info.restricted + ' restricted'
                    : ''}
                </p>
              </div>
              {active && auth.userId === model.userId && client?.enabled && (
                <Button onClick={() => begin({ kind: 'grant', client, auth })}>
                  Manage access
                </Button>
              )}
            </div>
            <details className="mt-2 text-sm">
              <summary className="py-2">Connection details</summary>
              <p>
                {auth.client.type} · Created {date(auth.createdAt)} · Last used{' '}
                {date(auth.lastUsedAt)}
              </p>
              {model.admin && (
                <p>
                  Account <code>{auth.userId}</code>
                </p>
              )}
              <p>
                Client <code>{client?.oauthClientId || auth.clientId}</code>
              </p>
              <div className="flex flex-wrap gap-4">
                <button
                  className={link}
                  onClick={() => {
                    setActivityFilter({
                      ...blank,
                      authorizationId: auth.id,
                    })
                    show('activity')
                  }}
                >
                  View activity
                </button>
                {!auth.revokedAt && (
                  <button
                    className={link + ' text-[var(--ax-danger)]'}
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          'Disconnect this integration and remove its access?'
                        )
                      )
                        void save({ action: 'revoke', id: auth.id })
                    }}
                  >
                    Disconnect
                  </button>
                )}
              </div>
            </details>
          </Card>
        )
      })
  }
  return (
    <div className="mx-auto w-full min-w-0 max-w-4xl space-y-4 [overflow-wrap:anywhere]">
      {error && (
        <p role="alert">
          {error}{' '}
          <button className={link} onClick={() => window.location.reload()}>
            Reload
          </button>
        </p>
      )}
      {token && (
        <Card>
          <h3 className="font-bold">Copy your personal access token</h3>
          <p>
            This token is shown once. Store it securely and send it only in the
            Authorization header.
          </p>
          <code className="block break-all py-3">{token}</code>
          <Button onClick={() => setToken('')}>I have saved the token</Button>
        </Card>
      )}
      {!data ? (
        !error && <p role="status">Loading integrations…</p>
      ) : editor ? (
        <Settings
          data={data}
          editor={editor}
          cancel={() => begin()}
          busy={busy}
          save={save}
        />
      ) : (
        <>
          <div className="flex items-center justify-between text-sm">
            <Link href="/account" className="underline">
              Back to account
            </Link>
            <Link href="/account/integrations/documents" className="underline">
              Saved documents
            </Link>
          </div>
          <h2 className="text-3xl font-bold">Integrations</h2>
          <p className={quiet}>Manage connections for {accountEmail}.</p>
          <nav
            aria-label="Integration settings"
            className="flex flex-wrap gap-4 border-b"
          >
            {(['connections', 'admin', 'activity'] as const)
              .filter((k) => k !== 'admin' || data.admin)
              .map((k) => (
                <button
                  key={k}
                  className={
                    'min-h-11 text-sm font-medium ' +
                    (view === k ? 'border-b-2 border-[var(--ax-primary)]' : '')
                  }
                  aria-current={view === k ? 'page' : undefined}
                  onClick={() => show(k)}
                >
                  {k === 'connections'
                    ? 'Connected apps'
                    : k === 'admin'
                    ? 'Administration'
                    : 'Activity'}
                </button>
              ))}
          </nav>
          {message && <p role="status">{message}</p>}
          {!data.deploymentEnabled && (
            <p>External access is disabled on this server.</p>
          )}
          {view === 'connections' && (
            <>
              {!data.authorizations.some((a) => a.userId === data.userId) && (
                <p>
                  No connected integrations yet. Connect an app below to choose
                  its permissions.
                </p>
              )}
              {connections(true)}
              <Card>
                <details>
                  <summary className="min-h-11 py-2 font-semibold">
                    Connect an integration
                  </summary>
                  <p>
                    Start the connection in your app, sign in to AxilDB and
                    review the requested permissions.
                  </p>
                  {data.clients
                    .filter((c) => c.type === 'PERSONAL' && c.enabled)
                    .map((client) => (
                      <Button
                        className="my-2 mr-2"
                        key={client.id}
                        onClick={() => begin({ kind: 'grant', client })}
                      >
                        {formatTypography(client.name)}
                      </Button>
                    ))}
                  <details>
                    <summary className="py-2">
                      Technical connection details
                    </summary>
                    <p>
                      REST <code>/api/v1/</code> · MCP <code>/mcp</code> ·{' '}
                      <a href="/api/v1/openapi.json" className="underline">
                        OpenAPI (requires authentication)
                      </a>
                    </p>
                  </details>
                </details>
              </Card>
            </>
          )}
          {view === 'admin' && data.admin && (
            <>
              {data.authorizations.some((a) => a.userId !== data.userId) && (
                <details>
                  <summary className="min-h-11 py-2 font-medium">
                    Connections for other accounts
                  </summary>
                  {connections(false)}
                </details>
              )}
              <Card>
                <h3 className="font-bold">Site integration policy</h3>
                <p className={quiet}>
                  {data.policy?.enabled ? 'Enabled' : 'Disabled'} · Affects
                  every connection on this server.
                </p>
                <button
                  className={link}
                  onClick={() => begin({ kind: 'policy' })}
                >
                  Edit site policy
                </button>
              </Card>
              <Card>
                <h3 className="font-bold">Registered clients</h3>
                <p className={quiet}>
                  Set the maximum access each app can request. OAuth clients
                  register when connecting. Review self-registered clients
                  before enabling access.
                </p>
                {data.clients.map((client) => (
                  <button
                    key={client.id}
                    className="flex w-full items-center justify-between gap-2 border-b py-3 text-left"
                    onClick={() => begin({ kind: 'client', client })}
                  >
                    <span>
                      {formatTypography(client.name)} ·{' '}
                      {client.enabled ? 'Enabled' : 'Disabled'}{' '}
                      <span className={quiet}>
                        {client.type} · {client.registrationSource}
                      </span>
                    </span>
                    <ChevronRight size={16} aria-hidden />
                  </button>
                ))}
                <button
                  className={link}
                  onClick={() => begin({ kind: 'client' })}
                >
                  Register a client
                </button>
              </Card>
            </>
          )}
          {view === 'activity' && (
            <Card>
              <h3 className="font-bold">Activity</h3>
              <div className="my-3 grid gap-3 sm:grid-cols-3">
                <Field
                  label="Operation"
                  value={activityFilter.operation}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setActivityFilter({
                      ...activityFilter,
                      operation: e.target.value,
                      offset: '0',
                    })
                  }
                />
                <Field label="Interface">
                  <select
                    className={control}
                    value={activityFilter.interface}
                    onChange={(e) =>
                      setActivityFilter({
                        ...activityFilter,
                        interface: e.target.value,
                        offset: '0',
                      })
                    }
                  >
                    <option value="">All</option>
                    {['REST', 'MCP', 'OAUTH', 'MANAGEMENT'].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Outcome">
                  <select
                    className={control}
                    value={activityFilter.outcome}
                    onChange={(e) =>
                      setActivityFilter({
                        ...activityFilter,
                        outcome: e.target.value,
                        offset: '0',
                      })
                    }
                  >
                    <option value="">All</option>
                    <option value="success">Success</option>
                    <option value="failure">Failure or denial</option>
                  </select>
                </Field>
                <Field
                  label="From date (UTC)"
                  type="date"
                  value={activityFilter.dateFrom}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setActivityFilter({
                      ...activityFilter,
                      dateFrom: e.target.value,
                      offset: '0',
                    })
                  }
                />
                <Field
                  label="Through date (UTC)"
                  type="date"
                  value={activityFilter.dateTo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setActivityFilter({
                      ...activityFilter,
                      dateTo: e.target.value,
                      offset: '0',
                    })
                  }
                />
                {data.admin && (
                  <Field
                    label="Actor account identifier"
                    value={activityFilter.actorId}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setActivityFilter({
                        ...activityFilter,
                        actorId: e.target.value,
                        offset: '0',
                      })
                    }
                  />
                )}
              </div>
              <Button
                onClick={() =>
                  setActivityFilter({
                    operation: '',
                    interface: '',
                    outcome: '',
                    authorizationId: '',
                    actorId: '',
                    dateFrom: '',
                    dateTo: '',
                    offset: '0',
                  })
                }
              >
                Clear filters
              </Button>
              {!data.activity.length && <p>No matching activity.</p>}
              {data.activity.map((r) => (
                <details key={r.id} className="border-b py-3 text-sm">
                  <summary>
                    {date(r.createdAt)} ·{' '}
                    {r.status === 401
                      ? 'Authentication failed'
                      : r.status === 403
                      ? 'Access denied'
                      : r.status >= 400
                      ? 'Request failed'
                      : 'Request received'}{' '}
                    ·{' '}
                    {data.operations.find((o) => o.id === r.operation)
                      ?.displayName ||
                      r.diagnostic?.method ||
                      r.operation.replaceAll('.', ' ')}
                    {r.diagnostic?.count !== undefined &&
                      ' · ' + r.diagnostic.count + ' tools'}
                  </summary>
                  <p>
                    {new Date(r.createdAt).toISOString()} · {r.interface} ·{' '}
                    {r.durationMs} ms ·{' '}
                    {r.interface === 'MCP' && !r.diagnostic
                      ? 'Recorded outcome '
                      : 'HTTP '}
                    {r.diagnostic?.http ?? r.status}
                  </p>
                  {r.diagnostic && (
                    <div className="my-2 space-y-1">
                      <p>
                        Method · <code>{r.diagnostic.method}</code>
                      </p>
                      {r.diagnostic.requested && (
                        <p>Requested version · {r.diagnostic.requested}</p>
                      )}
                      {r.diagnostic.header && (
                        <p>Protocol header · {r.diagnostic.header}</p>
                      )}
                      {r.diagnostic.negotiated && (
                        <p>Negotiated version · {r.diagnostic.negotiated}</p>
                      )}
                      {r.diagnostic.bytes !== undefined && (
                        <p>
                          Discovery response · {r.diagnostic.bytes} bytes before
                          compression
                        </p>
                      )}
                      {r.diagnostic.message && (
                        <p>
                          {r.diagnostic.message}{' '}
                          {r.diagnostic.code !== undefined && (
                            <code>{r.diagnostic.code}</code>
                          )}{' '}
                          · Outcome {r.status}
                        </p>
                      )}
                    </div>
                  )}
                  <code>
                    {r.operation} · {r.requestId}
                  </code>
                </details>
              ))}
              <div className="flex gap-2">
                <Button
                  disabled={!Number(activityFilter.offset)}
                  onClick={() =>
                    setActivityFilter({
                      ...activityFilter,
                      offset: String(
                        Math.max(0, Number(activityFilter.offset) - 50)
                      ),
                    })
                  }
                >
                  Previous
                </Button>
                <Button
                  disabled={!data.hasMore}
                  onClick={() =>
                    setActivityFilter({
                      ...activityFilter,
                      offset: String(Number(activityFilter.offset) + 50),
                    })
                  }
                >
                  Next
                </Button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
