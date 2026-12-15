'use client'
import {PermissionEditor} from './PermissionEditor'
import { useState } from 'react'
import { Card,Button } from '@/components/ui'
import { scopeLabels } from '@/components/IntegrationsPanel'
import { formatTypography } from '@/lib/typography'
import type { Grants } from '@/lib/integrations/contracts'
import type { operationMetadata } from '@/lib/integrations/registry'
export function OAuthConsentPanel({uid,email,clientName,redirectUri,unverified,operations,initialGrants}:{uid:string;email:string;clientName:string;redirectUri:string;unverified:boolean;operations:ReturnType<typeof operationMetadata>[];initialGrants:Grants}){
  const [grants,setGrants]=useState<Grants>(()=>Object.fromEntries(Object.entries(initialGrants).filter(([key])=>operations.some(op=>op.permission===key))))
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[review,setReview]=useState(false)
  async function decide(deny=false){setBusy(true);setError('');try{const response=await fetch(`/account/authorize/${encodeURIComponent(uid)}/decision`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deny,grants,days:30})});const body=await response.json();if(!response.ok)throw new Error(body.title||'Authorization could not be completed.');window.location.assign(body.location)}catch(value){setError(value instanceof Error?value.message:'Authorization could not be completed.');setBusy(false)}}
  return <div className="mx-auto max-w-3xl space-y-5">
    <h2 className="text-3xl font-bold">Authorize {formatTypography(clientName)}</h2>
    <Card><p>Signed in as {email}.</p><p>{unverified?'This application registered itself. Its name has not been independently verified.':'This application is registered with AxilDB.'}</p><p className="break-all text-sm">Return address: <code>{redirectUri}</code></p><p>This connection can use only the operations and resources you approve. Authorization lasts up to 30 days and can be changed or revoked in Account → Integrations.</p></Card>
    <p role="alert">{error}</p>
    {!review&&<PermissionEditor operations={operations} initial={initialGrants} value={grants} change={setGrants}/>}
    {review && <Card><h3 className="font-bold">Review selected access</h3><ul className="my-3 list-disc pl-5">{Object.entries(grants).map(([permission,scopes])=><li key={permission}>{operations.find(op=>op.permission===permission)?.displayName}: {scopes.map(scope=>`${scopeLabels[scope.type]}${'ids' in scope?` (${scope.ids.length} selected)`:''}${scope.type==='location'&&scope.includeDescendants?', including descendants':''}`).join('; ')}</li>)}</ul><p>Unselected permissions remain denied. Broad scopes include future eligible resources; new operations are never granted automatically.</p><Button disabled={busy} onClick={()=>void decide()}>Authorize connection</Button><Button className="ml-2" disabled={busy} onClick={()=>setReview(false)}>Edit selection</Button></Card>}
    <div className="flex flex-wrap gap-3">{!review&&<Button disabled={busy} onClick={()=>setReview(true)}>Review access</Button>}<Button disabled={busy} onClick={()=>void decide(true)}>Deny</Button></div>
  </div>
}
