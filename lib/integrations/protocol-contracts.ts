import { evaluationMeasurement } from '../protocols/evaluation'
import { reportKinds } from '../protocols/requirements'
import { z } from 'zod'
import { scope } from './intelligence-contracts'
import { writeIdentity } from './workflow-contracts'

const id=z.string().min(1).max(100)
const page={offset:z.number().int().min(0).max(5000).default(0),limit:z.number().int().positive().max(25).default(10)}
export const templates=scope.extend({...page,protocolId:id.optional(),revisionId:id.optional()})
export const library=z.strictObject({more:z.boolean(),items:z.array(z.strictObject({
  protocolId:id,revisionId:id,number:z.number(),current:z.boolean(),name:z.string(),kind:z.string(),category:z.string(),
  parameters:z.array(z.strictObject({key:id,label:z.string(),type:z.string(),required:z.boolean(),unit:z.string().optional(),
    min:z.number().optional(),max:z.number().optional(),default:z.union([z.string(),z.number(),z.boolean()]).optional(),choices:z.array(z.string()).optional()})),
  stages:z.array(z.strictObject({key:id,title:z.string(),actions:z.array(z.string()),question:z.string().optional(),reviewEvery:z.number().int().min(1).max(1000).optional(),photo:z.enum(['NONE','OPTIONAL','REQUIRED']).optional(),answers:z.array(z.string()).optional()}))
}))})
export const progress=scope.extend({...page,enrollmentId:id.optional(),plantInstanceId:id.optional(),campaignId:id.optional(),
  status:z.enum(['ACTIVE','COMPLETED','PAUSED','CANCELLED','BLOCKED','RETIRED','PENDING']).optional()})
export const enrollments=z.strictObject({more:z.boolean(),items:z.array(z.strictObject({
  enrollmentId:id,version:z.number(),revisionId:id,plantInstanceId:id,plantId:z.string(),campaignId:id,campaign:z.string(),
  status:z.string(),stage:z.string().nullable(),assigneeId:id.nullable(),nextWakeAt:z.string().nullable(),attention:z.string().nullable(),
  applications:z.strictObject({completed:z.number().int().nonnegative(),planned:z.number().int().positive().nullable()}).nullable(),
  pending:z.array(z.strictObject({id,kind:z.string(),required:z.boolean(),dueAt:z.string(),occurrence:z.number()})),
}))})
export const history=scope.extend({...page,enrollmentId:id,beforeId:id.optional()})
export const timeline=z.strictObject({more:z.boolean(),nextBeforeId:id.optional(),items:z.array(z.strictObject({id,at:z.string(),kind:z.string(),
  visitNumber:z.number().int().positive().optional(),revisionNumber:z.number().int().positive().optional(),stageTitle:z.string().optional(),
  answer:z.string().optional(),measurement:evaluationMeasurement.optional(),taskId:id.optional(),sourceId:z.string().optional()}))})
const base=scope.extend(writeIdentity)
export const enroll=base.extend({enrollProtocol:z.strictObject({revisionId:id,campaignId:id.optional(),title:z.string().trim().min(1).max(160),
  plantInstanceIds:z.array(id).min(1).max(50),values:z.array(z.strictObject({key:id,value:z.union([z.boolean(),z.number(),z.string().max(2000)])})).max(50)})})
const target={enrollmentId:id,version:z.number().int().positive()}
const reason=z.string().trim().min(1).max(1000)
export const control=base.extend({protocolControl:z.discriminatedUnion('command',[
  z.strictObject({...target,command:z.literal('PAUSE'),reason}),
  z.strictObject({...target,command:z.literal('RESUME')}),
  z.strictObject({...target,command:z.literal('CANCEL'),reason}),
  z.strictObject({...target,command:z.literal('ASSIGN'),assigneeId:id.nullable()}),
  z.strictObject({...target,command:z.literal('RETRY'),reason}),
])})
export const evaluate=base.extend({protocolEvaluation:z.strictObject({...target,taskId:id,answer:z.string().min(1).max(160),
  observedAt:z.iso.datetime(),measurement:evaluationMeasurement.optional(),notes:reason.optional()})})
export const observation=base.extend({protocolObservation:evaluate.shape.protocolEvaluation.extend({observationId:id,photoId:id.optional()})})
export const evidence=base.extend({protocolEvidence:evaluate.shape.protocolEvaluation.extend({photoId:id})})
export const report=base.extend({protocolReport:z.strictObject({...target,taskId:id,performedAt:z.iso.datetime(),
  action:z.enum(reportKinds),physicallyCompleted:z.literal(true),notes:reason.optional()})})
export const edit=base.extend({protocolEdit:z.discriminatedUnion('operation',[
  z.strictObject({operation:z.literal('STARTER'),index:z.number().int().min(0).max(4)}),
  z.strictObject({operation:z.literal('RENAME'),id,version:target.version,name:z.string().trim().min(1).max(160)}),
  z.strictObject({operation:z.enum(['DUPLICATE','ARCHIVE','RESTORE']),id,version:target.version}),
])})
export const publish=base.extend({protocolPublish:z.strictObject({id,version:target.version})})

export const migration=base.extend({protocolMigration:z.strictObject({...target,revisionId:id})})

export const insights=scope
const count=z.number().int().nonnegative()
export const insightCounts=z.strictObject({asOf:z.iso.datetime(),open:count,active:count,blocked:count,
  conflict:count,substrate:count,lateEvaluation:count,lateTreatment:count})

export const campaign=scope.extend({campaignId:id,page:z.number().int().min(0).max(999999).default(0)})
export const campaignReport=z.strictObject({
  campaignId:id,title:z.string(),originalRevisionId:id,originalRevision:count,zone:z.string(),asOf:z.iso.datetime(),
  total:count,accessions:count,completed:count,cancelled:count,retired:count,historicalReview:count,blocked:count,
  conflicts:count,applications:count,due:count,more:z.boolean(),
  outcomes:z.array(z.strictObject({outcome:z.string().nullable(),count})).max(8),
  dates:z.array(z.strictObject({day:z.string().nullable(),count})).max(25),
  groups:z.array(z.strictObject({revision:id,number:count,stage:z.string().nullable(),title:z.string().nullable(),
    status:z.string(),ended:z.boolean(),count})).max(25)
})
