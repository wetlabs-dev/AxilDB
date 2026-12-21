import { getCareQueue } from '../lib/care-queue'
import { authorityHold } from '../lib/protocols/authority'
import { treatmentExample } from '../lib/protocols/starters'
import { PrismaClient } from '@prisma/client'
import { reconcileProtocolEvent } from '../lib/protocols/events'
import { dateInputValue } from '../lib/time'
import { voidRegimenApplication } from '../lib/protocols/void-application'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { editProtocol,transaction } from '../lib/protocols/store'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest, mcpRequest } from './check-integrations-wire'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const url = new URL(process.env.DATABASE_URL || '')
const restored=process.argv[2]==='restored-review'
assert(
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.port === '55445' &&
    url.pathname === (restored?'/after_protocols':'/axildb_integrations'),
  'Disposable test database required'
)
process.env.NEXT_PUBLIC_APP_URL = 'https://axildb.example.test'
for (const key of [
  'AXILDB_INTEGRATION_RATE_LIMIT',
  'AXILDB_INTEGRATION_USER_RATE_LIMIT',
  'AXILDB_INTEGRATION_CLIENT_RATE_LIMIT',
  'AXILDB_INTEGRATION_INCOMING_RATE_LIMIT',
])
  process.env[key] = '3000' // Disposable fixture only, including paired REST and MCP denials
const base = process.env.NEXT_PUBLIC_APP_URL
// Stable request identifier shared by the pre-restore and post-restore fixtures.
const recoveryFixtureId = 'cb02185d-f715-4309-8c00-69a10061d6b2'
async function verifyRestoredReview(){
  try {
    const row=await prisma.integrationMutationPreview.findFirstOrThrow({where:{
      parameters:{path:['idempotencyKey'],equals:recoveryFixtureId},approvedAt:{not:null},
      consumedAt:null,deniedAt:null,expiresAt:{gt:new Date()}}})
    const {collectionId}=row
    const before=await prisma.protocol.count({where:{collectionId}})
    const path='protocols/edit/commit'
    const response=await restRequest(new Request(base+'/api/v1/'+path,{method:'POST',
      headers:{authorization:'Bearer '+process.env.PROTOCOL_FIXTURE_TOKEN,'Content-Type':'application/json'},
      body:JSON.stringify({collectionId,previewId:row.id,idempotencyKey:randomUUID()})}),path.split('/'))
    assert.equal(response.status,409)
    assert.equal((await response.json()).title,'preview_stale')
    assert.equal(await prisma.protocol.count({where:{collectionId}}),before)
    console.log('A previously approved, unexpired MCP edit was rejected through REST after restore.')
  } finally {await prisma.$disconnect()}
}
async function main() {
  const suffix = randomUUID(),
    token = process.env.PROTOCOL_FIXTURE_TOKEN || `axil_${randomUUID()}`
  const user = await prisma.user.create({
    data: {
      email: `workflow-${suffix}@example.test`,
      passwordHash: 'not-a-password',
      twoFactor: {
        create: { secretCiphertext: 'test-only', enabledAt: new Date() },
      },
      emailPreference: { create: { timezone: 'America/New_York' } },
    },
  })
  const collection = await prisma.collection.create({
    data: {
      name: 'Workflow test',
      slug: `workflow-${suffix}`,
      visibility: 'PRIVATE',
      memberships: {
        create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' },
      },
    },
  })
  const other = await prisma.collection.create({
    data: { name: 'Denied', slug: `denied-${suffix}`, visibility: 'PRIVATE' },
  })
  const client = await prisma.integrationClient.create({
    data: {
      name: 'Workflow fixture',
      type: 'PERSONAL',
      maxPermissions: JSON.stringify(operations.map((o) => o.id)),
    },
  })
  const grants = Object.fromEntries(
    operations.map((o) => [
      o.id,
      [
        o.supportedScopes.includes('collection')
          ? { type: 'collection', ids: [collection.id] }
          : { type: 'self' },
      ],
    ])
  )
  const auth = await prisma.integrationAuthorization.create({
    data: {
      userId: user.id,
      clientId: client.id,
      tokenHash: hashToken(token),
      grantsJson: JSON.stringify(grants),
      expiresAt: new Date(Date.now() + 86400000),
    },
  })
  const call = async (
    path: string,
    body?: unknown,
    bearer: string | null = token
  ) => {
    const res = await restRequest(
      new Request(`${base}/api/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      path.split('?')[0].split('/')
    )
    return { status: res.status, data: await res.json() }
  }
  const check = async (path: string, body: unknown, status = 200) => {
    const result = await call(path, body)
    assert.equal(result.status, status, JSON.stringify(result))
    return result.data
  }
  // An empty scope array would invalidate the entire token. Remove only the
  // permission under test so these cases exercise operation authorization.
  const withoutGrant = (permission:string) => {
    assert(Object.hasOwn(grants,permission))
    const reduced={...grants}
    delete reduced[permission]
    return reduced
  }
  const setGrants = async (value: unknown) =>
    prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(value) },
    })
  try {
    await prisma.integrationPolicy.upsert({
      where: { id: 'default' },
      create: { enabled: true },
      update: { enabled: true, disabledOperations: '[]' },
    })
    const type = await prisma.locationType.create({
      data: { collectionId: collection.id, name: 'Room', abbreviation: 'RM' },
    })
    const source = await prisma.location.create({
      data: {
        collectionId: collection.id,
        locationTypeId: type.id,
        name: 'Source',
        code: 'SOURCE',
      },
    })
    const definition = await prisma.plantDefinition.create({
      data: { collectionId: collection.id, genus: 'Hoya', species: 'test' },
    })
    const plants: import('@prisma/client').PlantInstance[] = []
    for (let i = 0; i < 3; i++)
      plants.push(
        await prisma.plantInstance.create({
          data: {
            collectionId: collection.id,
            plantId: `REL-${i}`,
            plantDefinitionId: definition.id,
            currentLocationId: source.id,
            instanceType: 'ACQUIRED',
            status: 'ACTIVE',
          },
        })
      )
    const sdk = new Client({ name: 'protocol-tests', version: '1' }),
      transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (input, init) => mcpRequest(new Request(input, init)),
      })
    await sdk.connect(transport)

    const collectionId = collection.id
    const verifyStatus=async(id:string,status:string)=>{
      const rest=await check('mutations/previews/'+id,undefined)
      assert.equal(rest.status,status)
      const result=await sdk.callTool({name:operations.find(o=>o.id==='mutations.preview.read')!.mcp.toolName,arguments:{id}})
      assert(!result.isError,JSON.stringify(result))
      assert.deepEqual(result.structuredContent,rest)
      assert.deepEqual(Object.keys(rest).sort(),['approvalUrl','expiresAt','operation','previewId','status'])
    }
    const checkedWrites=new Set<string>()
    const run=async(action:string,params:object)=>{
      const preview=await check('protocols/'+action+'/preview',{...params,collectionId,idempotencyKey:randomUUID()})
      if(action==='enroll' && 'enrollProtocol' in params && (params.enrollProtocol as {title:string}).title==='Test')
        assert.match(JSON.stringify(preview.summary),/Initial establishment · 12 required · 0 optional/)
      const commit={collectionId,idempotencyKey:randomUUID(),previewId:preview.previewId}
      const route='protocols/'+action+'/commit'
      await check(route,commit,409)
      await prisma.integrationMutationPreview.update({where:{id:preview.previewId},data:{approvedAt:new Date()}})
      if(!checkedWrites.has(action)){
        const permissions=['plants.instances.read','plants.definitions.read','locations.read','recipes.read','products.read',
          'protocols.templates.read','protocols.progress.read','treatments.history.read',
          'protocols.'+action+'.preview','protocols.'+action+'.commit']
        if(action==='edit'||action==='publish') permissions.push('care.profiles.read','substrates.list','workflows.drafts.list','workflows.references.read','workflows.drafts.read')
        if(action==='observation') permissions.push('care.issues.read')
        if(action==='evidence'||action==='observation') permissions.push('media.timeline.read','botany.blooms.read')
        for(const permission of permissions){
          await setGrants(withoutGrant(permission))
          for(const phase of ['preview','commit']){
            const path='protocols/'+action+'/'+phase
            const input={...(phase==='preview'?params:commit),collectionId,idempotencyKey:randomUUID()}
            await check(path,input,403)
            assert((await sdk.callTool({name:path.replaceAll('/','_'),arguments:input})).isError,permission)
          }
        }
        await setGrants(grants)
        checkedWrites.add(action)
      }
      const saved=await check(route,commit)
      assert.deepEqual(await check(route,commit),saved)
      return saved.id
    }
    const id=await run('edit',{protocolEdit:{operation:'STARTER',index:0}})
    await run('publish',{protocolPublish:{id,version:1}})
    const library=await check('protocols/templates/read',{collectionId})
    assert.equal(library.items.length,1)
    await check('protocols/templates/read',{collectionId:other.id},403)
    const revisionId=library.items[0].revisionId
    const foreignDefinition=await prisma.plantDefinition.create({data:{collectionId:other.id,genus:'Fixture'}})
    const foreign=await prisma.plantInstance.create({data:{collectionId:other.id,plantDefinitionId:foreignDefinition.id,
      plantId:'DENIED',instanceType:'ACQUIRED'}})
    const previewCount=()=>prisma.integrationMutationPreview.count({where:{collectionId}})
    const priorPreviews=await previewCount()
    for(const plantInstanceIds of [[],[plants[0].id,plants[0].id],[plants[0].id,foreign.id]]){
      const proposal={collectionId,enrollProtocol:{revisionId,title:'Invalid selection',values:[],plantInstanceIds}}
      const rejected=await call('protocols/enroll/preview',{...proposal,idempotencyKey:randomUUID()})
      assert(rejected.status>=400&&rejected.status<500,JSON.stringify(rejected))
      const tool=await sdk.callTool({name:'protocols_enroll_preview',arguments:{...proposal,idempotencyKey:randomUUID()}})
      assert(tool.isError,JSON.stringify(tool))
      assert.equal(await previewCount(),priorPreviews)
      assert.equal(await prisma.protocolEnrollment.count({where:{collectionId}}),0)
    }
    console.log('REST and MCP rejected empty, repeated and cross-collection enrollment selections before review')
    const retireInput={collectionId,plantInstanceId:plants[0].id,expectedUpdatedAt:plants[0].updatedAt.toISOString(),
      reason:'RETIRED',reportedByUser:true,occurredAt:new Date().toISOString()}
    const retirePreview=await check('botany/retirement/preview',{...retireInput,idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:retirePreview.previewId},data:{approvedAt:new Date()}})
    await run('enroll',{enrollProtocol:{revisionId,title:'Test',values:[],plantInstanceIds:plants.map(p=>p.id)}})
    await check('botany/retirement/commit',{previewId:retirePreview.previewId,idempotencyKey:randomUUID()},409)
    await check('botany/retirement/preview',{...retireInput,idempotencyKey:randomUUID()},409)
    assert.equal(await prisma.plantInstance.count({where:{collectionId,id:plants[0].id,status:'ACTIVE'}}),1)
    console.log('External retirement refused an approved stale request and a fresh preview after enrollment')
    const progress=await check('protocols/progress/read',{collectionId})
    assert.equal(progress.items.length,3)
    const tool=await sdk.callTool({name:'protocols_progress_read',arguments:{collectionId}})
    assert(!tool.isError,JSON.stringify(tool))
    {
      const endpoint='protocols/campaigns/read'
      const args={collectionId,campaignId:progress.items[0].campaignId}
      const {asOf,...snapshot}=await check(endpoint,args)
      assert(Number.isFinite(Date.parse(asOf)))
      assert.equal(snapshot.total,3)
      assert.equal(snapshot.accessions,3)
      assert.equal(snapshot.originalRevisionId,revisionId)
      assert.equal(snapshot.groups[0].count,3)
      assert.equal(snapshot.groups[0].ended,false)
      assert.equal(snapshot.more,false)
      assert.deepEqual(snapshot.outcomes,[])
      assert.deepEqual((await check(endpoint,{...args,page:1})).groups,[])
      assert(!JSON.stringify(snapshot).includes(plants[0].id))
      const toolArgs={name:'protocols_campaigns_read',arguments:args}
      const summary=await sdk.callTool(toolArgs)
      assert(!summary.isError,JSON.stringify(summary))
      const {asOf:stamp,...throughMcp}=summary.structuredContent as Record<string,unknown>
      assert(stamp)
      assert.deepEqual(throughMcp,snapshot)
      await check(endpoint,{...args,page:-1},400)
      await check(endpoint,{...args,campaignId:'unavailable'},404)
      await check(endpoint,{...args,collectionId:other.id},403)
      assert((await sdk.callTool({...toolArgs,arguments:{...args,collectionId:other.id}})).isError)
      for(const permission of ['protocols.campaigns.read','protocols.progress.read','protocols.templates.read','treatments.history.read']){
        await setGrants(withoutGrant(permission))
        await check(endpoint,args,403)
        assert((await sdk.callTool(toolArgs)).isError)
      }
      await setGrants(grants)
      console.log('Campaign summaries matched through REST and MCP and denied foreign and incomplete grants')
    }
    {
      const endpoint='protocols/insights/read'
      const {asOf,...snapshot}=await check(endpoint,{collectionId})
      assert(Number.isFinite(Date.parse(asOf)))
      assert.deepEqual(snapshot,{open:3,active:3,blocked:0,conflict:0,substrate:0,lateEvaluation:0,lateTreatment:0})
      const summary=await sdk.callTool({name:'protocols_insights_read',arguments:{collectionId}})
      assert(!summary.isError,JSON.stringify(summary))
      const {asOf:stamp,...throughMcp}=summary.structuredContent as Record<string,unknown>
      assert(stamp)
      assert.deepEqual(throughMcp,snapshot)
      await check(endpoint,{collectionId:other.id},403)
      for(const permission of ['protocols.insights.read','protocols.progress.read','treatments.history.read']){
        await setGrants(withoutGrant(permission))
        await check(endpoint,{collectionId},403)
      }
      await setGrants(grants)
      console.log('Workflow insights REST and MCP counts, scope, independent grants and dependencies passed')
    }
    const {enrollmentId,version,pending}=progress.items[0]
    const taskId=pending.find((t:{kind:string})=>t.kind==='DEFLASK').id
    const report={enrollmentId,version,taskId,action:'DEFLASK',performedAt:new Date().toISOString(),physicallyCompleted:true}
    const stale=await check('protocols/control/preview',{collectionId,idempotencyKey:randomUUID(),protocolControl:{
      enrollmentId,version,command:'PAUSE',reason:'Test'}})
    await prisma.integrationMutationPreview.update({where:{id:stale.previewId},data:{approvedAt:new Date()}})
    await check('protocols/report/preview',{collectionId,idempotencyKey:randomUUID(),protocolReport:{...report,physicallyCompleted:false}},400)
    const rejectReport=async(proposed:typeof report)=>{
      const body={collectionId,idempotencyKey:randomUUID(),protocolReport:proposed}
      await check('protocols/report/preview',body,409)
      assert((await sdk.callTool({name:'protocols_report_preview',arguments:body})).isError)
      assert.equal(await prisma.protocolEvidence.count({where:{obligationId:proposed.taskId}}),0)
      assert.equal(await prisma.integrationMutationPreview.count({where:{collectionId,
        parameters:{path:['idempotencyKey'],equals:body.idempotencyKey}}}),0)
    }
    for(const delta of [-86400000,86400000]) await rejectReport({...report,performedAt:new Date(Date.now()+delta).toISOString()})
    await run('report',{protocolReport:report})
    await check('protocols/control/commit',{collectionId,idempotencyKey:randomUUID(),previewId:stale.previewId},409)
    await verifyStatus(stale.previewId,'invalidated')
    const history=await check('protocols/history/read',{collectionId,enrollmentId})
    for(const operation of ['protocols.templates.read','protocols.progress.read','protocols.history.read']){
      const readOp=operations.find(o=>o.id===operation)!
      const endpoint=operation.replaceAll('.','/')
      const args=operation==='protocols.templates.read'?{collectionId}:{collectionId,enrollmentId}
      const tool={name:readOp.mcp.toolName,arguments:args}
      const result=await sdk.callTool(tool)
      assert(!result.isError,JSON.stringify(result))
      assert.deepEqual(result.structuredContent,await check(endpoint,args))
      await check(endpoint,{...args,collectionId:other.id},403)
      assert((await sdk.callTool({...tool,arguments:{...args,collectionId:other.id}})).isError)
      for(const permission of new Set([operation,...readOp.dependencies??[]])){
        await setGrants(withoutGrant(permission))
        await check(endpoint,args,403)
        assert((await sdk.callTool(tool)).isError)
      }
      await setGrants(grants)
    }
    console.log('Template, progress and history transports matched. Foreign scopes and each missing read dependency denied.')
    assert(history.items.some((r:{kind:string})=>r.kind==='REPORT'))
    {
      const read=async()=> (await check('protocols/progress/read',{collectionId,enrollmentId})).items[0]
      const before=await read()
      await run('control',{protocolControl:{command:'PAUSE',reason:'Review overdue work',enrollmentId,version:before.version}})
      const paused=await read()
      assert.equal(paused.status,'PAUSED')
      const rinse=paused.pending.find((item:{kind:string})=>item.kind==='RINSE')
      assert(rinse)
      await rejectReport({...report,taskId:rinse.id,action:'RINSE',version:paused.version,performedAt:new Date().toISOString()})
      const request={collectionId,idempotencyKey:randomUUID(),protocolControl:{command:'RESUME',enrollmentId,version:paused.version}}
      const review=await sdk.callTool({name:'protocols_control_preview',arguments:request})
      assert(!review.isError,JSON.stringify(review))
      const {summary,previewId}=review.structuredContent as {summary:string[];previewId:string}
      assert(summary.some(line=>line.includes('Rinse thoroughly')&&line.includes('Overdue')))
      assert(summary.some(line=>line.includes('WATERING · 2 days · After required entry work')))
      const commit={collectionId,previewId,idempotencyKey:randomUUID()}
      await check('protocols/control/commit',commit,409)
      await verifyStatus(previewId,'pending')
      await prisma.integrationMutationPreview.update({where:{id:previewId},data:{approvedAt:new Date()}})
      await verifyStatus(previewId,'approved')
      await setGrants(withoutGrant('protocols.control.commit'))
      await check('mutations/previews/'+previewId,undefined,403)
      assert((await sdk.callTool({name:operations.find(o=>o.id==='mutations.preview.read')!.mcp.toolName,arguments:{id:previewId}})).isError)
      await setGrants(grants)
      const receipt=await check('protocols/control/commit',commit)
      await verifyStatus(previewId,'committed')
      const replay=await sdk.callTool({name:'protocols_control_commit',arguments:commit})
      assert(!replay.isError,JSON.stringify(replay))
      assert.deepEqual(replay.structuredContent,receipt)
      const active=await read()
      assert.equal(active.status,'ACTIVE')
      assert.deepEqual(active.pending,before.pending)
      console.log('MCP resume review disclosed overdue work and deferred settings. Approved REST resume preserved dates.')
    }
    const actor={collectionId,userId:user.id}
    await run('publish',{protocolPublish:{id,version:2}})
    const second=(await check('protocols/templates/read',{collectionId})).items[0].revisionId
    assert.notEqual(second,revisionId)
    const selected=progress.items[1]
    const migrationArgs={collectionId,protocolMigration:{enrollmentId:selected.enrollmentId,version:selected.version,revisionId:second}}
    const proposalMigration=await sdk.callTool({name:'protocols_migrate_preview',arguments:{...migrationArgs,idempotencyKey:randomUUID()}})
    assert(!proposalMigration.isError,JSON.stringify(proposalMigration))
    const migrationId=(proposalMigration.structuredContent as {previewId:string}).previewId
    assert(migrationId)
    const requestMigration={collectionId,previewId:migrationId,idempotencyKey:randomUUID()}
    await check('protocols/migrate/commit',requestMigration,409)
    await prisma.integrationMutationPreview.update({where:{id:migrationId},data:{approvedAt:new Date()}})
    await run('publish',{protocolPublish:{id,version:3}})
    await check('protocols/migrate/commit',requestMigration,409)
    const verifyRevision=async()=> (await prisma.protocolEnrollment.findUniqueOrThrow({where:{id:selected.enrollmentId}})).revisionId
    assert.equal(await verifyRevision(),revisionId)
    const latest=(await check('protocols/templates/read',{collectionId})).items[0].revisionId
    await run('migrate',{protocolMigration:{...migrationArgs.protocolMigration,revisionId:latest}})
    assert.equal(await verifyRevision(),latest)
    assert.equal(await prisma.protocolHistory.count({where:{enrollmentId:selected.enrollmentId,kind:'MIGRATION'}}),1)
    console.log('MCP migration review, stale publication, REST approval gate and idempotent migration passed')
    const helper=await prisma.user.create({data:{email:'helper-'+suffix+'@example.test',passwordHash:'disabled'}})
    const assign={protocolControl:{command:'ASSIGN',enrollmentId:selected.enrollmentId,
      version:(await prisma.protocolEnrollment.findUniqueOrThrow({where:{id:selected.enrollmentId}})).version,assigneeId:helper.id}}
    const assignPreview=()=>({...assign,collectionId,idempotencyKey:randomUUID()})
    await prisma.collectionMembership.create({data:{collectionId:other.id,userId:helper.id,status:'ACTIVE',role:'MANAGER'}})
    await check('protocols/control/preview',assignPreview(),409)
    const membership=await prisma.collectionMembership.create({data:{collectionId,userId:helper.id,status:'ACTIVE',role:'GARDENER'}})
    const assignmentReview=await check('protocols/control/preview',assignPreview())
    assert(!JSON.stringify(assignmentReview).includes(helper.email))
    await prisma.integrationMutationPreview.update({where:{id:assignmentReview.previewId},data:{approvedAt:new Date()}})
    await prisma.collectionMembership.update({where:{id:membership.id},data:{role:'VIEWER'}})
    const assignCommit={collectionId,previewId:assignmentReview.previewId,idempotencyKey:randomUUID()}
    await check('protocols/control/commit',assignCommit,409)
    await prisma.collectionMembership.update({where:{id:membership.id},data:{role:'GARDENER'}})
    await check('protocols/control/commit',assignCommit,409)
    await run('control',assign)
    assert.equal((await prisma.protocolEnrollment.findUniqueOrThrow({where:{id:selected.enrollmentId}})).assigneeId,helper.id)
    assert.equal((await prisma.collectionMembership.findUniqueOrThrow({where:{id:membership.id}})).role,'GARDENER')
    console.log('Out-of-scope, demoted and stale assignees rejected. Fresh reassignment preserved role.')
    const photoTemplate=await transaction(prisma,db=>editProtocol(db,actor,'photo-api-create',{operation:'CREATE',
      kind:'BOTANICAL',name:'Photo evaluation',draft:{category:'Fixture',description:'Photo test',outcome:'Review',
        stages:[{key:'inspect',title:'Inspect',evaluation:{question:'Roots?',photo:'REQUIRED',reviewEvery:3,
          answers:[{label:'Yes',to:'complete'},{label:'Uncertain',to:'complete'}]}}]}}))
    await run('publish',{protocolPublish:{id:photoTemplate.id,version:1}})
    const published=(await check('protocols/templates/read',{collectionId,protocolId:photoTemplate.id})).items[0]
    assert.equal(published.stages[0].photo,'REQUIRED')
    assert.equal(published.stages[0].reviewEvery,3)
    assert.deepEqual(published.stages[0].answers,['Yes','Uncertain'])
    const campaignId=await run('enroll',{enrollProtocol:{revisionId:published.revisionId,title:'Photo evaluation',
      values:[],plantInstanceIds:[plants[0].id]}})
    const photoTarget=(await check('protocols/progress/read',{collectionId,campaignId})).items[0]
    const addition={revisionId:published.revisionId,campaignId,title:'Photo evaluation',values:[],plantInstanceIds:[plants[1].id]}
    assert((await call('protocols/enroll/preview',{collectionId,idempotencyKey:randomUUID(),
      enrollProtocol:{...addition,title:'Wrong campaign title'}})).status>=400)
    const joinPreview=await sdk.callTool({name:'protocols_enroll_preview',
      arguments:{collectionId,idempotencyKey:randomUUID(),enrollProtocol:addition}})
    assert(!joinPreview.isError,JSON.stringify(joinPreview))
    const joinId=(joinPreview.structuredContent as {previewId:string}).previewId
    assert(joinId)
    const joinRequest={collectionId,previewId:joinId,idempotencyKey:randomUUID()}
    await check('protocols/enroll/commit',joinRequest,409)
    await prisma.integrationMutationPreview.update({where:{id:joinId},data:{approvedAt:new Date()}})
    const substituted={...joinRequest,enrollProtocol:{...addition,plantInstanceIds:[plants[2].id]}}
    await check('protocols/enroll/commit',substituted,400)
    const denied=await sdk.callTool({name:'protocols_enroll_commit',arguments:{...substituted,idempotencyKey:randomUUID()}})
    assert(denied.isError,JSON.stringify(denied))
    assert.equal(await prisma.protocolEnrollment.count({where:{campaignId}}),1)
    assert.equal((await prisma.integrationMutationPreview.findUniqueOrThrow({where:{id:joinId}})).consumedAt,null)
    console.log('Substituted commit targets rejected by both transports without consuming the original review')
    const joined=await check('protocols/enroll/commit',joinRequest)
    assert.equal(joined.id,campaignId)
    assert.deepEqual(await check('protocols/enroll/commit',joinRequest),joined)
    const participants=(await check('protocols/progress/read',{collectionId,campaignId})).items
    assert.deepEqual(participants.map((item:{plantInstanceId:string})=>item.plantInstanceId).sort(),[plants[0].id,plants[1].id].sort())
    console.log('Campaign addition rejected changed settings and retained exact participants on replay')
    const createPhoto=(entityId:string)=>prisma.photo.create({data:{collectionId,entityId,entityType:'PLANT_INSTANCE',
      uploadedByUserId:user.id,path:'/uploads/fixture.jpg',filename:'fixture.jpg',moderationStatus:'APPROVED'}})
    const photo=await createPhoto(plants[0].id)
    const otherPhoto=await createPhoto(plants[1].id)
    const evidence={enrollmentId:photoTarget.enrollmentId,version:photoTarget.version,taskId:photoTarget.pending[0].id,
      answer:'Uncertain',observedAt:photo.createdAt.toISOString(),photoId:photo.id}
    const request=(photoId:string)=>({idempotencyKey:randomUUID(),collectionId,protocolEvidence:{...evidence,photoId}})
    const previewRoute='protocols/evidence/preview'
    assert((await call(previewRoute,request(otherPhoto.id))).status>=400)
    await check('protocols/evaluate/preview',{idempotencyKey:randomUUID(),collectionId,protocolEvaluation:evidence},400)
    await setGrants(withoutGrant('protocols.evidence.commit'))
    assert((await call(previewRoute,request(photo.id))).status>=400)
    await setGrants(grants)
    const response=await sdk.callTool({name:'protocols_evidence_preview',arguments:request(photo.id)})
    assert(!response.isError,JSON.stringify(response))
    const previewId=(response.structuredContent as {previewId:string}).previewId
    assert(previewId)
    await prisma.integrationMutationPreview.update({where:{id:previewId},data:{approvedAt:new Date()}})
    const commit=()=>({collectionId,previewId,idempotencyKey:randomUUID()})
    await setGrants(withoutGrant('media.timeline.read'))
    assert((await call('protocols/evidence/commit',commit())).status>=400)
    await setGrants(grants)
    await prisma.photo.update({where:{id:photo.id},data:{moderationStatus:'REMOVED'}})
    assert((await call('protocols/evidence/commit',commit())).status>=400)
    assert.equal(await prisma.protocolEvidence.count({where:{obligationId:evidence.taskId}}),0)
    await prisma.photo.update({where:{id:photo.id},data:{moderationStatus:'APPROVED'}})
    await run('evidence',{protocolEvidence:evidence})
    assert.equal(await prisma.protocolEvidence.count({where:{obligationId:evidence.taskId}}),1)
    console.log('Scoped MCP photo preview, media revocation, removal and reviewed REST commit passed')
    const target=participants.find((r:{plantInstanceId:string})=>r.plantInstanceId===plants[1].id)
    const observationFixture=async(plantInstanceId:string,observedAt:Date)=>{
      const issue=await prisma.plantIssue.create({data:{plantInstanceId,title:observedAt.getTime()?'Leaf spot':'Prior symptom',category:'Other'}})
      return prisma.issueObservation.create({data:{issueId:issue.id,userId:user.id,observedAt,status:'Open',severity:'Minor',
        certainty:'Suspected',trend:'Stable',notes:'Private issue notes',eventIds:[]}})
    }
    const wrong=await observationFixture(plants[0].id,new Date())
    const prior=await observationFixture(plants[1].id,new Date(0))
    const matching=await observationFixture(plants[1].id,new Date())
    const issueRows=await check('care/issues?collectionId='+collectionId+'&plantInstanceId='+plants[1].id,undefined)
    assert(issueRows.items.some((r:{observations:{id:string}[]})=>r.observations.some(o=>o.id===matching.id)))
    const observed={enrollmentId:target.enrollmentId,version:target.version,taskId:target.pending[0].id,photoId:otherPhoto.id,
      answer:'Yes',observedAt:new Date().toISOString(),measurement:{value:0,unit:'mm'},observationId:matching.id}
    const observationArgs=(observationId:string)=>({collectionId,idempotencyKey:randomUUID(),protocolObservation:{...observed,observationId}})
    for(const invalid of [wrong,prior]) assert((await call('protocols/observation/preview',observationArgs(invalid.id))).status>=400)
    const issueProposal=await sdk.callTool({name:'protocols_observation_preview',arguments:observationArgs(matching.id)})
    assert(!issueProposal.isError,JSON.stringify(issueProposal))
    const observationPreview=(issueProposal.structuredContent as {previewId:string}).previewId
    await prisma.integrationMutationPreview.update({where:{id:observationPreview},data:{approvedAt:new Date()}})
    const saveObservation=()=>call('protocols/observation/commit',{collectionId,previewId:observationPreview,idempotencyKey:randomUUID()})
    await setGrants(withoutGrant('care.issues.read'))
    assert((await saveObservation()).status>=400)
    await setGrants(grants)
    await prisma.issueObservation.update({where:{id:matching.id},data:{severity:'Moderate'}})
    assert((await saveObservation()).status>=400)
    assert.equal(await prisma.protocolEvidence.count({where:{obligationId:observed.taskId}}),0)
    await run('observation',{protocolObservation:observed})
    const results=await check('protocols/history/read',{collectionId,enrollmentId:observed.enrollmentId})
    assert.deepEqual(results.items.find((item:{kind:string})=>item.kind==='EVALUATE').measurement,observed.measurement)
    assert(!JSON.stringify(results).includes(matching.id)&&!JSON.stringify(results).includes('Private issue notes'))
    const firstPage=await check('protocols/history/read',{collectionId,enrollmentId:observed.enrollmentId,limit:1})
    assert(firstPage.more&&firstPage.nextBeforeId===firstPage.items[0].id)
    const pageRequest={collectionId,enrollmentId:observed.enrollmentId,limit:1,beforeId:firstPage.nextBeforeId}
    const older=await sdk.callTool({name:'protocols_history_read',arguments:pageRequest})
    assert(!older.isError,JSON.stringify(older))
    const olderRow=(older.structuredContent as {items:unknown[]}).items[0]
    assert.deepEqual(olderRow,results.items[1])
    assert(!JSON.stringify([results,older.structuredContent]).includes('"actorId"'))
    assert.equal(results.items[1].kind,'EVALUATE')
    assert.equal(results.items[1].visitNumber,1)
    assert.equal(results.items[1].stageTitle,'Inspect')
    assert.equal(results.items[1].revisionNumber,1)
    assert.deepEqual((await check('protocols/history/read',{...pageRequest,enrollmentId})).items,[])
    console.log('REST and MCP history matched across a single-entry boundary and excluded a foreign cursor')
    console.log('Scoped issue evidence, stale review, revoked read, historical mismatch and zero measurement passed')
    const plain=await transaction(prisma,db=>editProtocol(db,actor,'plain-api-create',{operation:'CREATE',
      kind:'BOTANICAL',name:'Plain evaluation',draft:{category:'Fixture',description:'Plain test',outcome:'Review',
        stages:[{key:'inspect',title:'Inspect',evaluation:{question:'Roots?',reviewEvery:3,
          answers:[{label:'Yes',to:'complete'},{label:'Uncertain',to:'complete'}]}}]}}))
    await run('publish',{protocolPublish:{id:plain.id,version:1}})
    const plainRevision=await prisma.protocolRevision.findFirstOrThrow({where:{protocolId:plain.id}})
    const plainCampaign=await run('enroll',{enrollProtocol:{revisionId:plainRevision.id,title:'Plain evaluation',
      values:[],plantInstanceIds:[plants[0].id]}})
    const plainTarget=(await check('protocols/progress/read',{collectionId,campaignId:plainCampaign})).items[0]
    await run('evaluate',{protocolEvaluation:{enrollmentId:plainTarget.enrollmentId,version:plainTarget.version,
      taskId:plainTarget.pending[0].id,answer:'Yes',observedAt:new Date().toISOString()}})
    assert.equal(checkedWrites.size,9)
    console.log('All nine protocol write pairs denied missing grants through REST and MCP')
    const product=await prisma.treatmentProduct.create({data:{collectionId,name:'Fixture product'}})
    const safeguards={precautions:'Fixture precaution',incompatibilities:'Fixture conflict',disposalNotes:'Fixture disposal'}
    const recipe=await prisma.treatmentDefinition.create({data:{collectionId,name:'Fixture',slug:'mix',category:'OTHER',...safeguards,
      instructions:'Test only',applicationMethod:'OTHER',minimumIntervalDays:7,maximumApplications:3,
      defaultWaterVolumeMl:1000,
      products:{create:{collectionId,treatmentProductId:product.id,amount:1,unit:'ML'}}}})
    const defaults=treatmentExample()
    defaults.parameters.find(p=>p.key==='recipe')!.default=recipe.id
    const defaultTemplate=await transaction(prisma,db=>editProtocol(db,actor,'defaults-api-create',{
      operation:'CREATE',kind:'TREATMENT',name:'Default treatment',draft:defaults}))
    const protocolPublish={id:defaultTemplate.id,version:1}
    for(const change of ['product','recipe']){
      const proposal=await sdk.callTool({name:'protocols_publish_preview',arguments:{collectionId,protocolPublish,idempotencyKey:randomUUID()}})
      assert(!proposal.isError,JSON.stringify(proposal))
      const {previewId,summary}=proposal.structuredContent as {previewId:string;summary:string[]}
      assert.match(summary.join(' '),/Fixture product/)
      assert.match(summary.join(' '),/Fixture precaution/)
      await prisma.integrationMutationPreview.update({where:{id:previewId},data:{approvedAt:new Date()}})
      if(change==='product') await prisma.treatmentProduct.update({where:{id:product.id},data:{name:'Fixture product reviewed'}})
      else await prisma.treatmentDefinition.update({where:{id:recipe.id},data:{instructions:'Updated test only'}})
      const commit={collectionId,previewId,idempotencyKey:randomUUID()}
      assert.equal((await check('protocols/publish/commit',commit,409)).title,'preview_stale')
      assert((await sdk.callTool({name:'protocols_publish_commit',arguments:commit})).isError)
      assert.equal(await prisma.protocolRevision.count({where:{protocolId:defaultTemplate.id}}),0)
    }
    await run('publish',{protocolPublish})
    assert.equal(await prisma.protocolRevision.count({where:{protocolId:defaultTemplate.id}}),1)
    console.log('Publication bound the approved default recipe and product through REST and MCP')
    const rx=await transaction(prisma,db=>editProtocol(db,actor,'regimen-api',{operation:'STARTER',index:4}))
    await transaction(prisma,db=>editProtocol(db,actor,'regimen-publish',{operation:'PUBLISH',...rx}))
    const regimen=await prisma.protocolRevision.findFirstOrThrow({where:{protocolId:rx.id}})
    const single=await prisma.plantInstance.create({data:{collectionId,plantId:'PLAN-1',
      plantDefinitionId:definition.id,currentLocationId:source.id,instanceType:'ACQUIRED',status:'ACTIVE'}})
    const draft={collectionId,plantInstanceId:single.id,treatmentDefinitionId:recipe.id,revisionId:regimen.id,
      startDate:dateInputValue(new Date(),'America/New_York'),repeatCount:2,repeatIntervalDays:7,followUpDays:3}
    const schedule=treatmentExample()
    schedule.stages[0].actions[0].instructions='Stop and review if the test plant declines.'
    schedule.stages[1].evaluation!.question='Has the fixture changed?'
    const custom=await transaction(prisma,db=>editProtocol(db,actor,'custom-series-create',{
      operation:'CREATE',kind:'TREATMENT',name:'Custom series',draft:schedule}))
    await transaction(prisma,db=>editProtocol(db,actor,'custom-series-publish',{operation:'PUBLISH',...custom}))
    const customRevision=await prisma.protocolRevision.findFirstOrThrow({where:{protocolId:custom.id}})
    const original=await check('care/plans/preview',{...draft,idempotencyKey:randomUUID()})
    assert(original.summary.includes('Follow-up question · What response did you observe?'))
    draft.revisionId=customRevision.id
    schedule.stages[1].evaluation!.answers[0].label='Different outcome'
    const changed=await transaction(prisma,db=>editProtocol(db,actor,'changed-series-create',{
      operation:'CREATE',kind:'TREATMENT',name:'Changed series',draft:schedule}))
    await transaction(prisma,db=>editProtocol(db,actor,'changed-series-publish',{operation:'PUBLISH',...changed}))
    const incompatible=await prisma.protocolRevision.findFirstOrThrow({where:{protocolId:changed.id}})
    const rejected=await check('care/plans/preview',{...draft,revisionId:incompatible.id,idempotencyKey:randomUUID()},409)
    assert(JSON.stringify(rejected).includes('incompatible_treatment_schedule'))
    const denyTreatmentGrants=async(endpoint:string,body:Record<string,unknown>)=>{
      const plan=endpoint.startsWith('care/')
      const phase=endpoint.endsWith('preview')?'preview':'commit'
      const permissions=[endpoint.replaceAll('/','.'),'protocols.templates.read','protocols.progress.read',
        'plants.instances.read','plants.definitions.read','locations.read','recipes.read','products.read',
        'care.plans.read','treatments.history.read',...(plan?['botany.blooms.read','protocols.enroll.'+phase]:
          ['treatments.record.preview','treatments.record.commit','treatments.preparation.read',
            'treatments.preparation.preview','treatments.preparation.commit'])]
      for(const permission of permissions){
        await setGrants(withoutGrant(permission))
        const input={...body,idempotencyKey:randomUUID()}
        const denied=await check(endpoint,input,403)
        const tool=await sdk.callTool({name:endpoint.replaceAll('/','_'),arguments:input})
        assert(tool.isError,permission)
        for(const text of Object.values(safeguards)) assert(!JSON.stringify([denied,tool]).includes(text))
      }
      await setGrants(grants)
    }
    const rejectBoth=async(endpoint:string,args:Record<string,unknown>)=>{
      const before=await previewCount()
      const rest=await call(endpoint,{...args,idempotencyKey:randomUUID()})
      assert(rest.status>=400&&rest.status<500,endpoint+' returned '+rest.status)
      const tool=await sdk.callTool({name:endpoint.replaceAll('/','_'),arguments:{...args,idempotencyKey:randomUUID()}})
      assert(tool.isError,endpoint)
      assert(!JSON.stringify([rest,tool]).includes('Private foreign formulation'))
      assert.equal(await previewCount(),before)
    }
    const foreignRecipe=await prisma.treatmentDefinition.create({data:{collectionId:other.id,
      name:'Private foreign formulation',slug:'foreign',category:'OTHER'}})
    await rejectBoth('care/plans/preview',{...draft,treatmentDefinitionId:foreignRecipe.id})
    await rejectBoth('care/plans/preview',{...draft,plantInstanceId:foreign.id})
    await denyTreatmentGrants('care/plans/preview',draft)
    const propose=()=>sdk.callTool({name:'care_plans_preview',arguments:{...draft,idempotencyKey:randomUUID()}})
    await check('care/plans/preview',{...draft,repeatIntervalDays:2,idempotencyKey:randomUUID()},400)
    await check('care/plans/preview',{...draft,startDate:'2099-01-01',idempotencyKey:randomUUID()},409)
    const old=await propose()
    assert(!old.isError,JSON.stringify(old))
    for(const text of Object.values(safeguards)) assert(JSON.stringify(old.structuredContent).includes(text))
    const oldId=(old.structuredContent as {previewId:string}).previewId
    await prisma.integrationMutationPreview.update({where:{id:oldId},data:{approvedAt:new Date()}})
    await prisma.treatmentDefinition.update({where:{id:recipe.id},data:{instructions:'Reviewed fixture instructions'}})
    await check('care/plans/commit',{collectionId,previewId:oldId,idempotencyKey:randomUUID()},409)
    const offered=await propose()
    assert(!offered.isError,JSON.stringify(offered))
    const review=offered.structuredContent as {previewId:string,summary:string[]}
    assert(review.summary.includes('Reviewed fixture instructions'))
    assert(review.summary.includes('Protocol instructions · Stop and review if the test plant declines.'))
    assert(review.summary.includes('Follow-up question · Has the fixture changed?'))
    const planRequest={collectionId,previewId:review.previewId,idempotencyKey:randomUUID()}
    await check('care/plans/commit',planRequest,409)
    await prisma.integrationMutationPreview.update({where:{id:planRequest.previewId},data:{approvedAt:new Date()}})
    await denyTreatmentGrants('care/plans/commit',planRequest)
    assert.equal(await prisma.treatmentPlan.count({where:{plantInstanceId:single.id}}),0)
    const saved=await check('care/plans/commit',planRequest)
    assert.deepEqual(await check('care/plans/commit',planRequest),saved)
    assert.deepEqual((await sdk.callTool({name:'care_plans_commit',arguments:planRequest})).structuredContent,saved)
    await prisma.user.update({where:{id:user.id},data:{role:'SERVER_ADMIN'}})
    const planMember={collectionId,userId:user.id}
    await prisma.collectionMembership.updateMany({where:planMember,data:{status:'REMOVED'}})
    await check('care/plans/commit',planRequest,403)
    assert((await sdk.callTool({name:'care_plans_commit',arguments:planRequest})).isError)
    await prisma.collectionMembership.updateMany({where:planMember,data:{status:'ACTIVE'}})
    await prisma.user.update({where:{id:user.id},data:{role:user.role}})
    const linked=await prisma.treatmentPlan.findUniqueOrThrow({where:{id:saved.id},include:{protocolEnrollment:true,steps:true}})
    assert.equal(linked.protocolEnrollment?.revisionId,customRevision.id)
    const activation=await prisma.protocolHistory.findFirstOrThrow({where:{collectionId,
      enrollmentId:linked.protocolEnrollment!.id,kind:'ACTIVATE'}})
    assert.equal((activation.details as {approval:{previewId:string}}).approval.previewId,review.previewId)
    assert.equal(linked.steps.length,1)
    assert.equal(await prisma.domainEvent.count({where:{eventType:'treatment.plan_started',aggregateId:saved.id}}),1)
    await check('care/plans/control/preview',{collectionId,planId:saved.id,reason:'Wrong engine',
      planAction:'CANCEL',idempotencyKey:randomUUID()},404)
    console.log('MCP treatment preview, stale recipe, revoked enrollment, REST activation and legacy control exclusion passed')
    const started=new Date(Date.now()-2*86400000)
    const initiator={collectionId,userId:helper.id}
    await prisma.userTwoFactor.create({data:{userId:helper.id,enabledAt:started,secretCiphertext:'fixture'}})
    await transaction(prisma,db=>previewEnrollment(db,initiator,'rx-preview',{revisionId:regimen.id,title:'Regimen',
      targets:{by:'ACCESSION',ids:plants.map(p=>p.id)},values:{recipe:recipe.id}},started))
    const campaign=await transaction(prisma,db=>activate(db,initiator,'rx-activate','rx-preview',started))
    const links=await prisma.protocolEnrollment.findMany({where:{campaignId:campaign.campaignId},orderBy:{id:'asc'},
      include:{treatmentPlan:{include:{steps:true}}}})
    const applications=links.slice(0,2).map((e,i)=>({...(i===0?{individualVolumeMl:125.5}:{}),plantInstanceId:e.plantInstanceId,enrollmentId:e.id,
      version:e.version,stepId:e.treatmentPlan!.steps[0].id}))
    const mix={productId:product.id,preparedAt:new Date(Date.now()-180000).toISOString(),productAmount:2,
      productUnit:'ML',preparedVolume:2,volumeUnit:'L',applicationMethod:'OTHER'}
    const payload={collectionId,treatmentDefinitionId:recipe.id,preparedAndApplied:true,
      appliedAt:new Date(Date.now()-60000).toISOString(),mix,applications,plantInstanceIds:applications.map(a=>a.plantInstanceId)}
    const path='treatments/regimen/preview'
    const toggleInitiator=(role:'GARDENER'|'VIEWER')=>prisma.collectionMembership.update({where:{id:membership.id},data:{role}})
    const work=()=>getCareQueue(prisma,{collectionId,collectionSlug:collection.slug,userId:user.id,
      internalWorkflows:true,workflowSessionVerified:true,timezone:'America/New_York',persistQuietPlan:false})
    const treatmentKeys=links.map(link=>'TREATMENT:'+link.treatmentPlan!.steps[0].id)
    const unrelated='TREATMENT:'+linked.steps[0].id
    const beforeHold=await work()
    for(const key of [...treatmentKeys,unrelated]) assert.equal(beforeHold.filter(i=>i.key===key).length,1)
    await toggleInitiator('VIEWER')
    const duringHold=await work()
    assert(!duringHold.some(i=>treatmentKeys.includes(i.key)))
    assert.equal(duringHold.filter(i=>i.key===unrelated).length,1)
    for(const link of links){
      assert(duringHold.some(i=>i.key==='PROTOCOL:'+link.id&&i.title===authorityHold))
    }
    await check(path,{...payload,idempotencyKey:randomUUID()},409)
    assert((await sdk.callTool({name:'treatments_regimen_preview',arguments:{...payload,idempotencyKey:randomUUID()}})).isError)
    await toggleInitiator('GARDENER')
    const afterHold=await work()
    for(const key of treatmentKeys) assert.equal(afterHold.filter(i=>i.key===key).length,1)
    console.log('Queue removed revoked regimens immediately, retained unrelated treatment and restored eligible work once')
    const issue=await prisma.plantCondition.create({data:{collectionId,plantInstanceId:links[0].plantInstanceId,
      category:'OTHER',status:'RESOLVED',resolvedAt:new Date()}})
    await prisma.treatmentPlan.update({where:{id:links[0].treatmentPlan!.id},data:{plantConditionId:issue.id}})
    await check(path,{...payload,idempotencyKey:randomUUID()},409)
    await prisma.plantCondition.update({where:{id:issue.id},data:{status:'OPEN',resolvedAt:null}})
    for(const diff of [{applications:[],plantInstanceIds:[]},{plantInstanceIds:[]},
      {plantInstanceIds:[applications[0].plantInstanceId,foreign.id]},
      {treatmentDefinitionId:foreignRecipe.id},
      {applications:applications.map(a=>({...a,individualVolumeMl:1001}))},
      {applications:[{...applications[0],individualVolumeMl:2000},applications[1]]},
      {applications:applications.slice(1)},{applications:applications.map(a=>({...a,version:a.version+1}))},
      {mix:{...mix,productAmount:3}},{applications:applications.map((a,i)=>({...a,stepId:applications[1-i].stepId}))}]){
      await rejectBoth(path,{...payload,...diff})
    }
    await check('treatments/preparation/preview',{...payload,idempotencyKey:randomUUID()},400)
    await denyTreatmentGrants(path,payload)
    const proposal=await sdk.callTool({name:'treatments_regimen_preview',arguments:{...payload,idempotencyKey:randomUUID()}})
    assert(!proposal.isError,JSON.stringify(proposal))
    for(const text of Object.values(safeguards)) assert((proposal.structuredContent as {summary:string[]}).summary.some(line=>line.includes(text)))
    assert((proposal.structuredContent as {summary:string[]}).summary.some(line=>line.includes('125.5 mL applied')))
    assert.equal((proposal.structuredContent as {warnings:string[]}).warnings.filter(w=>w.includes('late · scheduled')).length,2)
    const rxPreview=(proposal.structuredContent as {previewId:string}).previewId
    const confirm={collectionId,previewId:rxPreview,idempotencyKey:randomUUID()}
    const applyPath='treatments/regimen/commit'
    await check(applyPath,confirm,409)
    if(process.env.VIB_BROWSER==='1'){
      const {chromium,expect}=await import('@playwright/test')
      const secret=randomUUID()
      await prisma.session.create({data:{userId:user.id,tokenHash:hashToken(secret),
        expiresAt:new Date(Date.now()+3600000),twoFactorVerifiedAt:new Date()}})
      const browser=await chromium.launch({channel:'chrome',headless:true})
      try{
        const context=await browser.newContext()
        const origin='http://localhost:3105'
        await context.addCookies([{name:'axildb_session',value:secret,url:origin}])
        const page=await context.newPage()
        for(const measured of [0,2,1]){
          const id=measured===1?rxPreview:(await check(path,{...payload,idempotencyKey:randomUUID(),
            applications:applications.map(a=>({...a,individualVolumeMl:measured?100:undefined}))})).previewId
          await page.goto(origin+'/account/integrations/review/'+id)
          await expect(page.locator('legend')).toContainText(measured+' measured · '+(2-measured)+' unknown')
          const attestation=page.getByRole('checkbox',{name:/I confirm this solution/})
          await expect(attestation).toHaveAccessibleName([/All individual volumes are unknown/,/All other individual volumes are unknown/,/every listed volume was measured/][measured])
          if(measured===1)await expect(page.getByText(/125\.5\s+mL applied/).first()).toBeVisible()
          await page.check('[name=completed]')
          await page.check('[name=warnings]')
          const approve=page.getByRole('button',{name:'Approve changes'})
          await approve.click()
          assert(await attestation.evaluate(el=>el.matches(':invalid')))
          assert.equal((await prisma.integrationMutationPreview.findUniqueOrThrow({where:{id}})).approvedAt,null)
          await attestation.check()
          await approve.click()
          await page.waitForURL(/approved=1/)
          assert((await prisma.integrationMutationPreview.findUniqueOrThrow({where:{id}})).approvedAt)
        }
        console.log('Browser confirmed unknown, measured and mixed applications with separate required attestation')
      }finally{await browser.close()}
    }else await prisma.integrationMutationPreview.update({where:{id:rxPreview},data:{approvedAt:new Date()}})
    const originalReview=await prisma.integrationMutationPreview.findUniqueOrThrow({where:{id:rxPreview}})
    const altered=JSON.parse(JSON.stringify(originalReview.parameters))
    altered.applications[0].individualVolumeMl=126
    await prisma.integrationMutationPreview.update({where:{id:rxPreview},data:{parameters:altered}})
    await check(applyPath,{...confirm,idempotencyKey:randomUUID()},409)
    await prisma.integrationMutationPreview.update({where:{id:rxPreview},data:{parameters:originalReview.parameters!}})
    await rejectBoth(applyPath,{...confirm,plantInstanceIds:[]})
    await rejectBoth(applyPath,{...confirm,applications:[],plantInstanceIds:[links[2].plantInstanceId]})
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId}}),0)
    console.log('Both transports rejected foreign treatment inputs, empty targets and substituted participants')
    await toggleInitiator('VIEWER')
    await check(applyPath,confirm,409)
    await toggleInitiator('GARDENER')
    await denyTreatmentGrants(applyPath,confirm)
    const otherRecipe=await prisma.treatmentDefinition.create({data:{collectionId,name:'Parallel fixture',slug:'parallel',
      category:'OTHER',products:{create:{collectionId,treatmentProductId:product.id,amount:2,unit:'ML'}}}})
    const overlap=await prisma.treatmentPlan.create({data:{collectionId,title:'Private parallel plan',
      plantInstanceId:applications[1].plantInstanceId,steps:{create:{collectionId,treatmentDefinitionId:otherRecipe.id,
        stepType:'APPLY_TREATMENT',title:'Parallel',scheduledAt:new Date()}}}})
    const retry={...payload,idempotencyKey:randomUUID()}
    await check(path,retry,409)
    await check(applyPath,confirm,409)
    for(const [name,args] of [['treatments_regimen_preview',retry],['treatments_regimen_commit',confirm]] as const){
      const blocked=await sdk.callTool({name,arguments:args})
      assert(blocked.isError&&!JSON.stringify(blocked).includes(overlap.title))
    }
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId}}),0)
    await prisma.treatmentPlan.update({where:{id:overlap.id},data:{status:'CANCELLED'}})
    console.log('Shared product on one participant blocked the whole reviewed preparation through REST and MCP')
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId}}),0)
    const result=await check(applyPath,confirm)
    assert.deepEqual(await check(applyPath,confirm),result)
    const applied=await prisma.treatmentApplication.findMany({where:{collectionId,batchItem:{batchId:result.id}}})
    assert.equal(applied.length,2)
    for(const application of applied){
      assert.equal(application.plantConditionId,application.plantInstanceId===issue.plantInstanceId?issue.id:null)
      const recorded=await prisma.protocolHistory.findFirstOrThrow({where:{collectionId,kind:'TreatmentApplication',
        details:{path:['sourceId'],equals:application.id}}})
      const details=recorded.details as {approval:{previewId:string;approvedBy:string};performedBy?:string}
      assert.equal(details.approval.previewId,rxPreview)
      assert.equal(details.approval.approvedBy,recorded.actorId)
      assert.equal(details.performedBy,undefined)
    }
    assert(applied.every(a=>a.doseAmount===null&&a.waterVolumeMl===null&&applications.some(t=>
      t.plantInstanceId===a.plantInstanceId&&t.stepId===a.treatmentPlanStepId)))
    assert.equal(await prisma.protocolEvidence.count({where:{collectionId,sourceType:'TreatmentApplication'}}),2)
    assert.equal((await prisma.treatmentPlanStep.findUniqueOrThrow({where:{id:links[2].treatmentPlan!.steps[0].id}})).status,'PENDING')
    const progressArgs={collectionId,campaignId:campaign.campaignId}
    const beforeVoid=await check('protocols/progress/read',progressArgs)
    const throughMcp=await sdk.callTool({name:'protocols_progress_read',arguments:progressArgs})
    assert.deepEqual(throughMcp.structuredContent,beforeVoid)
    assert.deepEqual(beforeVoid.items.map((item:{applications:unknown})=>item.applications),
      [1,1,0].map(completed=>({completed,planned:3})))
    const volumes=await check('treatments/preparation/read',{collectionId,preparationId:result.id})
    assert.equal(volumes.applications.length,2)
    for(const row of volumes.applications)
      assert.equal(row.individualVolumeMl,row.plantInstanceId===applications[0].plantInstanceId?125.5:null)
    assert.equal(volumes.remainingVolume,null)
    await prisma.treatmentApplicationOutcome.createMany({data:applied.map((a,i)=>({
      collectionId,treatmentApplicationId:a.id,effectiveness:i?'HELPFUL':'INEFFECTIVE'
    }))})
    const mistaken=applied[0]
    const enrolled=await prisma.protocolEnrollment.findFirstOrThrow({where:{collectionId,treatmentPlanId:mistaken.treatmentPlanId}})
    await transaction(prisma,db=>voidRegimenApplication(db,actor,'void-external-regimen',{applicationId:mistaken.id,
      planId:mistaken.treatmentPlanId,updatedAt:mistaken.updatedAt.toISOString(),enrollmentVersion:enrolled.version,
      reason:'Fixture correction',recordedInError:true},new Date()))
    const correctedPlan=await check('care/plans/read',{collectionId,planId:mistaken.treatmentPlanId})
    const disputedStep=correctedPlan.steps.find((step:{id:string})=>step.id===mistaken.treatmentPlanStepId)
    assert.equal(disputedStep.status,'REVIEW')
    assert.equal(disputedStep.applicationId,null)
    const corrected=await check('protocols/progress/read',{collectionId,enrollmentId:enrolled.id})
    assert.deepEqual(corrected.items[0].applications,{completed:0,planned:3})
    const read=await check('treatments/preparation/read',{collectionId,preparationId:result.id})
    assert.equal(read.applications.length,1)
    assert.equal(read.applications[0].applicationId,applied[1].id)
    assert.equal(read.applications[0].individualVolumeMl,applied[1].plantInstanceId===applications[0].plantInstanceId?125.5:null)
    assert.deepEqual(read.mix,mix)
    const outcomes='intelligence/history/read?collectionId='+collectionId
    const treatmentMetrics=(report:{metrics:{measure:string,count:number,sample:number}[]})=>
      report.metrics.filter(m=>m.measure.startsWith('Treatment · ')).map(m=>[m.measure,m.count,m.sample])
    assert.deepEqual(treatmentMetrics(await check(outcomes,undefined)),[['Treatment · HELPFUL',1,1]])
    const reader=await prisma.user.create({data:{email:'reader-'+suffix+'@example.test',passwordHash:'disabled',
      twoFactor:{create:{secretCiphertext:'fixture',enabledAt:new Date()}}}})
    const readerToken='axil_'+randomUUID()
    await prisma.integrationAuthorization.create({data:{userId:reader.id,clientId:client.id,
      tokenHash:hashToken(readerToken),grantsJson:JSON.stringify(grants),expiresAt:new Date(Date.now()+86400000)}})
    const planInput={collectionId,planId:applied[1].treatmentPlanId}
    const prepInput={collectionId,preparationId:result.id}
    const historyPath='treatments/history?collectionId='+collectionId
    const independent=await prisma.treatmentApplication.create({data:{collectionId,
      plantInstanceId:mistaken.plantInstanceId,treatmentNameSnapshot:'Independent care'}})
    await setGrants({...grants,'treatments.history.read':[{type:'resource',ids:[mistaken.plantInstanceId]}]})
    const narrowed=await check(historyPath,undefined)
    assert.deepEqual(narrowed.items.map((item:{id:string})=>item.id),[independent.id])
    await setGrants(grants)
    const isolated=async(ordinaryAccess=true)=>{
      for(const [route,body] of [['care/plans/read',planInput],['treatments/preparation/read',prepInput],
        [historyPath,undefined],[outcomes,undefined],['care/tasks/read',{collectionId}]] as const){
        const response=await call(route,body,readerToken)
        if([401,403,404].includes(response.status))continue
        assert.equal(response.status,200,route)
        if(route===historyPath){
          assert.deepEqual(response.data.items.map((item:{id:string})=>item.id),ordinaryAccess?[independent.id]:[])
          assert.equal(response.data.hasMore,false)
        }
        else if(route==='care/tasks/read'){
          for(const key of treatmentKeys)assert(!JSON.stringify(response.data).includes(key))
        }
        else if(route===outcomes)assert.deepEqual(treatmentMetrics(response.data),[])
        else assert.fail('Exposed linked record on '+route)
      }
    }
    await prisma.collection.update({where:{id:collectionId},data:{visibility:'PUBLIC'}})
    await isolated()
    await prisma.collection.update({where:{id:collectionId},data:{visibility:'PRIVATE'}})
    await prisma.user.update({where:{id:reader.id},data:{role:'SERVER_ADMIN'}})
    await isolated()
    await prisma.user.update({where:{id:reader.id},data:{role:'USER'}})
    const readerMember=await prisma.collectionMembership.create({data:{collectionId,userId:reader.id,role:'GARDENER',status:'ACTIVE'}})
    assert.equal((await call('care/plans/read',planInput,readerToken)).status,200)
    assert.equal((await call('treatments/preparation/read',prepInput,readerToken)).status,200)
    await prisma.userTwoFactor.update({where:{userId:reader.id},data:{enabledAt:null}})
    await isolated()
    await prisma.collectionMembership.update({where:{id:readerMember.id},data:{status:'REVOKED'}})
    await isolated(false)
    console.log('Linked regimen visibility and voided outcome exclusion passed')
    // The previously omitted accession remains eligible until the recorded product expiry changes.
    const omitted=links[2]
    const omittedStep=omitted.treatmentPlan!.steps[0].id
    const late={...payload,plantInstanceIds:[omitted.plantInstanceId],applications:[{
      plantInstanceId:omitted.plantInstanceId,enrollmentId:omitted.id,version:omitted.version,stepId:omittedStep}]}
    const expiryPreview=await sdk.callTool({name:'treatments_regimen_preview',arguments:{...late,idempotencyKey:randomUUID()}})
    assert(!expiryPreview.isError,JSON.stringify(expiryPreview))
    const expiryPreviewId=(expiryPreview.structuredContent as {previewId:string}).previewId
    await prisma.integrationMutationPreview.update({where:{id:expiryPreviewId},data:{approvedAt:new Date()}})
    await prisma.treatmentProduct.update({where:{id:product.id},data:{expirationDate:new Date(payload.appliedAt)}})
    await check(applyPath,{collectionId,previewId:expiryPreviewId,idempotencyKey:randomUUID()},409)
    await check(path,{...late,idempotencyKey:randomUUID()},409)
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId,plantInstanceId:omitted.plantInstanceId}}),0)
    assert.equal(await prisma.protocolEvidence.count({where:{collectionId,obligationId:omittedStep}}),0)
    assert.equal((await prisma.treatmentPlanStep.findUniqueOrThrow({where:{id:omittedStep}})).status,'PENDING')
    await prisma.treatmentDefinition.update({where:{id:recipe.id},data:{precautions:'Later revision'}})
    for(const {id} of applied){
      const saved=await prisma.treatmentApplication.findUniqueOrThrow({where:{id}})
      const safety=saved.safetySnapshotJson as Record<string,unknown>
      for(const [key,text] of Object.entries(safeguards)) assert.equal(safety[key],text)
    }
    console.log('Regimen plan, preparation and historical application retained the reviewed safety text')
    console.log('Changed product expiry invalidated an approved MCP preparation and fresh REST preview without recording treatment')
    console.log('MCP regimen selection, concentration checks, grant revocation, exact membership and REST retry passed')
    await setGrants(withoutGrant('protocols.progress.read'))
    assert((await call('protocols/progress/read',{collectionId})).status>=400)
    await setGrants(grants)
    // An approved composite writes ordinary care records. The worker consumes
    // their canonical events outside the group transaction, exactly as in production.
    {
      const ids:string[]=[]
      for(const plantId of ['GROUP-A','GROUP-B','GROUP-OMITTED']){
        const plant=await prisma.plantInstance.create({data:{plantId,collectionId,plantDefinitionId:definition.id,
          currentLocationId:source.id,instanceType:'ACQUIRED'}})
        ids.push(plant.id)
      }
      const draft=await transaction(prisma,db=>editProtocol(db,actor,'group-create',{operation:'CREATE',
        kind:'BOTANICAL',name:'Group visit',draft:{category:'Test',description:'Group visit',outcome:'Checked',
          stages:[{key:'check',title:'Check',next:'complete',actions:[
            {key:'water',kind:'WATER',title:'Water'},{key:'health',kind:'HEALTH_CHECK',title:'Inspect'}]}]}}))
      await transaction(prisma,db=>editProtocol(db,actor,'group-publish',{operation:'PUBLISH',...draft}))
      const revision=await prisma.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:draft.id}})
      const at=new Date(Date.now()-4*86400000)
      await transaction(prisma,db=>previewEnrollment(db,actor,'group-selection',{title:'Group review',
        revisionId:revision.id,targets:{by:'ACCESSION',ids},values:{}},at))
      await transaction(prisma,db=>activate(db,actor,'group-activate','group-selection',at))
      const performedDate=dateInputValue(new Date(Date.now()-86400000),'America/New_York')
      const children=['WATER','HEALTH_CHECK'].map(taskType=>({taskType,performedDate,plantInstanceIds:ids.slice(0,2)}))
      const input={collectionId,idempotencyKey:randomUUID(),children}
      await check('care/group/preview',{...input,physicallyCompleted:false},400)
      const proposed=await sdk.callTool({name:'care_group_preview',arguments:{...input,physicallyCompleted:true}})
      assert(!proposed.isError,JSON.stringify(proposed))
      const {previewId}=proposed.structuredContent as {previewId:string}
      const commit={collectionId,previewId,idempotencyKey:randomUUID()}
      await check('care/group/commit',commit,409)
      await prisma.integrationMutationPreview.update({where:{id:previewId},data:{approvedAt:new Date()}})
      const facts=()=>prisma.plantCareEvent.count({where:{collectionId,plantInstanceId:{in:ids}}})
      assert.equal(await facts(),0)
      const saved=await check('care/group/commit',commit)
      assert.deepEqual(await check('care/group/commit',commit),saved)
      const recordIds=saved.children.flatMap((row:{recordIds:string[]})=>row.recordIds)
      assert.equal(new Set(recordIds).size,4)
      assert.equal(await facts(),4)
      const events=await prisma.domainEvent.findMany({where:{collectionId,aggregateId:{in:recordIds},
        eventType:{in:['care.watered','care.health_checked']}}})
      assert.equal(events.length,4)
      const workerUrl=new URL(url)
      workerUrl.username='axil_worker'
      const worker=new PrismaClient({datasourceUrl:workerUrl.href})
      try{
        for(const event of [...events,...events]) await reconcileProtocolEvent(worker,event)
      }finally{await worker.$disconnect()}
      const links=await prisma.protocolEvidence.findMany({where:{collectionId,sourceType:'PlantCareEvent',sourceId:{in:recordIds}}})
      assert.equal(links.length,4)
      assert.deepEqual(new Set(links.map(row=>row.sourceId)),new Set(recordIds))
      const results=await prisma.protocolEnrollment.findMany({where:{collectionId,revisionId:revision.id}})
      assert.equal(results.length,3)
      for(const row of results) assert.equal(row.status,row.plantInstanceId===ids[2]?'ACTIVE':'COMPLETED')
      console.log('Composite MCP proposal, REST receipt replay and worker redelivery preserved four facts and the omitted participant')
      const unused=results.find(row=>row.plantInstanceId===ids[2])!
      const where={id:unused.id}
      const control=(command:'RETRY'|'CANCEL',version:number)=>({collectionId,idempotencyKey:randomUUID(),
        protocolControl:{command,version,enrollmentId:unused.id,reason:'Fixture review'}})
      await check('protocols/control/preview',control('RETRY',unused.version),409)
      // Simulate an exhausted worker retry after the composite. Both tasks remain outstanding.
      await prisma.protocolEnrollment.update({where,data:{status:'BLOCKED',attention:'Automatic transition failed',
        attempts:5,nextWakeAt:null,version:{increment:1}}})
      for(const command of ['RETRY','CANCEL'] as const){
        const prior=await prisma.protocolEnrollment.findUniqueOrThrow({where})
        const proposal=await sdk.callTool({name:'protocols_control_preview',arguments:control(command,prior.version)})
        assert(!proposal.isError,JSON.stringify(proposal))
        const {previewId}=proposal.structuredContent as {previewId:string}
        const body={collectionId,previewId,idempotencyKey:randomUUID()}
        await check('protocols/control/commit',body,409)
        await prisma.integrationMutationPreview.update({where:{id:previewId},data:{approvedAt:new Date()}})
        const commit=await sdk.callTool({name:'protocols_control_commit',arguments:body})
        assert(!commit.isError,JSON.stringify(commit))
        assert.deepEqual(await check('protocols/control/commit',body),commit.structuredContent)
        const updated=await prisma.protocolEnrollment.findUniqueOrThrow({where})
        assert.equal(updated.status,command==='RETRY'?'ACTIVE':'CANCELLED')
        const visit={enrollmentId:unused.id}
        assert.equal(await prisma.protocolObligation.count({where:{visit,status:'PENDING'}}),command==='RETRY'?2:0)
        assert.equal(await prisma.protocolEvidence.count({where:{obligation:{visit}}}),0)
        assert.equal(await prisma.protocolHistory.count({where:{enrollmentId:unused.id,kind:command}}),1)
      }
      assert.equal(await prisma.protocolEnrollment.count({where:{revisionId:revision.id,status:'COMPLETED'}}),2)
      console.log('Approved MCP retry and cancellation replayed through REST with no invented evidence or sibling changes')
    }
    const forBrowser=await prisma.protocolEnrollment.findUniqueOrThrow({where:{id:progress.items[2].enrollmentId},
      include:{plant:{select:{plantId:true}}}})
    const browserProposal=await sdk.callTool({name:'protocols_migrate_preview',arguments:{collectionId,
      idempotencyKey:randomUUID(),protocolMigration:{enrollmentId:forBrowser.id,version:forBrowser.version,revisionId:latest}}})
    assert(!browserProposal.isError,JSON.stringify(browserProposal))
    const browserReview=browserProposal.structuredContent as {summary:string[],previewId:string}
    assert.equal(browserReview.summary[0],'Accession · '+forBrowser.plant.plantId)
    assert(browserReview.summary.includes('Revision 1 → 3'))
    await prisma.user.update({where:{id:user.id},data:{emailVerifiedAt:new Date()}})
    const pendingEdit=await sdk.callTool({name:'protocols_edit_preview',arguments:{collectionId,
      idempotencyKey:recoveryFixtureId,protocolEdit:{operation:'STARTER',index:0}}})
    assert(!pendingEdit.isError)
    const pendingId=(pendingEdit.structuredContent as {previewId:string}).previewId
    await prisma.integrationMutationPreview.update({where:{id:pendingId},data:{approvedAt:new Date()}})
    {
      const plant=await prisma.plantInstance.create({data:{collectionId,plantDefinitionId:definition.id,
        plantId:'HISTORY-PRIVACY',instanceType:'ACQUIRED'}})
      const query={collectionId,plantInstanceId:plant.id}
      const fact={...query,eventType:'WATERED',userId:user.id}
      const original=await prisma.plantCareEvent.create({data:{...fact,notes:'Ordinary care note'}})
      const copied=await prisma.plantCareEvent.create({data:{...fact,notes:'Private historical instruction',
        metadata:{source:'WORKFLOW',workflowRunId:'earlier-run'}}})
      const linked=await prisma.plantCareEvent.create({data:{...fact,notes:'Private historical result'}})
      await prisma.workflowRun.create({data:{collectionId,title:'Archived procedure',status:'COMPLETED',startedByUserId:user.id,
        steps:{create:{collectionId,stepType:'WATER',title:'Historical step',status:'COMPLETED',
          outputJson:{createdRecords:[{type:'PLANT_CARE_EVENT',id:linked.id}]}}}}})
      const path='care/history?'+new URLSearchParams(query)
      const history=await check(path,undefined)
      const result=await sdk.callTool({name:'care_history_read',arguments:query})
      assert(!result.isError,JSON.stringify(result))
      assert.deepEqual(result.structuredContent,history)
      assert.equal(history.items.length,3)
      for(const event of [original,copied,linked]){
        const item=history.items.find((row:{id:string})=>row.id===event.id)
        assert.equal(item.eventType,event.eventType)
        assert.equal(item.performedAt,event.performedAt.toISOString())
        assert.equal(item.notes,event===original?original.notes:null)
      }
      assert(!JSON.stringify(result).includes('Private historical'))
      assert.equal((await check(path+'&limit=1',undefined)).hasMore,true)
      console.log('REST and MCP retained ordinary care notes, withheld archived instructions and preserved care facts')
    }
    await sdk.close()
    console.log('REST, MCP, explicit attestation, approval, stale decision and grant revocation passed')
  } finally { await prisma.$disconnect() }
}
void (restored?verifyRestoredReview():main()).catch(e=>{console.error(e);process.exitCode=1})
