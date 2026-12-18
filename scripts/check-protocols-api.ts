import { editProtocol,transaction } from '../lib/protocols/store'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest } from '../lib/integrations/rest'
import { mcpRequest } from '../lib/integrations/mcp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const url = new URL(process.env.DATABASE_URL || '')
assert(
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.port === '55445' &&
    url.pathname === '/axildb_integrations',
  'Disposable test database required'
)
process.env.NEXT_PUBLIC_APP_URL = 'https://axildb.example.test'
for (const key of [
  'AXILDB_INTEGRATION_RATE_LIMIT',
  'AXILDB_INTEGRATION_USER_RATE_LIMIT',
  'AXILDB_INTEGRATION_CLIENT_RATE_LIMIT',
  'AXILDB_INTEGRATION_INCOMING_RATE_LIMIT',
])
  process.env[key] = '1000'
const base = process.env.NEXT_PUBLIC_APP_URL
async function main() {
  const suffix = randomUUID(),
    token = `axil_${randomUUID()}`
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
    const run=async(action:string,params:object)=>{
      const preview=await check('protocols/'+action+'/preview',{...params,collectionId,idempotencyKey:randomUUID()})
      const commit={collectionId,idempotencyKey:randomUUID(),previewId:preview.previewId}
      const route='protocols/'+action+'/commit'
      await check(route,commit,409)
      await prisma.integrationMutationPreview.update({where:{id:preview.previewId},data:{approvedAt:new Date()}})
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
    await run('enroll',{enrollProtocol:{revisionId,title:'Test',values:[],plantInstanceIds:plants.map(p=>p.id)}})
    const progress=await check('protocols/progress/read',{collectionId})
    assert.equal(progress.items.length,3)
    const tool=await sdk.callTool({name:'protocols_progress_read',arguments:{collectionId}})
    assert(!tool.isError,JSON.stringify(tool))
    const {enrollmentId,version,pending}=progress.items[0]
    const taskId=pending.find((t:{kind:string})=>t.kind==='DEFLASK').id
    const report={enrollmentId,version,taskId,action:'DEFLASK',performedAt:new Date().toISOString(),physicallyCompleted:true}
    const stale=await check('protocols/control/preview',{collectionId,idempotencyKey:randomUUID(),protocolControl:{
      enrollmentId,version,command:'PAUSE',reason:'Test'}})
    await prisma.integrationMutationPreview.update({where:{id:stale.previewId},data:{approvedAt:new Date()}})
    await check('protocols/report/preview',{collectionId,idempotencyKey:randomUUID(),protocolReport:{...report,physicallyCompleted:false}},400)
    await run('report',{protocolReport:report})
    await check('protocols/control/commit',{collectionId,idempotencyKey:randomUUID(),previewId:stale.previewId},409)
    const history=await check('protocols/history/read',{collectionId,enrollmentId})
    assert(history.items.some((r:{kind:string})=>r.kind==='REPORT'))
    const actor={collectionId,userId:user.id}
    const photoTemplate=await transaction(prisma,db=>editProtocol(db,actor,'photo-api-create',{operation:'CREATE',
      kind:'BOTANICAL',name:'Photo evaluation',draft:{category:'Fixture',description:'Photo test',outcome:'Review',
        stages:[{key:'inspect',title:'Inspect',evaluation:{question:'Roots?',photo:'REQUIRED',
          answers:[{label:'Yes',to:'complete'},{label:'Uncertain',to:'complete'}]}}]}}))
    await run('publish',{protocolPublish:{id:photoTemplate.id,version:1}})
    const published=(await check('protocols/templates/read',{collectionId,protocolId:photoTemplate.id})).items[0]
    assert.equal(published.stages[0].photo,'REQUIRED')
    assert.deepEqual(published.stages[0].answers,['Yes','Uncertain'])
    const campaignId=await run('enroll',{enrollProtocol:{revisionId:published.revisionId,title:'Photo evaluation',
      values:[],plantInstanceIds:[plants[0].id]}})
    const photoTarget=(await check('protocols/progress/read',{collectionId,campaignId})).items[0]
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
    await setGrants({...grants,'protocols.evidence.commit':[]})
    assert((await call(previewRoute,request(photo.id))).status>=400)
    await setGrants(grants)
    const response=await sdk.callTool({name:'protocols_evidence_preview',arguments:request(photo.id)})
    assert(!response.isError,JSON.stringify(response))
    const previewId=(response.structuredContent as {previewId:string}).previewId
    assert(previewId)
    await prisma.integrationMutationPreview.update({where:{id:previewId},data:{approvedAt:new Date()}})
    const commit=()=>({collectionId,previewId,idempotencyKey:randomUUID()})
    await setGrants({...grants,'media.timeline.read':[]})
    assert((await call('protocols/evidence/commit',commit())).status>=400)
    await setGrants(grants)
    await prisma.photo.update({where:{id:photo.id},data:{moderationStatus:'REMOVED'}})
    assert((await call('protocols/evidence/commit',commit())).status>=400)
    assert.equal(await prisma.protocolEvidence.count({where:{obligationId:evidence.taskId}}),0)
    await prisma.photo.update({where:{id:photo.id},data:{moderationStatus:'APPROVED'}})
    await run('evidence',{protocolEvidence:evidence})
    assert.equal(await prisma.protocolEvidence.count({where:{obligationId:evidence.taskId}}),1)
    console.log('Scoped MCP photo preview, media revocation, removal and reviewed REST commit passed')
    await setGrants({...grants,'protocols.progress.read':[]})
    assert((await call('protocols/progress/read',{collectionId})).status>=400)
    await sdk.close()
    console.log('REST, MCP, explicit attestation, approval, stale decision and grant revocation passed')
  } finally { await prisma.$disconnect() }
}
main().catch(e=>{console.error(e);process.exitCode=1})
