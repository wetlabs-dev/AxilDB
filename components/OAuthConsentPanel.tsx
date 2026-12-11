'use client'
import { useState } from 'react'
import { Card,Button,Field } from '@/components/ui'
import { ScopePicker,newScope,scopeLabels } from '@/components/IntegrationsPanel'
import { formatTypography } from '@/lib/typography'
import type { Grants,ResourceScope } from '@/lib/integrations/contracts'
import type { operationMetadata } from '@/lib/integrations/registry'
export function OAuthConsentPanel({uid,email,clientName,redirectUri,unverified,operations,initialGrants}:{uid:string;email:string;clientName:string;redirectUri:string;unverified:boolean;operations:ReturnType<typeof operationMetadata>[];initialGrants:Grants}){
  const [grants,setGrants]=useState<Grants>(()=>Object.fromEntries(Object.entries(initialGrants).filter(([key])=>operations.some(op=>op.permission===key))))
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[review,setReview]=useState(false)
  function change(permission:string,scopes?:ResourceScope[]){setReview(false);setGrants(previous=>{const next={...previous};if(scopes)next[permission]=scopes;else delete next[permission];return next})}
  async function decide(deny=false){setBusy(true);setError('');try{const response=await fetch(`/account/authorize/${encodeURIComponent(uid)}/decision`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deny,grants,days:30})});const body=await response.json();if(!response.ok)throw new Error(body.title||'Authorization could not be completed.');window.location.assign(body.location)}catch(value){setError(value instanceof Error?value.message:'Authorization could not be completed.');setBusy(false)}}
  return <div className="mx-auto max-w-3xl space-y-5">
    <h2 className="text-3xl font-bold">Authorize {formatTypography(clientName)}</h2>
    <Card><p>Signed in as {email}.</p><p>{unverified?'This application registered itself. Its name has not been independently verified.':'This application is registered with AxilDB.'}</p><p className="break-all text-sm">Return address: <code>{redirectUri}</code></p><p>This connection can use only the operations and resources you approve. Authorization lasts up to 30 days and can be changed or revoked in Account → Integrations.</p></Card>
    <p role="alert">{error}</p>
    {!review && operations.map(op=><Card key={op.id}>
      <label className="flex gap-2 font-semibold"><input type="checkbox" checked={Boolean(grants[op.permission])} onChange={e=>change(op.permission,e.target.checked?[newScope(op.supportedScopes.includes('collection')?'collection':op.supportedScopes[0])]:undefined)} />{op.displayName}</label>
      <p className="my-2 text-sm">{op.description} · {op.accessType === 'write' ? 'Can change records' : 'Read only'} · {op.riskLevel} risk</p>
      {grants[op.permission]?.map((scope,index)=><div key={index} className="my-3 space-y-2 rounded border p-3"><Field label="Resource scope"><select className="ax-control w-full rounded border p-2" value={scope.type} onChange={e=>change(op.permission,grants[op.permission].map((old,i)=>i===index?newScope(e.target.value as ResourceScope['type']):old))}>{op.supportedScopes.map(type=><option key={type} value={type}>{scopeLabels[type]}</option>)}</select></Field><ScopePicker scope={scope} onChange={value=>change(op.permission,grants[op.permission].map((old,i)=>i===index?value:old))}/></div>)}
    </Card>)}
    {review && <Card><h3 className="font-bold">Review selected access</h3><ul className="my-3 list-disc pl-5">{Object.entries(grants).map(([permission,scopes])=><li key={permission}>{operations.find(op=>op.permission===permission)?.displayName}: {scopes.map(scope=>`${scopeLabels[scope.type]}${'ids' in scope?` (${scope.ids.length} selected)`:''}${scope.type==='location'&&scope.includeDescendants?', including descendants':''}`).join('; ')}</li>)}</ul><p>Unselected permissions remain denied. Broad scopes include future eligible resources; new operations are never granted automatically.</p><Button disabled={busy} onClick={()=>void decide()}>Authorize connection</Button><Button className="ml-2" disabled={busy} onClick={()=>setReview(false)}>Edit selection</Button></Card>}
    <div className="flex flex-wrap gap-3">{!review&&<Button disabled={busy} onClick={()=>setReview(true)}>Review access</Button>}<Button disabled={busy} onClick={()=>void decide(true)}>Deny</Button></div>
  </div>
}
