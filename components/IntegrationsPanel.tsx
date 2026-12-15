'use client'

import { useEffect, useState } from 'react'
import {PermissionEditor} from './PermissionEditor'
import Link from 'next/link'
import { Button, Card, Field } from '@/components/ui'
import { formatTypography } from '@/lib/typography'
import { formatDate, defaultTimeZone } from '@/lib/time'
import type { Grants, ResourceScope } from '@/lib/integrations/contracts'
import type { managementData } from '@/lib/integrations/management'

type Data = Awaited<ReturnType<typeof managementData>>
type Overview = Extract<Data, { userId: string }>
type Client = Overview['clients'][number]
type Authorization = Overview['authorizations'][number]
export const scopeLabels = { site: 'All currently accessible collections', collection: 'Selected collections', location: 'Selected locations', resource: 'Selected plant instances', self: 'This account', global: 'Shared botanical reference data' }
const control = 'ax-control w-full rounded-md border p-2'
const date = (value: Date | string | null) => value ? formatDate(new Date(value), defaultTimeZone()) : 'Never'

export function ScopePicker({ scope, onChange }: { scope: ResourceScope; onChange: (scope: ResourceScope) => void }) {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<{ id: string; name: string; collection?: { name: string } }[]>([])
  const scopeType = scope.type
  useEffect(() => {
    if (!['collection', 'location', 'resource'].includes(scopeType)) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fetch(`/api/integrations/manage?kind=${scopeType}&q=${encodeURIComponent(query)}`, { signal: controller.signal }).then(r => r.json()).then(result => setItems(result.items || [])).catch(() => {})
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [scopeType, query])
  if (!('ids' in scope)) return null
  return <div className="space-y-2">
    <Field label="Search eligible resources" value={query} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)} />
    <div className="max-h-44 overflow-y-auto rounded border p-2">
      {items.map(item => <label key={item.id} className="flex items-start gap-2 py-1 text-sm">
        <input type="checkbox" checked={scope.ids.includes(item.id)} onChange={e => onChange({ ...scope, ids: e.target.checked ? [...scope.ids, item.id] : scope.ids.filter(id => id !== item.id) })} />
        <span>{formatTypography(item.name)}{item.collection ? ` · ${formatTypography(item.collection.name)}` : ''}</span>
      </label>)}
      {!items.length && <p className="text-sm">No matching resources.</p>}
    </div>
    <p className="text-sm">{scope.ids.length} selected. Search results show up to 100 matches.</p>
    {scope.ids.filter(id => !items.some(item => item.id === id)).map(id => <label key={id} className="flex gap-2 break-all text-sm"><input type="checkbox" checked onChange={() => onChange({ ...scope, ids: scope.ids.filter(value => value !== id) })} /><code>{id}</code></label>)}
    {scope.type === 'location' && <label className="flex gap-2 text-sm"><input type="checkbox" checked={scope.includeDescendants} onChange={e => onChange({ ...scope, includeDescendants: e.target.checked })} />Include descendant locations</label>}
  </div>
}
export function newScope(type: ResourceScope['type']): ResourceScope {
  return type === 'location' ? { type, ids: [], includeDescendants: false } : type === 'collection' || type === 'resource' ? { type, ids: [] } : { type }
}
export function IntegrationsPanel({ accountEmail }: { accountEmail: string }) {
  const [data, setData] = useState<Overview>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<Client>()
  const [editing, setEditing] = useState<Authorization>()
  const [grants, setGrants] = useState<Grants>({})
  const [days, setDays] = useState(30)

  const [review, setReview] = useState(false)
  const [token, setToken] = useState('')
  const [activityFilter, setActivityFilter] = useState({ operation: '', interface: '', outcome: '', authorizationId: '', actorId: '', dateFrom: '', dateTo: '', offset: '0' })
  async function load() {
    const response = await fetch(`/api/integrations/manage?${new URLSearchParams(activityFilter)}`)
    const result = await response.json()
    if (!response.ok) throw new Error(result.title || 'Unable to load integrations.')
    setData(result)
  }
  useEffect(() => { void load().catch(error => setMessage(error.message)) }, [activityFilter]) // eslint-disable-line react-hooks/exhaustive-deps
  async function save(body: unknown) {
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/integrations/manage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.title || 'Unable to save changes.')
      if (result.token) setToken(result.token)
      setMessage('Changes saved.'); setSelected(undefined); setEditing(undefined); setReview(false)
      await load()
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to save changes.') }
    finally { setBusy(false) }
  }
  function start(client: Client, authorization?: Authorization) {
    setSelected(client); setEditing(authorization); setGrants(authorization ? JSON.parse(authorization.grantsJson) : {}); setReview(false); setDays(authorization && client.type === 'OAUTH' ? Math.max(1, Math.min(30, Math.ceil((new Date(authorization.expiresAt).getTime() - Date.now()) / 86400000))) : 30)
  }
  if (!data) return <p role="status">{message || 'Loading integrations…'}</p>
  const maximum: string[] = selected ? JSON.parse(selected.maxPermissions) : []
  const available = data.operations.filter(op => maximum.includes(op.permission))
  const disabled:string[]=JSON.parse(data.policy?.disabledOperations||'[]')
  return <div className="space-y-6">
    <Link href="/account" className="underline">Back to account</Link>
    <h2 className="text-3xl font-bold">Integrations</h2>
    <Link href="/account/integrations/documents" className="underline">Saved documents</Link>
    <p>Manage integration access as {accountEmail}. Each permission has its own resource scope. Your current collection access always limits what a client can read.</p>
    <p role="status" aria-live="polite">{message}</p>
    {token && <Card><h3 className="font-bold">Copy your personal access token</h3><p>This token is shown once. Store it securely and send it only in the Authorization header.</p><code className="block break-all py-3">{token}</code><Button onClick={() => setToken('')}>I have saved the token</Button></Card>}
    <Card><h3 className="font-bold">Connection details</h3><p>REST: <code>/api/v1/</code> · MCP: <code>/mcp</code> · <a className="underline" href="/api/v1/openapi.json">OpenAPI (bearer authentication required)</a></p><p>Connect your client to the MCP endpoint, sign in with your existing AxilDB account, and review the requested access.</p>

    </Card>
    <Card><h3 className="mb-3 font-bold">Authorized integrations</h3>
      {!data.authorizations.length && <p>No authorizations yet.</p>}
      <div className="space-y-3">{data.authorizations.map(row => <div key={row.id} className="rounded border p-3">
        <h4 className="font-semibold">{formatTypography(row.client.name)} · {row.client.type}</h4>
        <p className="text-sm">{row.needsReauthorization ? 'Reconnect through your client' : row.revokedAt ? 'Revoked' : new Date(row.expiresAt) <= new Date() ? 'Expired' : 'Active'} · {Object.keys(JSON.parse(row.grantsJson)).length} permissions · Created {date(row.createdAt)} · Expires {date(row.expiresAt)} · Last used {date(row.lastUsedAt)}</p>
        {data.admin && <p className="break-all text-sm">Account: <code>{row.userId}</code></p>}
        <div className="mt-2 flex flex-wrap gap-2">{row.userId === data.userId && data.clients.find(client => client.id === row.clientId) && <Button onClick={() => start(data.clients.find(client => client.id === row.clientId)!, row)}>Review permissions and scopes</Button>}
          {!row.revokedAt && <Button disabled={busy} onClick={() => void save({ action: 'revoke', id: row.id })}>Revoke authorization</Button>}
          <Button onClick={() => setActivityFilter({ ...activityFilter, authorizationId: row.id, offset: '0' })}>View activity</Button>
        </div>
      </div>)}</div>
    </Card>
    <Card><h3 className="mb-3 font-bold">Authorize a client</h3><div className="flex flex-wrap gap-2">{data.clients.filter(client => client.enabled && client.type === 'PERSONAL').map(client => <Button key={client.id} onClick={() => start(client)}>{formatTypography(client.name)}</Button>)}</div></Card>
    {selected && <Card><h3 className="text-xl font-bold">{editing ? 'Review access for' : 'Authorize'} {formatTypography(selected.name)}</h3><p>{formatTypography(selected.description || '')}</p><p>Account: {accountEmail} · Only explicitly selected operations and resources</p>
      <Field label="Authorization duration in days" type="number" min={1} max={selected.type === 'OAUTH' ? 30 : 365} value={days} onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setDays(Number(e.target.value)); setReview(false) }} />
      <div className="my-3 flex flex-wrap gap-2"><Button onClick={() => { setGrants(Object.fromEntries(available.filter(op => ['site.info.read', 'account.profile.read'].includes(op.id)).map(op => [op.permission, [{ type: 'self' }]]))); setReview(false) }}>Minimal connection preset</Button><Button onClick={() => { setGrants({}); setReview(false) }}>Disable all permissions</Button></div>
      <PermissionEditor key={editing?.id||selected.id} operations={data.operations.filter(o=>maximum.includes(o.id)||grants[o.id])} initial={JSON.parse(editing?.grantsJson||'{}')} value={grants} change={next=>{setGrants(next);setReview(false)}} blocked={data.operations.filter(o=>!data.policy?.enabled||!selected.enabled||disabled.includes(o.id)||!maximum.includes(o.id)).map(o=>o.id)}/>
      <p className="my-3 text-sm">Broad scopes include future resources that you can view. New operation permissions remain denied until you explicitly grant them. Location descendants are included only when selected.</p>
      {review ? <div className="space-y-3 rounded border p-3"><h4 className="font-bold">Confirm access for {formatTypography(selected.name)}</h4><p>{Object.keys(grants).length} explicit permissions for {days} days. Saving replaces this authorization’s current grants.</p>
        <ul className="list-disc pl-5">{Object.entries(grants).map(([key, scopes]) => <li key={key}>{available.find(op => op.permission === key)?.displayName || key}: {scopes.map(scope => `${scopeLabels[scope.type]}${'ids' in scope ? ` (${scope.ids.length})` : ''}${scope.type === 'location' && scope.includeDescendants ? ', including descendants' : ''}`).join('; ')}</li>)}</ul>
        <Button disabled={busy} onClick={() => void save({ action: 'authorize', clientId: selected.id, ...(editing ? { id: editing.id, version: editing.version } : {}), grants, days })}>Confirm authorization</Button>
      </div> : <Button onClick={() => setReview(true)}>Review final authorization</Button>}
      <Button disabled={busy} className="ml-2" onClick={() => void save({ action: 'deny', clientId: selected.id })}>Deny and close</Button>
    </Card>}
    {data.admin && <>
      <Card><h3 className="font-bold">Site integration policy</h3><p>This control applies to every client. The deployment must also enable the external API.</p>
        <PolicyForm key={JSON.stringify(data.policy)} data={data} busy={busy} save={save}/>
      </Card>
      <Card><h3 className="font-bold">Registered clients</h3><p>OAuth clients register through the connection flow and are unverified until you review them. Disable a client here to block all its authorizations.</p>
        {[...data.clients, undefined].map(client => <details key={client?.id || 'new'} className="my-3 rounded border p-3"><summary className="cursor-pointer font-semibold">{client ? formatTypography(client.name) : 'Register a client'}</summary><ClientForm key={`${client?.id}-${client?.maxPermissions}-${client?.enabled}`} client={client} operations={data.operations} busy={busy} save={save} /></details>)}
      </Card>
    </>}
    <Card><h3 className="font-bold">Activity</h3><div className="my-3 grid gap-3 sm:grid-cols-3">
      <Field label="Operation" value={activityFilter.operation} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setActivityFilter({ ...activityFilter, operation: e.target.value, offset: '0' })} />
      <Field label="Interface"><select className={control} value={activityFilter.interface} onChange={e => setActivityFilter({ ...activityFilter, interface: e.target.value, offset: '0' })}><option value="">All</option>{['REST', 'MCP', 'OAUTH', 'MANAGEMENT'].map(value => <option key={value}>{value}</option>)}</select></Field>
      <Field label="Outcome"><select className={control} value={activityFilter.outcome} onChange={e => setActivityFilter({ ...activityFilter, outcome: e.target.value, offset: '0' })}><option value="">All</option><option value="success">Success</option><option value="failure">Failure or denial</option></select></Field>
      <Field label="From date (UTC)" type="date" value={activityFilter.dateFrom} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setActivityFilter({ ...activityFilter, dateFrom: e.target.value, offset: '0' })} />
      <Field label="Through date (UTC)" type="date" value={activityFilter.dateTo} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setActivityFilter({ ...activityFilter, dateTo: e.target.value, offset: '0' })} />
      {data.admin && <Field label="Actor account identifier" value={activityFilter.actorId} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setActivityFilter({ ...activityFilter, actorId: e.target.value, offset: '0' })} />}
    </div><Button onClick={() => setActivityFilter({ operation: '', interface: '', outcome: '', authorizationId: '', actorId: '', dateFrom: '', dateTo: '', offset: '0' })}>Clear filters</Button>
      <div className="my-3 space-y-2">{data.activity.map(row => <div key={row.id} className="break-words rounded border p-2 text-sm"><p>{date(row.createdAt)} · {row.interface} · {row.operation} · Status {row.status}</p><code className="break-all">{row.requestId}</code></div>)}</div>
      <div className="flex gap-2"><Button disabled={!Number(activityFilter.offset)} onClick={() => setActivityFilter({ ...activityFilter, offset: String(Math.max(0, Number(activityFilter.offset) - 50)) })}>Previous</Button><Button disabled={!data.hasMore} onClick={() => setActivityFilter({ ...activityFilter, offset: String(Number(activityFilter.offset) + 50) })}>Next</Button></div>
    </Card>
  </div>
}
function ClientForm({ client, operations, busy, save }: { client?: Client; operations: Overview['operations']; busy: boolean; save: (body: unknown) => Promise<void> }) {
  const initial=flags(JSON.parse(client?.maxPermissions||'[]'))
  const [value,change]=useState(initial)
  const [open,setOpen]=useState(false)
  if(!open)return <button type="button" className="my-3 rounded border p-2" onClick={()=>setOpen(true)}>Edit client policy</button>
  return <form className="mt-3 space-y-3"  onSubmit={e => { e.preventDefault(); const form = new FormData(e.currentTarget); if(!confirm("Save this client ceiling? Existing grants may become effective or blocked."))return; void save({ action: 'client',expected:client?.revision, ...(client ? { id: client.id } : {}), name: form.get('name'), description: form.get('description'), type: form.get('type'), oauthClientId: form.get('oauthClientId') || null, enabled: form.has('enabled'), maxPermissions: Object.keys(value) }) }}>
    <Field label="Client name" name="name" required maxLength={100} defaultValue={client?.name} />
    <Field label="Description" name="description" maxLength={500} defaultValue={client?.description} />
    <input type="hidden" name="type" value={client?.type || 'PERSONAL'} /><p>Client type: {client?.type || 'PERSONAL'}</p>
    <Field label="OAuth client identifier (empty for personal tokens)" name="oauthClientId" maxLength={500} defaultValue={client?.oauthClientId} readOnly={Boolean(client)} />
    <label className="flex gap-2"><input type="checkbox" name="enabled" defaultChecked={client?.enabled ?? true} />Client enabled</label>
    <h4>Maximum permitted operations</h4><PermissionEditor operations={operations} binary initial={initial} value={value} change={change}/>
    <Button disabled={busy}>Save client</Button>
  </form>
}

function flags(ids:string[]):Grants{return Object.fromEntries(ids.map(id=>[id,[{type:'self'}]]))}
function PolicyForm({data,busy,save}:{data:Overview;busy:boolean;save:(body:unknown)=>Promise<void>}){
 const initial=flags(data.operations.map(o=>o.id).filter(id=>!JSON.parse(data.policy?.disabledOperations||'[]').includes(id)))
 const [value,change]=useState(initial)
 const [enabled,toggle]=useState(data.policy?.enabled??false)
 const [open,setOpen]=useState(false)
 if(!open)return <button type="button" className="my-3 rounded border p-2" onClick={()=>setOpen(true)}>Edit site policy</button>
 return <form onSubmit={e=>{e.preventDefault();if(confirm('Save changes for all clients? Existing grants may become effective or blocked.'))void save({action:'policy',expected:data.policyRevision,enabled,disabledOperations:data.operations.filter(o=>!value[o.id]).map(o=>o.id)})}}>
 <label><input type="checkbox" checked={enabled} onChange={e=>toggle(e.target.checked)}/> Enable external integrations</label>
 <p>Checked operations are allowed by site policy. Clients and users still need their own permissions.</p>
 <PermissionEditor operations={data.operations} binary initial={initial} value={value} change={change}/>
 <Button disabled={busy}>Save site policy</Button></form>
}
