import { referenceOptions } from '@/lib/protocols/reference-options'
import Link from 'next/link'
import { randomUUID } from 'node:crypto'
import { workflowMember } from '@/lib/protocols/access'
import { prisma } from '@/lib/prisma'
import { collectionPath } from '@/lib/collections'
import { timeZoneForPreference } from '@/lib/time'
import { editorDraftSchema } from '@/lib/protocols/definition'
import { ProtocolEditor } from '@/components/workflows/ProtocolEditor'

export default async function Editor({params}:{params:Promise<{id:string}>}){
  const {collection:{id:collectionId,slug},user}=await workflowMember('MANAGER')
  const {id}=await params
  const row=await prisma.protocol.findFirstOrThrow({where:{id,collectionId,archivedAt:null}})
  const draft=editorDraftSchema.parse({...row.draft as object,name:row.name,kind:row.kind})
  const [options,pref]=await Promise.all([
    referenceOptions(prisma,{id:collectionId,slug},draft.parameters,true),
    prisma.emailPreference.findUnique({where:{userId:user.id},select:{timezone:true}})])
  return <section className="space-y-4">
    <Link className="underline" href={collectionPath(slug,'/workflows?tab=library')}>Protocol library</Link>
    <h1 className="font-serif text-3xl">Edit protocol</h1>
    <ProtocolEditor initial={draft} id={id} slug={slug} version={row.version} requestKey={randomUUID()}
      start={new Date().toISOString()} zone={timeZoneForPreference(pref)} options={options}/>
  </section>
}
