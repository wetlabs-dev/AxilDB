import { filterAuthorizedCare } from '@/lib/protocols/authority'
import {after} from 'next/server'
import {scheduleDocuments} from './document-scheduler'
import {drainDocument,queueAccess} from './artifacts'
import {grantPlan} from './grant-plan'
import {reportAccess} from './report-access'
import {media} from './media'
import {uploadOperation} from './upload-request'
import {coordinatedPlan} from './coordinated-plan'
import {configuration} from './configuration'
import {intelligence} from '../collection-intelligence'
import {botanical} from './botanical'
import {IntegrationError} from './contracts'
import {inspectionActivities,inspectionCadence,inspectionInclude} from '../inspections'
import { observeIssue,startMonitoring } from '../plant-issues'
import { profileQuery,monitoringInput,issueQuery, issueInput } from '../issue-contracts'
import { relationalAccess, executeRelational } from './relational'
import { executeCatalog } from './catalog'
import { executeWorkflow, executeHistory, loadPreview, workflowTargets } from './workflows'
import { liveContext, withReceipt, collectionContext, requireCollectionScope } from './mutations'
import * as workflowSchemas from './workflow-contracts'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { publicBaseUrl } from './config'
import { fail, type Query } from './contracts'
import { resourceWhere, type IntegrationContext } from './authorization'
import { operations, type Operation } from './registry'

const collectionSelect = { id: true, name: true, slug: true, visibility: true, description: true } as const
const locationSelect = { id: true, name: true, code: true, collectionId: true, parentLocationId: true } as const
const definitionSelect = { id: true, genus: true, species: true, hybridNotation: true, cultivarName: true, authority: true, description: true } as const
const instanceSelect = { id: true, plantId: true, instanceType: true, status: true, collectionId: true, plantDefinitionId: true, currentLocationId: true, acquisitionDate: true } as const
function page<T>(items: T[], query: Query) { return { items: items.slice(0, query.limit), offset: query.offset, limit: query.limit, hasMore: items.length > query.limit } }
function paging(query: Query) { return { skip: query.offset, take: query.limit + 1 } }

/** A single handler service is used by both adapters, with intentional projections. */
export async function executeOperation(context: IntegrationContext, op: Operation, rawInput: unknown) {
  const attempt=(replayOnly=false)=>prisma.$transaction(async db => {
    await db.$executeRaw`SET LOCAL statement_timeout = '10s'`
    return executeWithinTransaction(context, op, rawInput, db, replayOnly)
  }, { maxWait: 3000, timeout: 15000,...(op.introduced==='v4'||op.id==='media.metadata.commit'?{isolationLevel:'Serializable' as const}:op.id.startsWith('intelligence.')&&op.accessType==='read'?{isolationLevel:'RepeatableRead' as const}:{}) })
  const output=await attempt().catch(error=>{
    if(op.introduced!=='v4'||!op.id.endsWith('.commit')||!((error instanceof IntegrationError&&error.code==='configuration_changed_or_unavailable')||error?.code==='P2034'))throw error
    return attempt(true)
  })
  if(op.id.startsWith('documents.artifacts.') || (op.id==='operations.plan.commit' && (output as {steps:{status:string}[]}).steps.some(s=>s.status==='queued'))){
    try{after(()=>drainDocument().catch(()=>console.error('Document dispatch interrupted')));scheduleDocuments()}catch{/* Fixture callers drain explicitly. */}
  }
  return output
}
async function executeWithinTransaction(context: IntegrationContext, op: Operation, rawInput: unknown, db: Prisma.TransactionClient, replayOnly:boolean) {
  const parsed = op.inputSchema.safeParse(rawInput)
  if (!parsed.success) return fail(400, 'invalid_input')
  if(op.handler==='grantPlan')return grantPlan(await liveContext(db,context),op,parsed.data)
  if(op.introduced==='v4'){
    try{
      const handler=op.handler==='coordinatedPlan'?coordinatedPlan:configuration
      return await handler(db,await liveContext(db,context),op,parsed.data as Record<string,unknown>,replayOnly)
    }
    catch(error){if(error instanceof IntegrationError)throw error;return fail(409,'configuration_changed_or_unavailable')}
  }
  if (op.handler==='visualRecords'||(op.id.startsWith('botany.') || op.id.startsWith('intelligence.')) && op.introduced==='v2') {
    context=await liveContext(db,context)
    const input=parsed.data as Record<string,unknown>
    const collectionId=String(input.collectionId)
    if(op.id==='documents.artifacts.queue')await queueAccess(db,context,input)
    if(op.id.startsWith('documents.report.'))await reportAccess(db,context,op.id,input)
    else for(const required of [op,...(op.dependencies??[]).map(id=>operations.find(entry=>entry.id===id)!)])await requireCollectionScope(db,context,required,collectionId)
    await collectionContext(db,context,collectionId,'GARDENER')
    const run=async()=>{
      try{if(op.id.startsWith('media.upload.'))return await uploadOperation(db,context,op.id,input)
        if(op.handler==='visualRecords')return await media(db,context,op.id,input);if(op.id.startsWith("intelligence."))return await intelligence(db,context,op.handler,input);return await botanical(db,context,op.handler,input)}
      catch(error){if(error instanceof IntegrationError||op.accessType==='read')throw error;return fail(409,op.id.startsWith('intelligence.')?'intelligence_conflict':'botanical_conflict')}
    }
    return op.accessType==='write'?withReceipt(db,context,op,input,run):op.outputSchema.parse(await run())
  }
  if (['profiles','inspection','monitor','issues','observeIssue'].includes(op.handler)) {
    context = await liveContext(db,context)
    const input = parsed.data as Record<string,unknown>
    const collectionId = String(input.collectionId)
    await requireCollectionScope(db,context,op,collectionId)
    for (const id of op.dependencies ?? []) await requireCollectionScope(db,context,operations.find(o => o.id === id)!,collectionId)
    await collectionContext(db,context,collectionId,'GARDENER')
    if(op.handler==='profiles'){
      const {offset,limit}=profileQuery.parse(input)
      const rows=await db.inspectionProfile.findMany({where:{collectionId},orderBy:{id:'asc'},skip:offset,take:limit+1,
        select:{id:true,name:true,description:true,starter:true,health:true,healthUnit:true,pest:true,pestUnit:true,coordinate:true,version:true,archived:true}})
      return op.outputSchema.parse({items:rows.slice(0,limit),hasMore:rows.length>limit})
    }
    if(op.handler==='inspection'){
      const plant=await db.plantInstance.findFirst({where:{id:String(input.plantInstanceId),collectionId,status:'ACTIVE'},include:inspectionInclude})
      if(!plant) return fail(404,'resource_not_found')
      await filterAuthorizedCare(db,collectionId,[plant])
      const now=new Date()
      const pref=await db.emailPreference.findUnique({where:{userId:context.user.id}})
      return op.outputSchema.parse({
        schedules:inspectionActivities.map(activity=>{
          const r=inspectionCadence(activity,plant,now,pref?.timezone||undefined)
          return {activity,source:r.source,interval:r.cadence?.interval??null,unit:r.cadence?.unit??null}
        }),
        monitoring:plant.inspectionWatches.filter(w=>!w.endsAt||w.endsAt>now).map(w=>({
          id:w.id,activity:w.activity,interval:w.interval,unit:w.unit,startsAt:w.startsAt.toISOString(),
          endsAt:w.endsAt?.toISOString()??null,reviewAt:w.reviewAt?.toISOString()??null}))
      })
    }
    if(op.handler==='monitor'){
      const {idempotencyKey: _key,...record}=input
      return withReceipt(db,context,op,input,async()=>{
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:'+collectionId},0))`
        try{return await startMonitoring(db,context.user.id,monitoringInput.parse(record))}
        catch{return fail(409,'monitoring_conflict')}
      })
    }
    if (op.handler === 'observeIssue') {
      const {idempotencyKey: _key, ...record} = input
      return withReceipt(db,context,op,input,async () => {
        try { return await observeIssue(db,context.user.id,issueInput.parse(record)) }
        catch { return fail(409,'issue_conflict') }
      })
    }
    const {plantInstanceId,offset,limit} = issueQuery.parse(input)
    const rows = await db.plantIssue.findMany({
      where:{plant:{collectionId,status:'ACTIVE'},plantInstanceId},orderBy:[{updatedAt:'desc'},{id:'asc'}],
      take:limit+1,skip:offset,select:{id:true,title:true,category:true,plantInstanceId:true,status:true,version:true,
        observations:{orderBy:[{recordedAt:'desc'},{id:'desc'}],take:10}},
    })
    return op.outputSchema.parse({hasMore:rows.length>limit,items:rows.slice(0,limit).map(row => ({
      ...row,observations:row.observations.map(o=>({id:o.id,status:o.status,observedAt:o.observedAt.toISOString(),severity:o.severity,
        trend:o.trend,certainty:o.certainty,extent:o.extent??undefined,structures:o.structures??undefined,
        evidence:o.evidence??undefined,notes:o.notes??undefined}))
    }))})
  }
  if (op.introduced === 'v3') {
    context = await liveContext(db,context)
    await resourceWhere(context,op,db)
    const input=parsed.data as Record<string,unknown>
    await relationalAccess(db,context,op,input)
    const run=()=>executeRelational(db,context,op,input)
    return op.accessType==='write'?withReceipt(db,context,op,input,run):op.outputSchema.parse(await run())
  }
  if (op.introduced === 'v2') {
    context = await liveContext(db, context)
    await resourceWhere(context, op, db)
    const input = parsed.data as Record<string, unknown>
    const catalog = ['products','product','productCreate','productUpdate','recipes','recipe','recipeCreate','recipeUpdate','recipeValidate','recipeScale'].includes(op.handler)
    const history = ['careHistory','treatmentHistory','careQueue'].includes(op.handler)
    if (op.accessType === 'write') {
      if (catalog) {
        await requireCollectionScope(db,context,op,String(input.collectionId))
        await collectionContext(db,context,String(input.collectionId),'GARDENER')
        for (const dependency of op.dependencies ?? []) await requireCollectionScope(db,context,operations.find(o=>o.id===dependency)!,String(input.collectionId))
      } else if (op.handler.endsWith('Commit')) await loadPreview(db,context,op,String(input.previewId))
      else {
        const data=op.handler==='carePreview'?workflowSchemas.carePreview.parse(input):workflowSchemas.treatmentPreview.parse(input)
        await workflowTargets(db,context,op,data)
        if ('treatmentDefinitionId' in data || data.fertilizerRecipeId) for(const id of ['recipes.read','products.read']) await requireCollectionScope(db,context,operations.find(o=>o.id===id)!,data.collectionId)
      }
    }
    const run = () => catalog ? executeCatalog(db,context,op,input) : history ? executeHistory(db,context,op,input) : executeWorkflow(db,context,op,input)
    return op.accessType === 'write' ? withReceipt(db,context,op,input,run) : op.outputSchema.parse(await run())
  }
  const scope = await resourceWhere(context, op, db)
  const query = parsed.data as Query
  const id = (parsed.data as { id: string }).id
  let result: unknown
  switch (op.handler) {
    case 'info': result = { application: 'AxilDB', apiVersion: 'v1', documentation: `${publicBaseUrl()}/api/v1/openapi.json` }; break
    case 'me': result = { id: context.user.id }; break
    case 'collections': {
      const where: Prisma.CollectionWhereInput = { AND: [scope.collection, { ...(query.collectionId ? { id: query.collectionId } : {}), ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}) }] }
      result = page(await db.collection.findMany({ where, select: collectionSelect, orderBy: query.sort === 'name' ? [{ name: 'asc' }, { id: 'asc' }] : { id: 'asc' }, ...paging(query) }), query); break
    }
    case 'collection': result = await db.collection.findFirst({ where: { AND: [scope.collection, { id }] }, select: collectionSelect }); break
    case 'locations': {
      const where: Prisma.LocationWhereInput = { AND: [scope.location, { ...(query.collectionId ? { collectionId: query.collectionId } : {}), ...(query.locationId ? { id: query.locationId } : {}), ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}) }] }
      const rows = await db.location.findMany({ where, select: locationSelect, orderBy: query.sort === 'name' ? [{ name: 'asc' }, { id: 'asc' }] : { id: 'asc' }, ...paging(query) })
      const parents = await db.location.findMany({ where: { AND: [scope.location, { id: { in: rows.flatMap(row => row.parentLocationId ? [row.parentLocationId] : []) } }] }, select: { id: true } })
      const allowed = new Set(parents.map(row => row.id))
      const collections = await readableCollectionIds(context, rows.map(row => row.collectionId), db)
      result = page(rows.map(row => ({ ...row, collectionId: collections.has(row.collectionId) ? row.collectionId : null, parentLocationId: row.parentLocationId && allowed.has(row.parentLocationId) ? row.parentLocationId : null })), query); break
    }
    case 'location': {
      const row = await db.location.findFirst({ where: { AND: [scope.location, { id }] }, select: locationSelect })
      const parent = row?.parentLocationId ? await db.location.findFirst({ where: { AND: [scope.location, { id: row.parentLocationId }] }, select: { id: true } }) : null
      const collections = await readableCollectionIds(context, row ? [row.collectionId] : [], db)
      result = row ? { ...row, collectionId: collections.has(row.collectionId) ? row.collectionId : null, parentLocationId: parent?.id ?? null } : null; break
    }
    case 'instances': {
      const where: Prisma.PlantInstanceWhereInput = { AND: [scope.instance, { ...(query.collectionId ? { collectionId: query.collectionId } : {}), ...(query.locationId ? { currentLocationId: query.locationId } : {}), ...(query.plantDefinitionId ? { plantDefinitionId: query.plantDefinitionId } : {}), ...(query.status ? { status: query.status } : {}), ...(query.q ? { plantId: { contains: query.q, mode: 'insensitive' } } : {}) }] }
      const rows = await db.plantInstance.findMany({ where, select: instanceSelect, orderBy: query.sort === 'name' ? [{ plantId: 'asc' }, { id: 'asc' }] : { id: 'asc' }, ...paging(query) })
      result = page(await instanceDtos(context, rows, db), query); break
    }
    case 'instance': {
      const row = await db.plantInstance.findFirst({ where: { AND: [scope.instance, { id }] }, select: instanceSelect })
      result = row ? (await instanceDtos(context, [row], db))[0] : null; break
    }
    case 'definitions': {
      const where: Prisma.PlantDefinitionWhereInput = { AND: [scope.definition, { ...(query.collectionId ? { collectionId: query.collectionId } : {}), ...(query.q ? { OR: ['genus', 'species', 'cultivarName'].map(field => ({ [field]: { contains: query.q, mode: 'insensitive' } })) } : {}) }] }
      result = page(await db.plantDefinition.findMany({ where, select: definitionSelect, orderBy: query.sort === 'name' ? [{ genus: 'asc' }, { species: 'asc' }, { id: 'asc' }] : { id: 'asc' }, ...paging(query) }), query); break
    }
    case 'definition': {
      const row = await db.plantDefinition.findFirst({ where: { AND: [scope.definition, { id }] }, select: { ...definitionSelect, updatedAt: true } })
      result = row && { ...row, updatedAt: row.updatedAt.toISOString() }
      break
    }
    default: return fail(404, 'operation_not_found')
  }
  if (!result) return fail(404, 'resource_not_found')
  return op.outputSchema.parse(result)
}
/** Related identifiers and links require their own read permission; no implicit traversal. */
async function instanceDtos(context: IntegrationContext, rows: Prisma.PlantInstanceGetPayload<{ select: typeof instanceSelect }>[], db: Prisma.TransactionClient) {
  const collectionScope = await relatedScope(context, 'collections.read', db)
  const locationScope = await relatedScope(context, 'locations.read', db)
  const definitionScope = await relatedScope(context, 'plants.definitions.read', db)
  const [collections, locations, definitions] = await Promise.all([
    collectionScope ? db.collection.findMany({ where: { AND: [collectionScope.collection, { id: { in: rows.flatMap(row => row.collectionId ? [row.collectionId] : []) } }] }, select: { id: true, slug: true } }) : [],
    locationScope ? db.location.findMany({ where: { AND: [locationScope.location, { id: { in: rows.flatMap(row => row.currentLocationId ? [row.currentLocationId] : []) } }] }, select: { id: true, collectionId: true } }) : [],
    definitionScope ? db.plantDefinition.findMany({ where: { AND: [definitionScope.definition, { id: { in: rows.map(row => row.plantDefinitionId) } }] }, select: { id: true } }) : [],
  ])
  return rows.map(row => {
    const collection = collections.find(value => value.id === row.collectionId)
    return { ...row, collectionId: collection?.id ?? null,
      currentLocationId: locations.find(value => value.id === row.currentLocationId && value.collectionId === row.collectionId)?.id ?? null,
      plantDefinitionId: definitions.find(value => value.id === row.plantDefinitionId)?.id ?? null,
      acquisitionDate: row.acquisitionDate?.toISOString() ?? null,
      url: collection ? `${publicBaseUrl()}/c/${encodeURIComponent(collection.slug)}/instances/${encodeURIComponent(row.id)}` : null,
    }
  })
}
async function relatedScope(context: IntegrationContext, permission: string, db: Prisma.TransactionClient) {
  const op = operations.find(value => value.permission === permission)!
  // Missing related grants redact context instead of broadening the parent operation.
  if (!context.grants[permission] || !context.maxPermissions.includes(permission) || context.disabledOperations.includes(permission)) return null
  return resourceWhere(context, op, db)
}

async function readableCollectionIds(context: IntegrationContext, ids: string[], db: Prisma.TransactionClient) {
  const scope = await relatedScope(context, 'collections.read', db)
  if (!scope) return new Set<string>()
  const rows = await db.collection.findMany({ where: { AND: [scope.collection, { id: { in: ids } }] }, select: { id: true } })
  return new Set(rows.map(row => row.id))
}
