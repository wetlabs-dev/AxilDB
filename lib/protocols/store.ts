import { validateRegimenDefaults } from './regimen'
import { createHash, randomBytes } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { collectionRoleAtLeast } from '../roles'
import { validateDefinition, type Definition, type Values } from './definition'
import { starters } from './starters'

export type DB = Prisma.TransactionClient
// Internal provenance from the locked integration preview. Never read this from a command payload.
export type Actor = { userId: string; collectionId: string; approval?:{previewId:string;approvedAt:string;approvedBy:string} }
export const json = (input: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(input))
// Bind approvals only. Record digests and committed retry keys must survive a restore.
export async function reviewDigest(db:DB,input:unknown) {
  const rows=await db.$queryRaw<{generation:string}[]>`SELECT generation FROM public.protocol_review_epoch`
  if(rows.length!==1||!rows[0].generation) throw Error('Workflow review identity unavailable.')
  return digest([rows[0].generation,input])
}

export function digest(input: unknown) {
  const canonical = JSON.stringify(input, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k,item[k]])) : item)
  return createHash('sha256').update(canonical).digest('hex')
}

export async function hasAuthority(db: DB, actor: Actor, role: 'GARDENER' | 'MANAGER') {
  const { collectionId, userId } = actor
  const membership = await db.collectionMembership.findFirst({
    where: { collectionId, userId, status: 'ACTIVE', user: { disabledAt: null }, collection: { status: 'ACTIVE' } },
    select: { role: true },
  })
  return collectionRoleAtLeast(membership?.role,role) &&
    Boolean((await db.userTwoFactor.findUnique({ where: { userId }, select: { enabledAt: true } }))?.enabledAt)
}

export async function authorize(db: DB, actor: Actor, role: 'GARDENER' | 'MANAGER') {
  if (!await hasAuthority(db,actor,role)) throw Error('Active membership and two-factor authentication required.')
}

export async function enrollmentAuthorized(db:DB,e:{collectionId:string;context:Prisma.JsonValue;campaign:{initiatedBy:string}}) {
  const userId=(e.context as {initiatedBy?:string}|null)?.initiatedBy??e.campaign.initiatedBy
  return hasAuthority(db,{collectionId:e.collectionId,userId},'GARDENER')
}

export async function transaction<T>(client: PrismaClient, execute: (db: DB) => Promise<T>) {
  for (let attempt=0;;attempt++) {
    try {
      return await client.$transaction(execute,{ isolationLevel: 'Serializable', timeout: 20000, maxWait: 5000 })
    } catch (error) {
      if (attempt >= 3 || !(error instanceof Error && 'code' in error && (error.code === 'P2034' || error.code === 'P2002' ||
          (error.code === 'P2010' && 'meta' in error && ['40001','40P01'].includes((error.meta as {code:string})?.code))))) throw error
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt+1)))
    }
  }
}

export async function once<T extends object>(db: DB, actor: Actor, requestKey: string, request: unknown,
  role: 'GARDENER' | 'MANAGER', execute: () => Promise<T>): Promise<T> {
  await authorize(db,actor,role)
  if (!/^[a-zA-Z0-9_.:-]{8,128}$/.test(requestKey)) throw Error('Invalid request key')
  const where = { collectionId: actor.collectionId, actorId: actor.userId, requestKey }
  const hash = digest(request)
  const prior = await db.protocolReceipt.findUnique({ where: { collectionId_actorId_requestKey: where } })
  if (prior) {
    if (prior.digest !== hash) throw Error('Request key already used for another change')
    return prior.result as T
  }
  const result = await execute()
  await db.protocolReceipt.create({ data: { ...where, digest: hash, result: json(result) } })
  return result
}

export async function validateReferences(db: DB, collectionId: string, def: Definition, values?: Values) {
  const snapshots: Record<string,unknown> = {}
  for (const param of def.parameters) {
    const id = values ? values[param.key] : param.default
    if (typeof id !== 'string') continue
    const where = { collectionId, id }
    const ref = param.type === 'LOCATION' ? await db.location.findFirst({ where:{...where,status:"ACTIVE"}, select: { id: true, name: true } })
      : param.type === 'TREATMENT' ? await db.treatmentDefinition.findFirst({
        where: { ...where, active: true, archivedAt: null },
        select: { id: true, name: true, updatedAt: true, defaultDoseAmount: true, defaultDoseUnit: true,
          defaultWaterVolumeMl: true, minimumIntervalDays: true, maximumApplications: true },
      })
      : param.type === 'SUBSTRATE' ? await db.substrateRecipeVersion.findFirst({
        where: { ...where, status: 'ACTIVE', recipe: { collectionId, archivedAt: null }, activeForRecipe: { collectionId, archivedAt: null } },
        select: { id: true, versionNumber: true },
      })
      : param.type === 'PROFILE' ? await db.inspectionProfile.findFirst({
        where: { ...where, archived: false }, select: { id: true, version: true, name: true, health:true, healthUnit:true, pest:true, pestUnit:true },
      }) : undefined
    if (ref === null) throw Error('Unavailable collection reference for ' + param.label)
    if (ref) snapshots[param.key] = ref
  }
  return snapshots
}

const id = z.string().min(1).max(100)
const draft = z.record(z.string().max(80),z.json()).refine(x => JSON.stringify(x).length <= 100000)
const version = z.number().int().positive()
export const editSchema = z.discriminatedUnion('operation',[
  z.strictObject({ operation: z.literal('CREATE'), name: z.string().trim().min(1).max(160),
    kind: z.enum(['BOTANICAL','TREATMENT']), draft }),
  z.strictObject({ operation: z.literal('SAVE'), id, version, name: z.string().trim().min(1).max(160), draft }),
  z.strictObject({ operation: z.literal('STARTER'), index: z.number().int().min(0).max(starters.length-1) }),
  z.strictObject({ operation: z.enum(['PUBLISH','ARCHIVE','RESTORE','DELETE','DUPLICATE']), id, version }),
])
export async function reviewPublication(db:DB,collectionId:string,row:{draft:unknown;kind:string;name:string;archivedAt:Date|null}) {
  if (row.archivedAt) throw Error('Review the current archive status.')
  const definition = validateDefinition({ ...row.draft as object, kind: row.kind, name: row.name })
  const references = await validateReferences(db,collectionId,definition)
  const recipe = await validateRegimenDefaults(db,collectionId,definition)
  return {definition,references,recipe:recipe??null}
}

export async function editProtocol(db: DB, actor: Actor, requestKey: string, raw: unknown) {
  const input = editSchema.parse(raw)
  const { collectionId, userId } = actor
  const starter = input.operation === 'STARTER' ? starters[input.index] : null
  const key = starter ? 'starter.' + digest([collectionId,starter.name]) : requestKey
  return once(db,actor,requestKey,input,'MANAGER',async () => {
    const create = async (name: string, kind: string, body: unknown, starterId?: string) => {
      const data = { name, kind, collectionId, draft: json(body), createdBy:userId, modifiedBy:userId }
      if (starterId) {
        // Serializable prefix lookup also finds the original deterministic IDs.
        // A new generation must never accept a form for a deleted example.
        const prefix = starterId.slice(0,32)
        const existing = await db.protocol.findFirst({ where: { collectionId, id: { startsWith: prefix } } })
        if (existing) return existing
        starterId = prefix + randomBytes(16).toString('hex')
      }
      return db.protocol.create({ data: { ...data, id: starterId } })
    }
    async function apply() {
      if (input.operation === 'STARTER') return create(starter!.name, starter!.kind, starter, key.slice(8))
      if (input.operation === 'CREATE') return create(input.name,input.kind,input.draft)
      const where = { collectionId, id: input.id, version: input.version }
      const row = await db.protocol.findFirstOrThrow({ where })
      if (input.operation === 'DUPLICATE') return create((row.name.slice(0,150)+' copy'),row.kind,row.draft)
      if (!!row.archivedAt !== (input.operation === 'RESTORE')) throw Error('Review the current archive status.')
      if (input.operation === 'DELETE') {
        if (row.published || await db.protocolRevision.count({where: {protocolId:row.id}}))
          throw Error('Archive published protocols to preserve history.')
        return db.protocol.delete({where})
      }
      const data: Prisma.ProtocolUpdateInput = { modifiedBy: userId, version: { increment: 1 } }
      if (input.operation === 'SAVE') {
        data.draft = json(input.draft)
        data.name = input.name
      } else if (input.operation === 'PUBLISH') {
        const {definition} = await reviewPublication(db,collectionId,row)
        const number = (row.published ?? 0) + 1
        await db.protocolRevision.create({data: { collectionId, protocolId: row.id, number,
          definition: json(definition), digest: digest(definition), publishedBy: userId }})
        data.published = number
      } else data.archivedAt = input.operation === 'ARCHIVE' ? new Date() : null
      return db.protocol.update({where,data})
    }
    const saved = await apply()
    await db.auditLog.create({data: { collectionId,userId, entityId:saved.id, entityType:'Protocol',
      action:input.operation, metadata:JSON.stringify({version:saved.version,published:saved.published,approval:actor.approval}) }})
    return { id:saved.id, version:saved.version }
  })
}
