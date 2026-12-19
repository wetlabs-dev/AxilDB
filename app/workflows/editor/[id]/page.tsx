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
  const where={collectionId,status:'ACTIVE'}
  const [locations,profiles,treatments,recipes,pref]=await Promise.all([
    prisma.location.findMany({where:{collectionId,status:'ACTIVE'},orderBy:{name:'asc'},select:{id:true,name:true},take:250}),
    prisma.inspectionProfile.findMany({where:{collectionId,archived:false},select:{id:true,name:true},take:250}),
    prisma.treatmentDefinition.findMany({where:{collectionId,active:true,archivedAt:null},select:{id:true,name:true},take:250}),
    prisma.substrateRecipeVersion.findMany({where:{...where,activeForRecipe:{collectionId,archivedAt:null}},
      select:{id:true,versionNumber:true,recipe:{select:{name:true}}},take:250}),
    prisma.emailPreference.findUnique({where:{userId:user.id},select:{timezone:true}})])
  return <section className="space-y-4">
    <Link className="underline" href={collectionPath(slug,'/workflows?tab=library')}>Protocol library</Link>
    <h1 className="font-serif text-3xl">Edit protocol</h1>
    <ProtocolEditor initial={draft} id={id} slug={slug} version={row.version} requestKey={randomUUID()}
      start={new Date().toISOString()} zone={timeZoneForPreference(pref)} options={{LOCATION:locations,PROFILE:profiles,
        TREATMENT:treatments,SUBSTRATE:recipes.map(r=>({id:r.id,name:r.recipe.name+' v'+r.versionNumber}))}}/>
  </section>
}
