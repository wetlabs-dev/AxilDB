import {requireUser} from '@/lib/auth'
import {prisma} from '@/lib/prisma'
import {browserArtifact} from '@/lib/integrations/document-browser'
import {formatDateTime,timeZoneForPreference} from '@/lib/time'
import Link from 'next/link'
export const dynamic='force-dynamic'
export default async function Documents(){
 const user=await requireUser()
 const zone=timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:user.id}}))
 const rows=await prisma.integrationMutationPreview.findMany({where:{userId:user.id,operation:'documents.artifacts.queue',expiresAt:{gt:new Date()}},select:{id:true},orderBy:{createdAt:'desc'},take:20})
 const items=[]
 for(const row of rows){
 const item=await browserArtifact(user,row.id,false).catch(()=>null)
 if(item&&'status' in item)items.push(item)
 }
 return <main className="mx-auto max-w-3xl space-y-5 p-4">
 <Link className="underline" href="/account/integrations">Integrations</Link>
 <h1 className="text-3xl font-bold">Saved documents</h1>
 <p>Recent private reports expire after seven days. Refresh to check progress. Generate a new preview to save another version.</p>
 {!items.length&&<p>No accessible documents in the latest 20 requests.</p>}
 {items.map(item=><article className="space-y-2 rounded border p-4" key={item.id}>
 <h2 className="text-xl font-semibold capitalize">{item.kind} · {item.status}</h2>
 <p>{formatDateTime(new Date(item.createdAt),zone)} · Expires {formatDateTime(new Date(item.expiresAt),zone)}</p>
 <p>{item.plantInstanceIds.length + (item.options.recordIds?.length ?? 0) + (item.kind==='labels' ? item.options.locationIds?.length ?? 0 : 0)} selected</p>
 {item.failure&&<p>{item.failure}</p>}
 {item.predecessorId&&<p>Previous request · <code>{item.predecessorId}</code></p>}
 {item.sha256&&<details><summary>Content checksum</summary><code className="break-all">{item.sha256}</code></details>}
 {item.status==='completed'&&<a className="underline" href={'/account/integrations/documents/'+item.id}>Download {item.mimeType==='text/csv'?'CSV':'PDF'}</a>}
 </article>)}</main>
}
