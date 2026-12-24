'use server'

import { recordInspection } from '@/lib/protocols/inspection-record'
import { recipeDraft } from '@/lib/protocols/recipe-draft'
import { previewBulk,commitBulk } from '@/lib/protocols/bulk'
import { responsibleMembers } from '@/lib/protocols/responsibility'
import { revalidatePath } from 'next/cache'
import { workflowMember } from '@/lib/protocols/access'
import { acknowledgeInterruption, legacyReviewRequest, retireLegacyRun } from '@/lib/protocols/legacy'
import { prisma } from '@/lib/prisma'
import { collectionPath } from '@/lib/collections'

import { referenceKinds,referencePage,type ReferenceKind } from '@/lib/protocols/reference-options'

export async function searchProtocolReferences(slug:string,kind:ReferenceKind,term:string,page:number,id?:string){
  if(typeof slug!=='string'||!slug||!referenceKinds.includes(kind)||typeof term!=='string'||term.length>160||
    !Number.isSafeInteger(page)||page<0||page>99999||(id!==undefined&&(typeof id!=='string'||!id||id.length>100))) throw Error('Invalid reference search')
  const {collection}=await workflowMember('GARDENER',slug)
  return referencePage(prisma,collection.id,kind,term.trim(),page,id?[id]:undefined)
}

export async function findEnrollmentAccessions(slug:string, term:string){
  if(typeof slug!=='string'||!slug||typeof term!=='string'||term.length>160) throw Error('Invalid search')
  const {collection}=await workflowMember('GARDENER',slug)
  return prisma.plantInstance.findMany({
    where:{collectionId:collection.id,status:'ACTIVE',plantId:{contains:term,mode:'insensitive'}},
    orderBy:[{plantId:'asc'},{id:'asc'}],take:101,select:{plantId:true,id:true,plantDefinitionId:true},
  })
}

export async function enrollmentFilterPage(slug:string, kind:'LOCATION'|'TAG', after:{name:string;id:string}){
  if(typeof slug!=='string'||!slug||(kind!=='LOCATION'&&kind!=='TAG')||
    typeof after?.name!=='string'||typeof after.id!=='string'||!after.id) throw Error('Invalid enrollment filter')
  const {collection}=await workflowMember('GARDENER',slug)
  const collectionWhere={collectionId:collection.id,OR:[{name:{gt:after.name}},{name:after.name,id:{gt:after.id}}]}
  const orderBy=[{name:'asc' as const},{id:'asc' as const}]
  return kind==='LOCATION'
    ?prisma.location.findMany({where:{...collectionWhere,status:'ACTIVE'},orderBy,take:101,select:{id:true,name:true,code:true}})
    :prisma.plantTag.findMany({where:{...collectionWhere,active:true,archivedAt:null},orderBy,take:101,select:{id:true,name:true,slug:true}})
}

export async function reviewLegacyRun(form: FormData) {
  const {collectionSlug,disposition,...request}=legacyReviewRequest(form)
  const { collection, user } = await workflowMember('MANAGER', collectionSlug)
  const review = disposition === 'acknowledge' ? acknowledgeInterruption : retireLegacyRun
  await prisma.$transaction(tx => review(tx, {
    collectionId: collection.id, userId: user.id, ...request,
  }), { isolationLevel: 'Serializable' })
  revalidatePath(collectionPath(collection.slug, '/workflows'), 'layout')
}

import { redirect } from 'next/navigation'
import { editProtocol, transaction } from '@/lib/protocols/store'
import { treatmentExample } from '@/lib/protocols/starters'
import { editorDraftSchema, validateDefinition } from '@/lib/protocols/definition'
import { treatmentConflict } from '@/lib/protocols/treatment-conflict'
import { activate, previewEnrollment } from '@/lib/protocols/enrollment'
import { resolveCorrection } from '@/lib/protocols/corrections'
import { migrate } from '@/lib/protocols/migrate'
import { resolveEvidence } from '@/lib/protocols/events'
import { decide } from '@/lib/protocols/engine'

// Return only validation messages intended for the signed-in operator. Redirects,
// authorization failures and infrastructure errors stay with the server.
const previewMessages=new Set([
  'Check the documented minimum application interval.',
  'This regimen exceeds the configured application limit.',
  'Review instructions, method and active products before enrollment.',
  'Review the documented dose, product quantity and reference volume before enrollment.',
  'Review existing treatment plans.',
  treatmentConflict,
  'Resolve blocking treatment warnings before activation.',
  'No eligible accessions selected.',
  'Select at most 100 accessions.',
  'Narrow the location selection.',
  'Review concurrent enrollments first.',
  'The selection could not be resolved in this collection.',
  'Campaign settings changed.',
  'Review the current published revision.',
  'Select an active gardener or manager.',
  'Enter a complete member code.',
  'Select a unique eligible member.',
])

export async function previewAction(form:FormData) {
  if(form.get('mode')!=='preview') throw Error('Enrollment preview required.')
  const by=form.get('by')
  if(by==='ACCESSION'&&!form.getAll('plant').length) return 'Select at least one accession.'
  if(by==='LOCATION'&&!form.get(by)) return 'Choose a location.'
  if(by==='TAG'&&!form.get(by)) return 'Choose a tag.'
  if(by==='DEFINITION'&&!form.get(by)) return 'Choose an accession to identify the definition.'
  try {
    await protocolAction(form)
  } catch(error) {
    if(error instanceof Error){
      if(previewMessages.has(error.message)) return error.message
      if(error.message.startsWith('Unavailable collection reference for '))
        return 'Choose an available collection record for “'+error.message.slice('Unavailable collection reference for '.length)+'”.'
      if(error.message.startsWith('Invalid value for ')) return 'Check the value for “'+error.message.slice('Invalid value for '.length)+'”.'
    }
    throw error
  }
}

export async function protocolAction(form:FormData) {
  const field=(key:string)=>String(form.get(key)??'')
  const context=await workflowMember('GARDENER',field('collectionSlug'))
  const {collection,user}=context
  const actor={collectionId:collection.id,userId:user.id}
  const root=collectionPath(collection.slug,'/workflows')
  const key=field('requestKey')
  const now=new Date()
  async function selectedMember(){
    const selected=field('assigneeId')
    if(selected==='unassigned') return null
    if(!selected) throw Error('Choose a responsible member or explicitly select Unassigned.')
    if(selected!=='code') return selected
    const code=field('memberCode').trim()
    if(!/^[a-zA-Z0-9]{10}$/.test(code)) throw Error('Enter a complete member code.')
    const matches=await prisma.collectionMembership.findMany({where:{...responsibleMembers(collection.id),
      id:{endsWith:code}},select:{userId:true},take:2})
    if(matches.length!==1) throw Error('Select a unique eligible member.')
    return matches[0].userId
  }
  let destination=root
  switch(field('mode')){
    case 'bulkPreview':
    case 'bulkCommit': {
      const options=form.getAll('enrollmentChoice')
      try {
        if(field('mode')==='bulkPreview'){
          const command=field('command')
          const targets=options.map(t=>JSON.parse(String(t)))
          const input={campaignId:field('campaign'),targets,command,
            ...(command==='ASSIGN'?{assigneeId:await selectedMember()}:{reason:field('reason')})}
          await transaction(prisma,db=>previewBulk(db,actor,key,input,now))
          destination=root+'?review='+encodeURIComponent(key)
        }else{
          if(field('confirm')!=='on') throw Error('Review required.')
          await transaction(prisma,db=>commitBulk(db,actor,field('review'),now))
          destination=root+'?review='+encodeURIComponent(field('review'))
        }
      }catch(error){
        const code=field('mode')!=='bulkPreview'?'changed':!options.length?'empty':
          field('command')!=='ASSIGN'&&!field('reason').trim()?'reason':'changed'
        console.warn('Campaign change rejected',code,error instanceof Error?error.name:'unknown')
        destination=root+'?campaign='+encodeURIComponent(field('campaign'))+'&selectionError='+code
      }
      break
    }
    case 'recipeDraft': {
      const saved=await transaction(prisma,db=>recipeDraft(db,actor,key,field('id')))
      destination=root+'/editor/'+encodeURIComponent(saved.id)
      break
    }
    case 'edit': {
      const operation=field('operation')
      if(operation==='DELETE'&&field('confirmDelete')!=='yes') throw Error('Confirm deletion of the unused draft.')
      if(operation==='CREATE'){
        const name=field('name'),kind=field('kind')
        const draft=editorDraftSchema.parse({
          ...(kind==='TREATMENT'?treatmentExample():{
            stages:[{key:'start',title:'First stage',manual:true,next:'complete'}]
          }),kind,name,category:'',description:'',outcome:''
        })
        const saved=await transaction(prisma,db=>editProtocol(db,actor,key,{operation,name,kind,draft}))
        destination=root+'/editor/'+encodeURIComponent(saved.id)
        break
      }
      const input=operation==='STARTER'?{operation,index:Number(field('index'))}:
        {operation,id:field('id'),version:Number(field('version')),...(operation==='SAVE'?
          {name:field('name'),draft:editorDraftSchema.parse(JSON.parse(field('definition')))}:{})}
      destination=root+'?tab=library'
      try{
        await transaction(prisma,db=>editProtocol(db,actor,key,input))
      }catch(error){
        if(operation!=='PUBLISH'||!(error instanceof Error)) throw error
        if(error.message==='This regimen exceeds the configured application limit.') destination+='&publication=count'
        else if(error.message==='Check the documented minimum application interval.') destination+='&publication=interval'
        else if(error.message.startsWith('Unavailable collection reference for ')) destination+='&publication=reference'
        else if(error.message==='Review the documented dose, product quantity and reference volume before enrollment.') destination+='&publication=dose'
        else if(error.message==='Review instructions, method and active products before enrollment.') destination+='&publication=product'
        else throw error
      }
      break
    }
    case 'preview':
    case 'activate': {
      try{
      if(field('mode')==='preview'){
      const by=field('by')
      const targets=by==='ACCESSION'?{by,ids:form.getAll('plant')}:
        {by,id:field(by),...(by==='LOCATION'?{descendants:form.has('descendants')}:{})}
      const assigneeId=(await selectedMember())??undefined
      await transaction(prisma,async db=>{
        const campaignId=field('campaignId')||undefined
        const revisionId=field('revisionId')
        if(campaignId&&by!=='ACCESSION') throw Error('Check each accession to add.')
        const original=campaignId?await db.protocolCampaign.findFirstOrThrow({
          where:{id:campaignId,collectionId:collection.id,revisionId},select:{title:true,parameters:true}}):null
        const values:Record<string,string|number|boolean>={}
        if(!original){
          const revision=await db.protocolRevision.findFirstOrThrow({where:{id:revisionId,collectionId:collection.id},select:{definition:true}})
          for(const p of validateDefinition(revision.definition).parameters){
            const raw=field('param.'+p.key)
            if(!raw) continue
            values[p.key]=['INTEGER','DURATION','DECIMAL'].includes(p.type)?Number(raw):
              p.type==='BOOLEAN'&&['true','false'].includes(raw)?raw==='true':raw
          }
        }
        const singlePlan=field('singlePlan')==='1'?{conditionId:field('condition')||undefined,description:field('description')||undefined}:undefined
        return previewEnrollment(db,actor,key,{singlePlan,title:original?.title??field('title'),revisionId,
          targets,values:original?original.parameters:values,assigneeId,campaignId},now)
      })
      destination=root+'/enroll?preview='+encodeURIComponent(key)
      }else{
      if(!form.has('confirm')) throw Error('Review the selection before activation.')
      const result=await transaction(prisma,db=>activate(db,actor,key,field('preview'),now))
      destination=result.planId?collectionPath(collection.slug,'/treatments/plans/'+encodeURIComponent(result.planId)):
        root+'?campaign='+encodeURIComponent(result.campaignId)
      }
      }catch(error){
        if(field('singlePlan')!=='1') throw error
        const reason=error instanceof Error&&error.message===treatmentConflict?'overlap':
          error instanceof Error&&error.message.startsWith('Review the ongoing plan')?'ongoing':'review'
        destination=root+'/enroll?planError='+reason
      }
      break
    }
    case 'migrate': {
      const saved=await transaction(prisma,db=>migrate(db,actor,key,{enrollmentId:field('id'),version:Number(field('version')),
        revisionId:field('revisionId')},field('hash')))
      destination=root+'/accessions/'+saved.id
      break
    }
    case 'reconcile': {
      const saved=await transaction(prisma,db=>resolveCorrection(db,actor,key,{
        enrollmentId:field('id'),version:Number(field('version')),reason:field('reason'),
        decision:field('decision'),evidenceId:field('evidenceId')||undefined,performedAt:field('performedAt')||undefined,
      },now))
      destination=root+'/accessions/'+encodeURIComponent(saved.id)
      break
    }
    case 'linkEvidence': {
      const saved=await transaction(prisma,db=>resolveEvidence(db,actor,key,{enrollmentId:field('id'),
        version:Number(field('version')),taskId:field('taskId'),eventId:field('eventId')},now))
      destination=root+'/accessions/'+encodeURIComponent(saved.id)
      break
    }
    case 'decision': {
      const command=field('command')
      if(command==='INSPECT'){
        const result=await transaction(prisma,db=>recordInspection(db,context,key,{
          enrollmentId:field('id'),version:Number(field('version')),taskId:field('taskId'),
          kind:field('inspectionKind'),confirmed:field('confirmed')==='on'},now))
        destination=root+'/accessions/'+encodeURIComponent(result.id)+'?inspection='+(result.skipped?'existing':'saved')
        break
      }
      const link=(name:string)=>field(name)?JSON.parse(field(name)):undefined
      const value=field('measuredValue').trim(),unit=field('measuredUnit')
      const measurement=value||unit?{value:value?Number(value):NaN,unit}:undefined
      const input={command,version:Number(field('version')),enrollmentId:field('id'),
        ...(field('taskId')?{taskId:field('taskId')}:{}),...(field('reason')?{reason:field('reason')}:{}),
        ...(command==='REPORT'?{physicallyCompleted:form.has('confirmed'),performedAt:now.toISOString()}:{}),
        ...(command==='EVALUATE'?{answer:field('answer'),measurement,noteLink:link('noteLink'),
          quarantineLink:link('quarantineLink'),observationId:field('observationId')||undefined,photoId:field('photoId')||undefined,observedAt:now.toISOString(),notes:field('notes')||undefined}:{}),
        ...(command==='POSTPONE'?{localTime:field('localTime')}:{}),
        ...(command==='RESUME'?{preview:field('preview')}:{}),
        ...(command==='ASSIGN'?{assigneeId:await selectedMember()}:{})}
      try{
        const result=await transaction(prisma,db=>decide(db,actor,key,input,now))
        destination=root+'/accessions/'+encodeURIComponent(result.id)
      }catch(error){
        if(command==='POSTPONE'){
          const problem=error instanceof Error&&error.message.includes('later treatment time')?'later':
            error instanceof Error&&error.message.includes('local treatment time')?'clock':'review'
          destination=root+'/accessions/'+encodeURIComponent(input.enrollmentId)+'?schedule='+problem
          break
        }
        if(command!=='RESUME'||!(error instanceof Error)||
          !['Review the resume preview again.','Review the updated enrollment.'].includes(error.message)) throw error
        destination=root+'/accessions/'+encodeURIComponent(input.enrollmentId)+'?resume=changed'
      }
      break
    }
    default: throw Error('Unknown workflow operation')
  }
  revalidatePath(root,'layout')
  redirect(destination)
}
