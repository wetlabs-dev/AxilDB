import { recipeLifecycleStates } from '@/lib/recipe-availability'
import { z } from 'zod'
import { writeIdentity } from './workflow-contracts'
const id=z.string().min(1).max(100)
export const recipeId=z.object({collectionId:id,id}).strict()
export const assignmentRead=z.object({collectionId:id,plantInstanceId:id}).strict()
export const assignmentWrite=assignmentRead.extend({mode:z.enum(['SET','INHERIT']),recipeId:id.optional(),expectedUpdatedAt:z.iso.datetime(),...writeIdentity})
export const lifecycle=recipeId.extend({expectedUpdatedAt:z.iso.datetime(),...writeIdentity})
export const compare=z.object({collectionId:id,sourceId:id,destinationId:id,nearTolerancePercent:z.number().min(0).max(25).default(0)}).strict()
export const merge=z.object({collectionId:id,mappings:z.array(z.object({sourceId:id,destinationId:id}).strict()).min(1).max(20),guidancePolicy:z.literal('RETAIN_SOURCE'),...writeIdentity}).strict()
export const moveTarget=z.object({id,expectedCurrentLocationId:id.nullable()}).strict()
export const move=z.object({collectionId:id,plants:z.array(moveTarget).min(1).max(50),destinationLocationId:id,notes:z.string().max(4000).default(''),compatibilityAcknowledged:z.boolean().default(false),compatibilityNote:z.string().max(4000).default(''),...writeIdentity}).strict()
export const singleMove=move.extend({plants:z.array(moveTarget).length(1)})
export const statusInput=z.object({id}).strict()
export const result=z.object({status:z.literal('completed'),ids:z.array(id),changed:z.number().int().nonnegative(),previewId:id.optional()}).strict()
const reference=z.object({id,recipeId:id.nullable(),source:z.enum(['override','definition','none','disabled']),cadenceStatus:z.enum(['SCHEDULED','NOT_APPLICABLE','NOT_SCHEDULED']),updatedAt:z.string()}).strict()
export const assignmentOutput=reference.extend({inheritedRecipeId:id.nullable(),directRecipeId:id.nullable(),cadence:z.object({interval:z.number(),unit:z.string()}).nullable()})
export const usageOutput=z.object({recipeId:id,active:z.boolean(),draft:z.boolean(),lifecycleStatus:z.enum(recipeLifecycleStates),archivedAt:z.string().nullable(),supersededById:id.nullable(),definitionIds:z.array(id),directPlantIds:z.array(id),effectivePlantIds:z.array(id),inheritedPlantIds:z.array(id),potentialPlantIds:z.array(id),historicalCount:z.number().int(),pending:z.object({kind:z.literal('DERIVED_QUEUE'),carePreviewCount:z.number().int().nonnegative(),scheduledPlantIds:z.array(id)}),guidance:z.record(z.string(),z.string().nullable())}).strict()
export const compareOutput=z.object({sourceId:id,destinationId:id,classification:z.enum(['IDENTICAL','EQUIVALENT','NEAR','DIFFERENT','INCOMPLETE','AMBIGUOUS']),differences:z.array(z.string()),normalized:z.array(z.object({recipeId:id,ingredients:z.array(z.object({productId:id,dimension:z.string(),perLiter:z.string()}))})),labelVerified:z.literal(false),nearTolerancePercent:z.number()}).strict()
export const previewOutput=z.object({status:z.literal('confirmation_required'),previewId:id,approvalUrl:z.string(),expiresAt:z.string(),purpose:z.enum(['RELATIONAL','MOVEMENT','INSPECTION','PROPAGATION','PARENTAGE','CULTIVAR','RETIREMENT']),summary:z.array(z.string()),warnings:z.array(z.string())}).strict()
export const statusOutput=z.object({previewId:id,operation:z.string(),status:z.enum(['pending','approved','denied','expired','invalidated','committed']),expiresAt:z.string(),approvalUrl:z.string()}).strict()
export const profileAssignment=z.object({
  collectionId:id,plantInstanceIds:z.array(id).min(1).max(50),profileId:id.nullable(),overridePolicy:z.enum(['KEEP','CLEAR']).default('KEEP'),...writeIdentity,
}).strict()
