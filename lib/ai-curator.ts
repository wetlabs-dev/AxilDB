import { curatorTask, resolveModel } from './task-models'
import { fertilizerInstructions, fertilizerPlan, followUp, reconcileFertilizers } from './fertilizer-research'
import { CreditPaused, currentCreditPause, exhausted as creditExhausted } from './ai-credits'
import { wishJob, wishInstruction, wishProposal, decodeInput } from './wishlist-draft'
import { isServerAdminRole, collectionRoleAtLeast } from './roles'
import { reviewedResearchReason, reviewedDefinitionReason } from './curator-research'
import { enqueueCalibrationBatch, runCalibrationJob } from '@/lib/cadence-calibration'
import { consolidationContext, husbandryLinkTarget, validCompatibilityAssessment, lockHusbandryGraph, validateHusbandryLinkProposal, husbandryFingerprint, criticalGuideConflicts } from '@/lib/husbandry-consolidation'
import { validWindowRecommendation } from '@/lib/repotting'
import { curatorInheritance, linkedCarePolicy, linkedCareFields, visibleLinkedCareSuggestion } from '@/lib/ai-curator-inheritance'
import { curatorJsonInstruction, curatorResponseFormat, parseCuratorResponse, CuratorResponseError } from '@/lib/ai-curator-response'
import { catalogDenied, catalogIncident, isCuratorHistoryConflict } from '@/lib/ai-curator-job-recovery'
import { cadenceRecommendationShape, cadenceResearchInstructions } from '@/lib/cadence-recommendations'
import { cadenceResearchContext, missingActivities, persistCadenceRecommendations, researchDefinitionInclude } from '@/lib/cadence-research'
import { assertMigrationOutboundReleased } from '@/lib/migration-hold'
import { createHash, randomUUID } from 'crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { evaluatePlantDefinitionCompletenessBatch, isUsableRepresentativeImagePhoto, type CompletenessCategoryKey, type PlantDefinitionCompleteness } from '@/lib/plant-definition-completeness'
import { AwaitingResponse, DeferredBlocked, deferredModels, transaction as withinTransaction, fingerprint, pollDeferred, submitDeferred, type Delivery } from './deferred-ai'
import { estimateAiCostDollars, WEB_SEARCH_CALL_DOLLARS } from '@/lib/ai-pricing'
import { backgroundServiceHealth } from '@/lib/background-services'
import { environmentalHusbandryFields, husbandryFieldNames, husbandrySummaryChoices, isHusbandrySummaryChoiceField, type HusbandrySummaryField } from '@/lib/husbandry'
import { plantName } from '@/lib/utils'


const SETTINGS_ID = 'global'
const ACTIVE_JOB_STATUSES = ['QUEUED', 'RUNNING', 'DEFERRED', 'WAITING_FOR_HUMAN']
const SIMPLE_ACCEPT_FIELDS = ['description', 'wikipediaUrl', 'inaturalistUrl', 'powoUrl', 'gbifUrl'] as const
const APPLYABLE_TARGET_FIELDS = ['references', 'tags', 'aliases', 'substrate', 'fertilizer', 'authority', 'husbandry', 'repottingWindows', 'husbandryLink'] as const
const NUMERIC_HUSBANDRY_FIELDS = new Set([
  'environmentTemperatureMinC',
  'environmentTemperatureMaxC',
  'environmentNightTemperatureMinC',
  'environmentNightTemperatureMaxC',
  'environmentHumidityMinPercent',
  'environmentHumidityMaxPercent',
  'environmentLightMinLux',
  'environmentLightMaxLux',
  'environmentPhotoperiodMinHours',
  'environmentPhotoperiodMaxHours',
])
const BOOLEAN_HUSBANDRY_FIELDS = new Set(['environmentAvoidDrafts'])
const HUSBANDRY_ENUM_VALUES: Record<string, string[]> = {
  environmentLightLevel: ['VERY_LOW', 'LOW', 'MODERATE', 'BRIGHT', 'VERY_BRIGHT'],
  environmentLightExposure: ['INDIRECT', 'FILTERED', 'MORNING_DIRECT', 'AFTERNOON_DIRECT', 'FULL_DIRECT', 'ARTIFICIAL_ONLY', 'MIXED', 'UNKNOWN'],
  environmentAirflowLevel: ['STILL', 'LOW', 'MODERATE', 'HIGH', 'DRAFTY', 'UNKNOWN'],
  environmentStability: ['STABLE', 'MODERATELY_VARIABLE', 'HIGHLY_VARIABLE', 'SEASONAL', 'UNKNOWN'],
}
const FERTILIZER_TEXT_FIELDS = new Set(['fertilizationType', 'fertilizationStrength', 'fertilizationFrequency'])
const FERTILIZER_RECIPE_TEXT_FIELDS = new Set(['name', 'description', 'declaredNpk', 'dilutionInstructions', 'strengthLabel', 'frequencyNotes', 'seasonalNotes', 'safetyNotes', 'notes'])
const FERTILIZER_PURCHASE_TEXT_FIELDS = new Set(['name', 'gap', 'reason'])
const FERTILIZER_APPLICATION_METHODS = new Set(['ROOT_DRENCH', 'FOLIAR', 'TOP_DRESS', 'OTHER'])
const UPPERCASE_TERMS = new Set(['CITES', 'IUCN', 'LED', 'NPK', 'POWO', 'PPM', 'TDS', 'USDA'])

type CuratorPhase = 'ENRICHMENT' | 'REVIEW' | 'STEWARDSHIP'
export type CuratorJobInput = {
  collectionId: string
  plantDefinitionId?: string | null
  phase: CuratorPhase
  jobType: string
  targetField?: string | null
  targetEntityType?: string | null
  targetEntityId?: string | null
  reason: string
  priority: number
  dataHash: string
  manualBoost?: boolean
}

function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function startOfLocalDay(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function startOfWeek(date = new Date()) {
  const day = startOfLocalDay(date)
  day.setDate(day.getDate() - day.getDay())
  return day
}

function startOfMonth(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function dollars(value: unknown) {
  if (value == null) return 0
  return Number(value) || 0
}

export function effectiveAiCuratorSpend(rows: Array<{ actualCostDollars?: unknown; estimatedCostDollars?: unknown }>) {
  return rows.reduce((total, row) => {
    const actual = row.actualCostDollars == null ? null : dollars(row.actualCostDollars)
    return total + (actual && actual > 0 ? actual : dollars(row.estimatedCostDollars))
  }, 0)
}

function hashPayload(payload: unknown) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function boundedConfidence(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return null
  return Math.max(0, Math.min(1, parsed))
}

function jsonOrNull(value: unknown) {
  if (value === undefined || value === null) return Prisma.JsonNull
  const serialized = JSON.stringify(value)
  if (!serialized) return Prisma.JsonNull
  return JSON.parse(serialized) as Prisma.InputJsonValue
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function machineTokenText(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (/[A-Z0-9]+_[A-Z0-9_]+/.test(trimmed)) return true
  return /^[A-Z][A-Z0-9-]{3,}$/.test(trimmed) && !UPPERCASE_TERMS.has(trimmed)
}

function humanizeMachineToken(value: string) {
  const spaced = value.trim().replaceAll('_', ' ').toLowerCase()
  return spaced
    .replace(/\b(cites|iucn|led|npk|powo|ppm|tds|usda)\b/g, (term) => term.toUpperCase())
    .replace(/^\w/, (char) => char.toUpperCase())
}

function formatPlainTextValue(value: unknown) {
  if (typeof value !== 'string') return value
  return machineTokenText(value) ? humanizeMachineToken(value) : value.trim()
}

function normalizedMachineToken(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, '_').toUpperCase() : null
}

function formatEnumValue(value: unknown, allowed: Iterable<string>) {
  const token = normalizedMachineToken(value)
  if (!token) return value
  const allowedValues = new Set(allowed)
  return allowedValues.has(token) ? token : value
}

function formatSummaryChoice(field: string, value: unknown) {
  if (typeof value !== 'string' || !isHusbandrySummaryChoiceField(field as any)) return value
  const readable = formatPlainTextValue(value)
  const normalizedReadable = String(readable).toLowerCase()
  const summaryField = field as HusbandrySummaryField
  const match = husbandrySummaryChoices[summaryField].find((choice) => choice.value.toLowerCase() === normalizedReadable || choice.label.toLowerCase() === normalizedReadable)
  return match?.value || readable
}

function formatHusbandryField(field: string, value: unknown) {
  if (NUMERIC_HUSBANDRY_FIELDS.has(field)) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? (field.includes('Lux') ? Math.floor(parsed) : parsed) : value
  }
  if (BOOLEAN_HUSBANDRY_FIELDS.has(field)) {
    if (typeof value === 'boolean') return value
    if (typeof value === 'string' && ['true', 'false'].includes(value.toLowerCase())) return value.toLowerCase() === 'true'
    return value
  }
  if (HUSBANDRY_ENUM_VALUES[field]) return formatEnumValue(value, HUSBANDRY_ENUM_VALUES[field])
  if (isHusbandrySummaryChoiceField(field as any)) return formatSummaryChoice(field, value)
  return formatPlainTextValue(value)
}

function formatHusbandryFields(fields: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, formatHusbandryField(field, value)]))
}

function formatFertilizerRecipe(value: unknown) {
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([field, entryValue]) => {
    if (field === 'applicationMethod') return [field, formatEnumValue(entryValue, FERTILIZER_APPLICATION_METHODS)]
    if (field === 'products' && Array.isArray(entryValue)) {
      return [field, entryValue.map((product) => isRecord(product)
        ? Object.fromEntries(Object.entries(product).map(([productField, productValue]) => [
          productField,
          ['productId','newProduct','amount','unit'].includes(productField) ? productValue : formatPlainTextValue(productValue),
        ]))
        : product)]
    }
    return [field, FERTILIZER_RECIPE_TEXT_FIELDS.has(field) ? formatPlainTextValue(entryValue) : entryValue]
  }))
}

function formatPurchaseSuggestions(value: unknown) {
  if (!Array.isArray(value)) return value
  return value.map((suggestion) => isRecord(suggestion)
    ? Object.fromEntries(Object.entries(suggestion).map(([field, entryValue]) => [
      field,
      FERTILIZER_PURCHASE_TEXT_FIELDS.has(field) ? formatPlainTextValue(entryValue) : entryValue,
    ]))
    : suggestion)
}

export function formatAiCuratorSuggestionValue(value: unknown, targetField?: string | null): unknown {
  if (value === null || value === undefined) return null
  if (targetField === 'husbandry' && isRecord(value)) {
    if (isRecord(value.fields)) return { ...value, fields: formatHusbandryFields(value.fields) }
    return formatHusbandryFields(value)
  }
  if (targetField === 'fertilizer' && isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([field, entryValue]) => {
      if (FERTILIZER_TEXT_FIELDS.has(field)) return [field, formatPlainTextValue(entryValue)]
      if (field === 'newRecipe') return [field, formatFertilizerRecipe(entryValue)]
      if (field === 'purchaseSuggestions') return [field, formatPurchaseSuggestions(entryValue)]
      return [field, entryValue]
    }))
  }
  if (targetField === 'references' && isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([field, entryValue]) => [field, field === 'description' ? formatPlainTextValue(entryValue) : entryValue]))
  }
  if (SIMPLE_ACCEPT_FIELDS.includes(targetField as any)) return formatPlainTextValue(value)
  return value
}

function invalidPlainText(field: string, value: unknown) {
  return typeof value === 'string' && machineTokenText(value) ? `${field} must be plain English, not an internal enum-style token.` : null
}

function addPlainTextIssue(issues: string[], field: string, value: unknown) {
  const issue = invalidPlainText(field, value)
  if (issue) issues.push(issue)
}

function addHusbandryFormatIssues(issues: string[], field: string, value: unknown) {
  if (NUMERIC_HUSBANDRY_FIELDS.has(field)) {
    if (value !== null && value !== undefined && !Number.isFinite(Number(value))) issues.push(`${field} must be a number.`)
    return
  }
  if (BOOLEAN_HUSBANDRY_FIELDS.has(field)) {
    if (value !== null && value !== undefined && typeof value !== 'boolean') issues.push(`${field} must be true or false.`)
    return
  }
  if (HUSBANDRY_ENUM_VALUES[field]) {
    if (value !== null && value !== undefined && !HUSBANDRY_ENUM_VALUES[field].includes(String(value))) issues.push(`${field} must be one of ${HUSBANDRY_ENUM_VALUES[field].join(', ')}.`)
    return
  }
  if (isHusbandrySummaryChoiceField(field as any)) {
    const choices = husbandrySummaryChoices[field as HusbandrySummaryField].map((choice) => choice.value)
    if (value !== null && value !== undefined && !choices.includes(String(value))) issues.push(`${field} must be one of ${choices.join(', ')}.`)
    return
  }
  addPlainTextIssue(issues, field, value)
}

export function aiCuratorSuggestionFormatIssues(value: unknown, targetField?: string | null) {
  const issues: string[] = []
  if (value === null || value === undefined || value === '') return issues
  if (targetField === 'husbandry' && isRecord(value)) {
    const fields = isRecord(value.fields) ? value.fields : value
    for (const [field, entryValue] of Object.entries(fields)) {
      if (field === 'repottingInterval') issues.push('Repotting interval is managed through care cadences.')
      else if (![...husbandryFieldNames, ...environmentalHusbandryFields].includes(field as any)) issues.push(`${field} is not a valid husbandry field.`)
      else addHusbandryFormatIssues(issues, field, entryValue)
    }
    return issues
  }
  if (targetField === 'fertilizer' && isRecord(value)) {
    for (const field of FERTILIZER_TEXT_FIELDS) addPlainTextIssue(issues, field, value[field])
    if (value.fertilizationCadenceDays !== undefined && value.fertilizationCadenceDays !== null && (!Number.isInteger(Number(value.fertilizationCadenceDays)) || Number(value.fertilizationCadenceDays) < 1)) issues.push('fertilizationCadenceDays must be a positive whole number.')
    if (isRecord(value.newRecipe)) {
      for (const [field, entryValue] of Object.entries(value.newRecipe)) {
        if (field === 'applicationMethod' && !FERTILIZER_APPLICATION_METHODS.has(String(entryValue))) issues.push(`newRecipe.applicationMethod must be one of ${[...FERTILIZER_APPLICATION_METHODS].join(', ')}.`)
        else if (FERTILIZER_RECIPE_TEXT_FIELDS.has(field)) addPlainTextIssue(issues, `newRecipe.${field}`, entryValue)
      }
    }
    if (Array.isArray(value.purchaseSuggestions)) {
      value.purchaseSuggestions.forEach((suggestion, index) => {
        if (!isRecord(suggestion)) return
        for (const field of FERTILIZER_PURCHASE_TEXT_FIELDS) addPlainTextIssue(issues, `purchaseSuggestions[${index}].${field}`, suggestion[field])
      })
    }
    return issues
  }
  if (targetField === 'references' && isRecord(value)) addPlainTextIssue(issues, 'description', value.description)
  if (SIMPLE_ACCEPT_FIELDS.includes(targetField as any)) addPlainTextIssue(issues, targetField || 'value', value)
  return issues
}

function normalizedSuggestionValue(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'string') return value.trim() || null
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const entries = value.map(normalizedSuggestionValue).filter((entry) => entry !== null)
    return entries.length ? entries : null
  }
  const entries = Object.entries(value)
    .map(([key, entryValue]) => [key, normalizedSuggestionValue(entryValue)] as const)
    .filter(([, entryValue]) => {
      if (entryValue === null) return false
      if (Array.isArray(entryValue) && entryValue.length === 0) return false
      return !(isRecord(entryValue) && Object.keys(entryValue).length === 0)
    })
    .sort(([a], [b]) => a.localeCompare(b))
  return entries.length ? Object.fromEntries(entries) : null
}

function comparableSuggestionValue(value: unknown) {
  return JSON.stringify(normalizedSuggestionValue(value))
}

export function aiCuratorCurrentFocusValue(currentValue: unknown, targetField?: string | null) {
  if (isRecord(currentValue) && isRecord(currentValue.focus) && Object.prototype.hasOwnProperty.call(currentValue.focus, 'currentValue')) {
    if ((targetField || currentValue.focus.targetField) === 'taxonomy' && isRecord(currentValue.taxonomy)) return currentValue.taxonomy
    return currentValue.focus.currentValue
  }
  if (isRecord(currentValue) && isRecord(currentValue.taxonomy)) return currentValue.taxonomy
  return currentValue
}

export function aiCuratorChangedFields(currentValue: unknown, suggestedValue: unknown, targetField?: string | null) {
  if (normalizedSuggestionValue(suggestedValue) === null) return []
  const currentFocus = aiCuratorCurrentFocusValue(currentValue, targetField)
  if (targetField === husbandryLinkTarget) return isRecord(suggestedValue) && suggestedValue.sourcePlantDefinitionId && suggestedValue.sourcePlantDefinitionId !== (currentFocus as any)?.sourcePlantDefinitionId ? ['sourcePlantDefinitionId'] : []
  if (targetField === 'husbandry' && isRecord(suggestedValue) && isRecord(suggestedValue.fields) && isRecord(currentFocus)) {
    return Object.entries(suggestedValue.fields).some(([key, value]) => comparableSuggestionValue(currentFocus[key]) !== comparableSuggestionValue(value)) ? ['fields'] : []
  }
  if (isRecord(currentFocus) && isRecord(suggestedValue)) {
    return Object.keys(suggestedValue).filter((key) => !['localOverride','primaryConfidence','alternateConfidence','primaryReasoning','alternateReasoning','researchAssumptions'].includes(key) && comparableSuggestionValue(currentFocus[key]) !== comparableSuggestionValue(suggestedValue[key]))
  }
  if (isRecord(suggestedValue) && Object.prototype.hasOwnProperty.call(suggestedValue, 'value')) {
    return comparableSuggestionValue(currentFocus) !== comparableSuggestionValue(suggestedValue.value) ? ['value'] : []
  }
  return comparableSuggestionValue(currentFocus) !== comparableSuggestionValue(suggestedValue) ? [targetField || 'value'] : []
}

export function hasAiCuratorSuggestionChange(currentValue: unknown, suggestedValue: unknown, targetField?: string | null) {
  return aiCuratorChangedFields(currentValue, suggestedValue, targetField).length > 0
}

function suggestionExpiry(settings: any) {
  return addDays(new Date(), Number(settings.suggestionExpiryDays || 90))
}

export function estimatedJobCost(model: string, targetField?: string | null) {
  const outputTokens = targetField === 'review' || targetField === 'stewardship' ? 1200 : 800
  return estimateAiCostDollars(1800, outputTokens, model)
}

export function curatorJobScope(input: Pick<CuratorJobInput, 'collectionId' | 'plantDefinitionId' | 'targetEntityType' | 'targetEntityId' | 'targetField'>) {
  const plantDefinitionId = input.plantDefinitionId || null
  return {
    plantDefinitionId,
    targetEntityType: input.targetEntityType || (plantDefinitionId ? 'PLANT_DEFINITION' : 'COLLECTION'),
    targetEntityId: input.targetEntityId || plantDefinitionId || input.collectionId,
    targetField: input.targetField || null,
  }
}

export async function ensureAiCuratorSettings(prisma: PrismaClient) {
  return prisma.aiCuratorSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID },
  })
}

export function curatorPriorityScore(input: {
  completenessScore: number
  category?: CompletenessCategoryKey | 'review' | 'stewardship'
  instanceCount?: number
  estimatedCostDollars?: number
  manualBoost?: boolean
  blocked?: boolean
  ageDays?: number
}) {
  const completenessImpact = Math.max(0, 100 - input.completenessScore) * 1.6
  const gain = input.category === 'review' ? 18 : input.category === 'stewardship' ? 14 : {
    taxonomy: 28,
    husbandry: 26,
    references: 16,
    images: 12,
    authority: 18,
    fertilizer: 10,
    substrate: 12,
    tags: 6,
    validation: 8,
  }[input.category || 'references']
  const instanceWeight = Math.min(30, Math.log2((input.instanceCount || 0) + 1) * 8)
  const costEfficiency = Math.max(0, 18 - (input.estimatedCostDollars || 0) * 200)
  const dependencyReadiness = ['fertilizer', 'substrate'].includes(input.category || '') && input.completenessScore < 35 ? -20 : 0
  const manual = input.manualBoost ? 100 : 0
  const blocked = input.blocked ? -50 : 0
  const age = Math.min(25, input.ageDays || 0)
  return Math.round((completenessImpact + gain + instanceWeight + costEfficiency + dependencyReadiness + manual + blocked + age) * 10) / 10
}

export async function hasDuplicateWork(prisma: Prisma.TransactionClient, input: CuratorJobInput, rejectedCooldownDays: number) {
  const scope = curatorJobScope(input)
  const activeJob = await prisma.aiCuratorJob.findFirst({
    where: {
      collectionId: input.collectionId,
      jobType: input.jobType,
      phase: input.phase,
      plantDefinitionId: scope.plantDefinitionId,
      targetEntityType: scope.targetEntityType,
      targetEntityId: scope.targetEntityId,
      targetField: scope.targetField,
      status: { in: ACTIVE_JOB_STATUSES },
    },
    select: { id: true },
  })
  if (activeJob) return true

  const pendingSuggestion = await prisma.aiCuratorSuggestion.findFirst({
    where: {
      collectionId: input.collectionId,
      plantDefinitionId: scope.plantDefinitionId,
      phase: input.phase,
      targetField: scope.targetField,
      status: 'PENDING',
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { id: true },
  })
  if (pendingSuggestion) return true

  const recentlyRejected = await prisma.aiCuratorSuggestion.findFirst({
    where: {
      collectionId: input.collectionId,
      plantDefinitionId: scope.plantDefinitionId,
      phase: input.phase,
      targetField: scope.targetField,
      status: 'REJECTED',
      reviewedAt: { gt: addDays(new Date(), -rejectedCooldownDays) },
    },
    select: { id: true },
  })
  return Boolean(recentlyRejected)
}

export async function enqueueAiCuratorJob(prisma: PrismaClient, input: CuratorJobInput) {
  if (input.targetField === 'images') return null
  const settings = await ensureAiCuratorSettings(prisma)
  if (input.targetField === husbandryLinkTarget && !input.manualBoost && await prisma.aiCuratorJob.findFirst({where:{collectionId:input.collectionId,plantDefinitionId:input.plantDefinitionId,dataHash:input.dataHash,targetField:husbandryLinkTarget,status:{in:['COMPLETED','SKIPPED']}}})) return null
  if (await hasDuplicateWork(prisma, input, Number(settings.rejectedSuggestionCooldownDays || 90))) return null
  return insertCuratorJob(prisma, input, settings)
}

export async function insertCuratorJob(
  prisma: Prisma.TransactionClient,
  input: CuratorJobInput,
  settings: import('@prisma/client').AiCuratorSettings
) {
  const model = resolveModel(settings, curatorTask(input))
  const scope = curatorJobScope(input)
  try {
    return await prisma.aiCuratorJob.create({
      data: {
        collectionId: input.collectionId,
        plantDefinitionId: scope.plantDefinitionId,
        phase: input.phase,
        jobType: input.jobType,
        targetEntityType: scope.targetEntityType,
        targetEntityId: scope.targetEntityId,
        targetField: scope.targetField,
        reason: input.reason,
        priority: input.priority,
        dataHash: input.dataHash,
        estimatedCostDollars: estimatedJobCost(model, scope.targetField).toFixed(6),
        maxAttempts: settings.maxAttempts,
        model,
        promptVersion: settings.promptVersion,
        expiresAt: suggestionExpiry(settings),
      },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null
    throw error
  }
}

export function jobsForCompleteness(collectionId: string, definition: any, completeness: PlantDefinitionCompleteness, settings: any, manualBoost = false): CuratorJobInput[] {
  const estimatedCostDollars = estimatedJobCost(resolveModel(settings, 'definition'))
  if (completeness.overallScore >= 90 && !completeness.provisional) {
    return [{
      collectionId,
      plantDefinitionId: definition.id,
      phase: 'REVIEW',
      jobType: 'FACT_CHECK_DEFINITION',
      targetField: 'review',
      reason: 'Definition reached practical completeness and is ready for holistic fact-checking.',
      priority: curatorPriorityScore({
        completenessScore: completeness.overallScore,
        category: 'review',
        instanceCount: definition._count?.instances || 0,
        estimatedCostDollars,
        manualBoost,
      }),
      dataHash: hashPayload({ id: definition.id, updatedAt: definition.updatedAt, phase: 'review', score: completeness.overallScore }),
      manualBoost,
    }]
  }

  const jobs: CuratorJobInput[] = completeness.missingCategoryKeys.filter(key => key !== "images").slice(0, manualBoost ? 5 : 3).map((category) => ({
    collectionId,
    plantDefinitionId: definition.id,
    phase: 'ENRICHMENT' as const,
    jobType: `ENRICH_${category.toUpperCase()}`,
    targetField: category,
    reason: `${completeness.statusLabel} definition is missing ${categoryLabels[category].toLowerCase()} information.`,
    priority: curatorPriorityScore({
      completenessScore: completeness.overallScore,
      category,
      instanceCount: definition._count?.instances || 0,
      estimatedCostDollars: category === 'fertilizer' ? estimatedJobCost(resolveModel(settings,'fertilizer')) : estimatedCostDollars,
      manualBoost,
    }),
    dataHash: hashPayload({ id: definition.id, updatedAt: definition.updatedAt, category, score: completeness.overallScore }),
    manualBoost,
  }))

  if ((definition._count?.aliases || 0) === 0) {
    jobs.push({
      collectionId,
      plantDefinitionId: definition.id,
      phase: 'ENRICHMENT',
      jobType: 'SUGGEST_ALIASES',
      targetField: 'aliases',
      reason: `${completeness.statusLabel} definition has no recorded aliases, common names, trade names, or shorthand.`,
      priority: curatorPriorityScore({
        completenessScore: completeness.overallScore,
        category: 'references',
        instanceCount: definition._count?.instances || 0,
        estimatedCostDollars,
        manualBoost,
      }),
      dataHash: hashPayload({ id: definition.id, updatedAt: definition.updatedAt, category: 'aliases', score: completeness.overallScore }),
      manualBoost,
    })
  }

  return jobs
}

const categoryLabels: Record<CompletenessCategoryKey, string> = {
  taxonomy: 'taxonomy',
  husbandry: 'husbandry',
  references: 'references and description',
  images: 'type image',
  authority: 'taxonomic authority',
  fertilizer: 'fertilizer',
  substrate: 'substrate',
  tags: 'plant tags',
  validation: 'validation',
}

async function collectionResourceContext(prisma: PrismaClient, collectionId: string) {
  // Phase II permits recipe metadata but can withhold the ingredient tables.
  const [access] = await prisma.$queryRaw<{ingredients:boolean}[]>`
    SELECT has_table_privilege('public."SubstrateRecipeComponent"', 'SELECT')
       AND has_table_privilege('public."SubstrateComponent"', 'SELECT') AS ingredients`
  const [plantTags, substrateRecipeVersions, fertilizerRecipes, fertilizerProducts, taxonomicAuthorities] = await Promise.all([
    prisma.plantTag.findMany({
      where: { collectionId, active: true },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      take: 80,
      select: { id: true, name: true, slug: true, category: true, description: true },
    }),
    prisma.substrateRecipeVersion.findMany({
      where: { collectionId, status: 'ACTIVE', recipe: { collectionId, archivedAt: null } },
      orderBy: [{ recipe: { name: 'asc' } }, { versionNumber: 'desc' }],
      take: 60,
      select: {
        id: true,
        versionNumber: true,
        totalPercent: true,
        notes: true,
        recipe: { select: { id: true, name: true, description: true, intendedUse: true } },
        components: access.ingredients ? {
          where: { collectionId, component: { collectionId } },
          orderBy: { sortOrder: 'asc' },
          select: {
            percentByVolume: true,
            notes: true,
            component: { select: { name: true, category: true, waterRetention: true, aeration: true, drainage: true, phTendency: true } },
          },
        } : false,
      },
    }),
    prisma.fertilizerRecipe.findMany({
      where: { collectionId, active: true, draft:false, archivedAt:null, products:{none:{product:{OR:[{active:false},{collectionId:{not:collectionId}}]}}} },
      orderBy: [{ draft: 'asc' }, { name: 'asc' }],
      take: 60,
      select: {
        id: true,
        name: true,
        description: true,
        declaredNpk: true,
        calculatedNpk: true,
        applicationMethod: true,
        dilutionInstructions: true,
        doseAmount: true,
        doseUnit: true,
        waterVolume: true,
        waterVolumeUnit: true,
        strengthLabel: true,
        frequencyDays: true,
        frequencyNotes: true,
        seasonalNotes: true,
        safetyNotes: true,
        draft: true,
        products: {
          orderBy: { sortOrder: 'asc' },
          select: { amount: true, unit: true, notes: true, product: { select: { id: true, name: true, brand: true, productType: true, nitrogen: true, phosphorus: true, potassium: true } } },
        },
      },
    }),
    prisma.fertilizerProduct.findMany({
      where: { collectionId, active: true },
      orderBy: [{ brand: 'asc' }, { name: 'asc' }],
      take: 80,
      select: { id: true, name: true, brand: true, productType: true, nitrogen: true, phosphorus: true, potassium: true, calcium: true, magnesium: true, sulfur: true, iron: true, defaultDilution: true, manufacturerFeedAmount: true, manufacturerFeedUnit: true, manufacturerFeedWaterVolume: true, manufacturerFeedWaterUnit: true, notes: true },
    }),
    prisma.taxonomicAuthority.findMany({
      where: { OR: [{ collectionId }, { collectionId: null }] },
      orderBy: [{ collectionId: 'desc' }, { name: 'asc' }],
      take: 80,
      select: {
        id: true,
        collectionId: true,
        name: true,
        abbreviation: true,
        authorityType: true,
        description: true,
        website: true,
        registrationUrl: true,
        cultivarSearchUrl: true,
        externalAuthorityUrl: true,
        scopeRules: { orderBy: { priority: 'asc' }, select: { rank: true, taxonName: true, qualifier: true, priority: true, notes: true } },
      },
    }),
  ])

  return {
    validHusbandryFields: [...husbandryFieldNames, ...environmentalHusbandryFields].filter(field => field !== 'repottingInterval'),
    existingPlantTags: plantTags,
    existingSubstrateRecipeVersions: substrateRecipeVersions,
    ...(!access.ingredients && substrateRecipeVersions.length ? {
      substrateEvidence: 'Ingredients unavailable. Do not infer composition. Omit recommendations unless documented intended use supports suitability.',
    } : {}),
    existingFertilizerRecipes: fertilizerRecipes,
    existingFertilizerProducts: fertilizerProducts,
    existingTaxonomicAuthorities: taxonomicAuthorities,
  }
}

export async function enqueueReadinessCuratorJobs(prisma: PrismaClient, options: { collectionLimit?: number; definitionsPerCollection?: number } = {}) {
  const settings = await ensureAiCuratorSettings(prisma)
  const collections = await prisma.collection.findMany({
    where: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true },
    orderBy: { updatedAt: 'asc' },
    take: options.collectionLimit || 8,
    select: { id: true, updatedAt: true },
  })
  let created = 0

  for (const collection of collections) {
    const definitions = await prisma.plantDefinition.findMany({
      where: { collectionId: collection.id },
      orderBy: { updatedAt: 'asc' },
      take: options.definitionsPerCollection || 60,
      include: { husbandryGuide: { select: { sourcePlantDefinitionId: true } }, _count: { select: { aliases: true, instances: true, husbandrySourceFor: true } } },
    })
    const completenessByDefinition = await evaluatePlantDefinitionCompletenessBatch(prisma, {
      collectionId: collection.id,
      definitionIds: definitions.map((definition) => definition.id),
    })
    const [guideVersion,proposalVersion]=await Promise.all([prisma.plantHusbandryGuide.aggregate({where:{collectionId:collection.id},_max:{updatedAt:true}}),prisma.aiCuratorSuggestion.aggregate({where:{collectionId:collection.id,targetField:husbandryLinkTarget},_max:{updatedAt:true}})])
    for (const definition of definitions) {
      if (!definition.husbandryGuide?.sourcePlantDefinitionId && !definition._count.husbandrySourceFor && await enqueueAiCuratorJob(prisma, { collectionId: collection.id, plantDefinitionId: definition.id, phase: 'ENRICHMENT', jobType: 'HUSBANDRY_CONSOLIDATION', targetField: husbandryLinkTarget, reason: 'Compare cultivation requirements for safe shared husbandry, including completed guides.', priority: 12, dataHash: hashPayload({ id: definition.id, updatedAt: definition.updatedAt, guideVersion:guideVersion._max.updatedAt, proposalVersion:proposalVersion._max.updatedAt, consolidation: true }) })) created += 1

      if (!definition.primaryRepottingWindowId && await enqueueAiCuratorJob(prisma, { collectionId: collection.id, plantDefinitionId: definition.id, phase: 'ENRICHMENT', jobType: 'REPOTTING_WINDOWS', targetField: 'repottingWindows', reason: 'Optional seasonal repotting enrichment; separate from cadence completeness.', priority: 15, dataHash: hashPayload({ id: definition.id, updatedAt: definition.updatedAt, seasonal: true }) })) created += 1;
      const completeness = completenessByDefinition.get(definition.id)
      if (!completeness) continue
      for (const job of jobsForCompleteness(collection.id, definition, completeness, settings)) {
        if (await enqueueAiCuratorJob(prisma, job)) created += 1
      }
    }

    const pendingStewardship = await prisma.aiCuratorJob.findFirst({
      where: { collectionId: collection.id, phase: 'STEWARDSHIP', status: { in: ACTIVE_JOB_STATUSES } },
      select: { id: true },
    })
    if (!pendingStewardship && definitions.length >= 2) {
      const average = Math.round([...completenessByDefinition.values()].reduce((total, item) => total + item.overallScore, 0) / completenessByDefinition.size)
      const job = await enqueueAiCuratorJob(prisma, {
        collectionId: collection.id,
        phase: 'STEWARDSHIP',
        jobType: 'COLLECTION_STEWARDSHIP_REVIEW',
        targetField: 'stewardship',
        reason: 'Look for collection-wide opportunities to link, merge, standardize, or clean up botanical records.',
        priority: curatorPriorityScore({ completenessScore: average, category: 'stewardship', estimatedCostDollars: estimatedJobCost(resolveModel(settings, 'stewardship')) }),
        dataHash: hashPayload({ collectionId: collection.id, updatedAt: collection.updatedAt, phase: 'stewardship' }),
      })
      if (job) created += 1
    }
  }

  await prisma.aiCuratorJob.updateMany({
    where: { collection: { OR: [{ aiCuratorEnabled: false }, { aiFeaturesEnabled: false }, { status: { not: 'ACTIVE' } }] }, OR: [{status:'QUEUED'},{status:'RUNNING',claimedAt:{not:null}}] },
    data: { status: 'DEFERRED', blockingReason: 'Collection is not currently participating in AI Curator.', retryConditions: 'Enable AI features and AI Curator for this active collection.' },
  })

  return { created, collections: collections.length }
}

export async function enqueueDefinitionResearchNow(prisma: PrismaClient, collectionId: string, plantDefinitionId: string) {
  const settings = await ensureAiCuratorSettings(prisma)
  const definition = await prisma.plantDefinition.findFirstOrThrow({
    where: { id: plantDefinitionId, collectionId },
    include: { husbandryGuide: { select: { sourcePlantDefinitionId: true } }, _count: { select: { aliases: true, instances: true, husbandrySourceFor: true } } },
  })
  const completenessByDefinition = await evaluatePlantDefinitionCompletenessBatch(prisma, { collectionId, definitionIds: [plantDefinitionId] })
  const completeness = completenessByDefinition.get(plantDefinitionId)
  if (!completeness) throw new Error('Plant definition readiness could not be evaluated.')
  let created = 0
  for (const job of jobsForCompleteness(collectionId, definition, completeness, settings, true)) {
    if (await enqueueAiCuratorJob(prisma, job)) created += 1
  }
  created += await enqueueCadenceResearch(prisma, { collectionId, definitionId: plantDefinitionId, source: 'AI_RESEARCH' })
  if (await enqueueAiCuratorJob(prisma, { collectionId, plantDefinitionId, phase: 'ENRICHMENT', jobType: 'REPOTTING_WINDOWS', targetField: 'repottingWindows', reason: 'Explicit seasonal window research', priority: 1000, dataHash: hashPayload({ plantDefinitionId, seasonal: true, requested: Date.now() }), manualBoost: true })) created += 1
  if (await enqueueAiCuratorJob(prisma, { collectionId, plantDefinitionId, phase: 'ENRICHMENT', jobType: 'HUSBANDRY_CONSOLIDATION', targetField: husbandryLinkTarget, reason: 'Explicit husbandry consolidation review, including complete guides.', priority: 1000, dataHash: hashPayload({ plantDefinitionId, consolidation: true, requested: Date.now() }), manualBoost: true })) created += 1
  return { created, completeness }
}

export async function expireAiCuratorWork(prisma: PrismaClient, now = new Date()) {
  const linkedPending = await prisma.aiCuratorSuggestion.findMany({
    where: { status: 'PENDING', targetField: { in: linkedCareFields }, plantDefinition: { is: { husbandryGuide: { is: { sourcePlantDefinitionId: { not: null } } } } } },
    include: { plantDefinition: { include: { husbandryGuide: { select: { sourcePlantDefinitionId: true } } } } },
  })
  const obsolete = linkedPending.filter(suggestion => !visibleLinkedCareSuggestion(suggestion)).map(suggestion => suggestion.id)
  const suppressed = obsolete.length ? await prisma.aiCuratorSuggestion.updateMany({
    where: { id: { in: obsolete }, status: 'PENDING' },
    data: { status: 'EXPIRED', reviewNote: 'Superseded: linked care requires an explicit evidence-backed local override at 90% confidence.' },
  }) : { count: 0 }
  const [suggestions, jobs] = await Promise.all([
    prisma.aiCuratorSuggestion.updateMany({
      where: { status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED', reviewNote: 'Expired before human review.' },
    }),
    prisma.aiCuratorJob.updateMany({
      where: { status: { in: ['QUEUED', 'DEFERRED'] }, OR: [{ targetField: { not: 'careCadences' } }, { targetField: null }], expiresAt: { lte: now } },
      data: { status: 'EXPIRED', completedAt: now, resultSummary: 'Expired before processing.' },
    }),
  ])
  return { suggestions: suggestions.count + suppressed.count, jobs: jobs.count }
}

export async function currentValueForJob(prisma: PrismaClient, job: any) {
  if (job.reason === reviewedDefinitionReason &&
      (!job.plantDefinitionId || job.targetEntityType !== 'PLANT_DEFINITION' || job.targetEntityId !== job.plantDefinitionId))
    throw new Error('Reviewed definition target changed.')
  if (job.targetField === 'careCadences') {
    const context=await cadenceResearchContext(prisma, job.collectionId, job.plantDefinitionId, job.reason === 'Explicit re-research')
    if(job.reason===followUp)context.missingEligibleActivities=context.missingEligibleActivities.filter(a=>a==='FERTILIZING' && context.hasAssignedRecipe)
    return context
  }
  if (!job.plantDefinitionId) {
    const collection = await prisma.collection.findUnique({
      where: { id: job.collectionId },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        aiFeaturesEnabled: true,
        aiCuratorEnabled: true,
        plantDefinitions: {
          take: 40,
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            genus: true,
            species: true,
            hybridNotation: true,
            cultivarName: true,
            authority: true,
            confidence: true,
            provisionalTaxon: true,
            identificationStatus: true,
            description: true,
            wikipediaUrl: true,
            inaturalistUrl: true,
            powoUrl: true,
            gbifUrl: true,
            aliases: { select: { name: true, aliasType: true, source: true, confidence: true, notes: true } },
            tags: { include: { plantTag: { select: { name: true, category: true } } } },
            _count: { select: { instances: true } },
          },
        },
        _count: {
          select: {
            plantDefinitions: true,
            plantInstances: true,
            plantTags: true,
            plantHusbandryGuides: true,
            substrateRecipes: true,
            substrateRecommendations: true,
          },
        },
      },
    })
    if (!collection) return null
    const resources = await collectionResourceContext(prisma, job.collectionId)
    return {
      scope: 'collection',
      focus: {
        phase: job.phase,
        jobType: job.jobType,
        targetField: job.targetField,
      },
      recentPlantDefinitions: collection.plantDefinitions.map((definition) => ({
        ...definition,
        displayName: plantName(definition),
        tags: definition.tags.map((tag) => tag.plantTag),
      })),
      resources,
    }
  }
  const collectionId = job.collectionId
  const authority = { OR: [{ collectionId }, { collectionId: null }] }
  const definition = await prisma.plantDefinition.findFirst({
    where: { id: job.plantDefinitionId, collectionId, AND: [
      { OR: [{ taxonomicAuthority: null }, { taxonomicAuthority: authority }] },
      { OR: [{ automaticTaxonomicAuthority: null }, { automaticTaxonomicAuthority: authority }] },
      { OR: [{ husbandryGuide: null }, { husbandryGuide: {collectionId} }] },
    ] },
    include: {
      aliases: { where:{collectionId}, select: { name: true, aliasType: true, source: true, confidence: true, notes: true } },
      tags: { where:{collectionId,plantTag:{collectionId}}, include: { plantTag: { select: { name: true, category: true } } } },
      substrateRecommendations: {
        where:{collectionId,recipeVersion:{collectionId,recipe:{collectionId}}},
        orderBy: [{ rank: 'asc' }, { createdAt: 'asc' }],
        select: {
          rank: true,
          suitability: true,
          notes: true,
          source: true,
          confidence: true,
          recipeVersion: {
            select: {
              versionNumber: true,
              status: true,
              totalPercent: true,
              notes: true,
              recipe: { select: { name: true, description: true, intendedUse: true } },
            },
          },
        },
      },
      husbandryGuide: true,
      taxonomicAuthority: { select: { name: true, abbreviation: true, authorityType: true, description: true, website: true, registrationUrl: true, cultivarSearchUrl: true, externalAuthorityUrl: true } },
      automaticTaxonomicAuthority: { select: { name: true, abbreviation: true, authorityType: true, description: true, website: true, registrationUrl: true, cultivarSearchUrl: true, externalAuthorityUrl: true } },
      taxonomicAuthorityMatches: {
        where:{taxonomicAuthority:authority},
        orderBy: { priority: 'asc' },
        take: 8,
        select: {
          matchReason: true,
          priority: true,
          isSelected: true,
          taxonomicAuthority: { select: { name: true, abbreviation: true, authorityType: true, website: true, registrationUrl: true, cultivarSearchUrl: true, externalAuthorityUrl: true } },
        },
      },
      instances: {
        where:{collectionId},
        orderBy: { plantId: 'asc' },
        take: 12,
        select: {
          plantId: true,
          instanceType: true,
          status: true,
        },
      },
      _count: { select: { instances: true } },
    },
  })
  if (!definition) return null
  const resources = await collectionResourceContext(prisma, job.collectionId)
  const inheritance = linkedCareFields.includes(job.targetField) ? await curatorInheritance(prisma, definition.id, job.collectionId) : null
  const effectiveGuide = inheritance?.effectiveGuide || definition.husbandryGuide
  const references = {
    wikipediaUrl: definition.wikipediaUrl,
    inaturalistUrl: definition.inaturalistUrl,
    powoUrl: definition.powoUrl,
    gbifUrl: definition.gbifUrl,
  }
  const tags = definition.tags.map((tag) => tag.plantTag)
  const focusCurrentValue =
    job.targetField === husbandryLinkTarget ? { sourcePlantDefinitionId: definition.husbandryGuide?.sourcePlantDefinitionId || null }
    : job.targetField === 'repottingWindows' ? { primaryWindowId: definition.primaryRepottingWindowId, alternateWindowId: definition.alternateRepottingWindowId }
    : job.targetField === 'description' ? definition.description
    : job.targetField === 'authority' ? {
      taxonomicAuthorityId: definition.taxonomicAuthorityId,
      taxonomicAuthoritySource: definition.taxonomicAuthoritySource,
      taxonomicAuthorityMatchReason: definition.taxonomicAuthorityMatchReason,
      selectedTaxonomicAuthority: definition.taxonomicAuthority,
      automaticTaxonomicAuthority: definition.automaticTaxonomicAuthority,
      candidateMatches: definition.taxonomicAuthorityMatches,
    }
    : job.targetField === 'references' ? references
    : job.targetField === 'tags' ? tags
    : job.targetField === 'aliases' ? definition.aliases
    : job.targetField === 'substrate' ? definition.substrateRecommendations
    : job.targetField === 'fertilizer' ? {
      fertilizerRecipeId: effectiveGuide?.fertilizerRecipeId || null,
      fertilizationType: effectiveGuide?.fertilizationType || null,
      fertilizationStrength: effectiveGuide?.fertilizationStrength || null,
      fertilizationFrequency: effectiveGuide?.fertilizationFrequency || null,
      fertilizationCadenceDays: effectiveGuide?.fertilizationCadenceDays || null,
    }
    : job.targetField === 'husbandry' ? effectiveGuide
    : job.targetField && ['wikipediaUrl','inaturalistUrl','powoUrl','gbifUrl'].includes(job.targetField) ? (definition as any)[job.targetField] ?? null
    : null
  const {
    aliases,
    substrateRecommendations,
    husbandryGuide,
    taxonomicAuthority,
    automaticTaxonomicAuthority,
    taxonomicAuthorityMatches,
    instances,
    _count,
  } = definition as any
  return {
    scope: 'plantDefinition',
    focus: {
      phase: job.phase,
      jobType: job.jobType,
      targetField: job.targetField,
      currentValue: focusCurrentValue,
    },
    plantDefinition: {
      genus: definition.genus, species: definition.species, cultivarName: definition.cultivarName,
      hybridNotation: definition.hybridNotation, provisionalTaxon: definition.provisionalTaxon,
      description: definition.description,
      displayName: plantName(definition),
    },
    taxonomy: {
      genus: definition.genus,
      species: definition.species,
      hybridNotation: definition.hybridNotation,
      cultivarName: definition.cultivarName,
      authority: definition.authority,
      cultivarRegistrationNumber: definition.cultivarRegistrationNumber,
      provisionalTaxon: definition.provisionalTaxon,
      identificationStatus: definition.identificationStatus,
      confidence: definition.confidence,
      taxonomicPlacementJson: definition.taxonomicPlacementJson,
    },
    registration: {
      registrationRequired: definition.registrationRequired,
      registrationStatus: definition.registrationStatus,
      registrationDate: definition.registrationDate,
      registrationApplicationDate: definition.registrationApplicationDate,
      cultivarAccepted: definition.cultivarAccepted,
      officialCultivarName: definition.officialCultivarName,
      registrationPublicationReference: definition.registrationPublicationReference,
    },
    selectedTaxonomicAuthority: taxonomicAuthority,
    automaticTaxonomicAuthority,
    taxonomicAuthorityMatches,
    references,
    descriptiveFields: {
      description: definition.description,
    },
    aliases,
    tags,
    husbandryGuide,
    inheritance,
    consolidation: job.targetField === husbandryLinkTarget ? await consolidationContext(prisma, job.collectionId, definition.id) : undefined,
    repottingWindows: job.targetField === 'repottingWindows' ? await prisma.repottingWindow.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }) : undefined,
    seasonalAssumptions: 'No region is guaranteed. Window defaults use temperate Northern Hemisphere dates; explain regional, indoor-light, tropical or winter-growth assumptions explicitly using available instance/location evidence.',
    substrateRecommendations,
    instances,
    resources,
    counts: _count,
  }
}

async function releaseLegacyTaxonomyHumanBlocks(prisma: PrismaClient) {
  const jobs = await prisma.aiCuratorJob.findMany({
    where: {
      status: 'WAITING_FOR_HUMAN',
      targetField: 'taxonomy',
      blockingReason: { startsWith: 'Taxonomy is incomplete enough' },
      collection: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true },
    },
    select: {
      id: true,
      collectionId: true,
      jobType: true,
      phase: true,
      plantDefinitionId: true,
      targetEntityType: true,
      targetEntityId: true,
      targetField: true,
    },
  })
  let released = 0
  let superseded = 0
  for (const job of jobs) {
    const duplicate = await prisma.aiCuratorJob.findFirst({
      where: {
        id: { not: job.id },
        collectionId: job.collectionId,
        jobType: job.jobType,
        phase: job.phase,
        plantDefinitionId: job.plantDefinitionId,
        targetEntityType: job.targetEntityType,
        targetEntityId: job.targetEntityId,
        targetField: job.targetField,
        status: 'QUEUED',
      },
      select: { id: true },
    })
    if (duplicate) {
      await prisma.aiCuratorJob.update({
        where: { id: job.id },
        data: {
          status: 'CANCELLED',
          completedAt: new Date(),
          resultSummary: 'Cancelled legacy taxonomy blocker because a queued replacement already exists.',
        },
      })
      superseded += 1
      continue
    }
    await prisma.aiCuratorJob.update({
      where: { id: job.id },
      data: {
        status: 'QUEUED',
        attempts: 0,
        claimedBy: null,
        claimedAt: null,
        lastAttemptAt: null,
        nextRetryAt: null,
        blockingReason: null,
        humanActionRequired: null,
        retryConditions: null,
        resultSummary: 'Requeued after taxonomy enrichment blocker was removed.',
      },
    })
    released += 1
  }
  return { released, superseded }
}

export const isUsableAiCuratorRepresentativePhoto = isUsableRepresentativeImagePhoto

function curatorTargetInstructions(targetField?: string | null) {
  if (targetField === 'cadenceCalibration') return 'Interpret supplied deterministic statistics only. Treat issueSummary as observational context only. Never diagnose or confirm an issue. Flag worsening trends for human review. Do not calculate, invent or replace observations or the proposed interval. Assess botanical plausibility, incomplete logging, seasonality and safety. Return suggestedValue { supportChange: boolean }; return false for doubtful permanent changes. Explain limits in reasoning. No private identifiers are supplied. Confidence is not used to override deterministic evidence quality.'
  switch (targetField) {
    case 'wishlistQuickAdd': return wishInstruction
    case 'careCadences':
      return cadenceResearchInstructions + ' suggestedValue must be { careCadenceRecommendations: ' + JSON.stringify(cadenceRecommendationShape) + ' }.'
    case 'references':
      return 'For references, suggestedValue must be an object containing only missing or corrected fields from wikipediaUrl, inaturalistUrl, powoUrl, gbifUrl, description. Use stable canonical URLs and leave uncertain URLs out.'
    case 'tags':
      return 'For tags, suggest only existing active plant tags from context.resources.existingPlantTags. suggestedValue must be { "tags": [{ "id": "existing-tag-id", "name": "tag name", "reason": "short reason" }] }. Never invent tag IDs or new tags.'
    case 'aliases':
      return 'For aliases, suggestedValue must be { "aliases": [{ "name": "alias/common/trade/shorthand", "aliasType": "SYNONYM|TRADE_NAME|OBSOLETE_TAXONOMY|COMMON_NAME|MISAPPLIED_NAME|SHORTHAND", "confidence": "CONFIRMED|PROBABLE|AI_DETERMINED|UNCERTAIN|TRADE_ASSUMED|DISPUTED", "source": "short source", "notes": "short note|null" }] }. Only suggest aliases supported by supplied context or reliable botanical/common usage.'
    case 'substrate':
      return 'For substrate, suggest existing active substrate recipe versions only. suggestedValue must be { "recommendations": [{ "recipeVersionId": "existing-version-id", "rank": 1, "suitability": "PREFERRED|RECOMMENDED|ACCEPTABLE|SPECIAL_PURPOSE", "reason": "short reason", "confidence": 0.0 }] }. Never invent recipeVersionId values.'
    case 'fertilizer':
      return fertilizerInstructions
    case 'authority':
      return 'For taxonomic authority coverage, suggest only authorities from context.resources.existingTaxonomicAuthorities. suggestedValue must be { "taxonomicAuthorityId": "existing-authority-id", "matchReason": "why its scope covers this definition" }. Never use this field for botanical authorship text.'
    case 'husbandryLink':
      return 'Evaluate husbandry consolidation independently of completeness. Compare the existing target guide against at most the supplied context.consolidation.candidates. Taxonomic similarity narrows discovery but never proves compatibility. Compare light, watering, substrate, humidity, temperature, dormancy, fertilization, repotting, pruning, growthHabit, roots and specialRequirements. A single material incompatibility vetoes linking; do not average conflicts away. Prefer complete, representative, well-supported, stable sources; many consumers do not prove correctness. Keep independently assigned cadences, substrate recipes, seasonal repotting windows and instance overrides separate. Return suggestedValue null if uncertain or incompatible, even with high confidence of incompatibility. Only propose evidence-backed compatible links with confidence >= context.consolidation.minimumConfidence. suggestedValue must be {shouldRecommendLink:true, compatible:true, evidenceSufficient:true, targetPlantDefinitionId:context.plantDefinition.id, sourcePlantDefinitionId:exact candidate id, confidence:number 0-1, compatibleDimensions:array listing every evaluated dimension above, similarities:string[], minorDifferences:string[], criticalDifferences:[], botanicalReasoning:string, sourceQualityAssessment:string, evidenceLimitations:string}. Be explicit about evidence limitations and cultivar-specific differences. Never recommend a link for consolidation statistics alone.'
    case 'repottingWindows':
      return 'Recommend seasonal repotting during actual species-specific active growth using only active IDs in context.repottingWindows. Do not invent environmental details or assume universal Northern Hemisphere seasonality. Return null if evidence is insufficient. suggestedValue must be {primaryWindowId, alternateWindowId: string|null, primaryConfidence: number from 0 to 1, alternateConfidence: number|null, primaryReasoning: string, alternateReasoning: string|null, researchAssumptions: string[]}. Evaluate confidences independently. Existing assignments are proposals for explicit review only, never automatic replacement.'
    case 'husbandry':
      return `Repotting interval is cadence-authoritative; never suggest repottingInterval. For husbandry, fill as many missing care fields as can be supported. suggestedValue must be { "fields": { ... } } where keys are valid PlantHusbandryGuide fields from context.resources.validHusbandryFields: ${[...husbandryFieldNames, ...environmentalHusbandryFields].join(', ')}. Use natural plain English for text fields, numbers for numeric environment fields, and booleans for boolean fields. summaryWater must be one of ${husbandrySummaryChoices.summaryWater.map((choice) => choice.value).join(' | ')}. summaryLight must be one of ${husbandrySummaryChoices.summaryLight.map((choice) => choice.value).join(' | ')}. summaryToxicity must be one of ${husbandrySummaryChoices.summaryToxicity.map((choice) => choice.value).join(' | ')}. environmentLightLevel must be one of ${HUSBANDRY_ENUM_VALUES.environmentLightLevel.join(' | ')}. environmentLightExposure must be one of ${HUSBANDRY_ENUM_VALUES.environmentLightExposure.join(' | ')}. environmentAirflowLevel must be one of ${HUSBANDRY_ENUM_VALUES.environmentAirflowLevel.join(' | ')}. environmentStability must be one of ${HUSBANDRY_ENUM_VALUES.environmentStability.join(' | ')}. Omit unsupported fields rather than guessing.`
    default:
      return 'Return suggestedValue in the smallest shape needed for the requested target field.'
  }
}

function curatorRequest(settings: any, job: any, currentValue: unknown) {
  return {
      model: settings.model,
      max_output_tokens: Number(settings.maxTokens),
      text: curatorResponseFormat,
      ...(job.jobType === wishJob ? {
        tools: [{ type: 'web_search' }], include: ['web_search_call.action.sources'], max_tool_calls: 2,
      } : {}),
      reasoning: settings.reasoningEffort ? { effort: settings.reasoningEffort } : undefined,
      instructions: [
        'You are AI Curator for AxilDB, a botanical collection database.',
        'Prepare human-reviewable research suggestions only. Never instruct the system to directly modify records.',
        'Do not include private user details, emails, or unrelated collection data.',
        'Use the supplied plantDefinition or collection context as the source record. The focus object identifies the field being reviewed, but the rest of the context is available evidence and must be considered.',
        'Accuracy is more important than filling a field. Do not guess taxonomy, cultivar names, authorities, care guidance, or reference URLs.',
        'Only suggest botanical information that is supported by the supplied record context or by reliable, broadly known public botanical sources. When reliable information is unavailable, make suggestedValue null and explain the uncertainty and recommended human follow-up.',
        'Do not return a confirmation of values that already exist in the current focus. If no field should change, make suggestedValue null and explain that no change is recommended.',
        'For taxonomy, preserve known genus/species/hybrid/cultivar boundaries and never turn an informal trade name into a Latin binomial without reliable support.',
        'When suggesting existing AxilDB records such as tags, recipes, products, or taxonomic authorities, use only IDs that appear in the supplied context.resources lists.',
        'Every suggested value must match the expected storage format for that field. Use ALL_CAPS or SNAKE_CASE only where the target instructions explicitly list fixed enum options. For ordinary text fields, return human-readable plain English without underscores, for example "every other watering during active growth" instead of "EVERY_OTHER_WATERING_DURING_GROWING_SEASON".',
        curatorTargetInstructions(job.targetField),
        'If context.inheritance is present, linked care is intentional, not missing local data. Compare with effectiveGuide and source substrates. Default suggestedValue to null for husbandry, fertilizer and substrate. Only recommend a plant-specific local override with confidence >= 0.90 and concrete evidence that inherited care is unsuitable for this definition. In that exception include suggestedValue.localOverride = { intent: "LOCAL_OVERRIDE", sourcePlantDefinitionId: context.inheritance.sourcePlantDefinitionId, reason: "specific difference from inherited care", evidence: "supporting botanical evidence specific to this definition" }. Never repeat generic species care or fill blank local fields already covered by inheritance. If the source cannot be resolved, return null. Local overrides require manual follow-up and must not unlink the guide.',
        'Return one complete compact JSON object with keys: title, suggestedValue, reasoning, confidence, supportingReferences. Keep reasoning to one or two short sentences, avoid repeating current context, and prefer a small focused suggestion over a long answer. Return suggestedValue null when no defensible change is available.',
        'supportingReferences must be an array of short objects with label and url when reliable public references are known; otherwise use an empty array.',
        'confidence must be from 0 to 1. Keep reasoning concise and explain uncertainty.',
      ].join(' '),
      input: [{
        role: 'developer',
        content: [{ type: 'input_text', text: curatorJsonInstruction }],
      }, {
        role: 'user',
        content: [{
          type: 'input_text',
          text: JSON.stringify({
            phase: job.phase,
            jobType: job.jobType,
            targetField: job.targetField,
            context: currentValue,
          }, (key, value) => {
            if (/^(notes|createdAt|updatedAt|collectionId|userId|createdByUserId|updatedByUserId|sourceCitation|preferredVendorsJson|acquisition.*|watch.*|.*PurchasePrice)$/i.test(key)) return undefined
            if (value && typeof value === 'object' && !Array.isArray(value))
              return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]))
            return value
          }),
        }],
      }],
  }
}

async function curatorResponse(prisma: PrismaClient, settings: any, job: any, value: unknown, delivered?: Delivery) {
  const body = curatorRequest(settings, job, value)
  const result = delivered ?? await submitDeferred(prisma, {
    feature: 'AI_CURATOR', subject: job.id, collectionId: job.collectionId, claim: job.claimedBy,
  }, body, async (tx, reserve) => {
    const live = await tx.aiCuratorSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID } })
    if (!live.enabled || !live.deferredCurator || resolveModel(live, curatorTask(job)) !== settings.model ||
        live.maxTokens !== settings.maxTokens || !deferredModels.includes(live.model) ||
        !['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(live.reasoningEffort))
      throw new DeferredBlocked('Review the deferred model, reasoning and temporary storage settings.')
    if (await tx.deferredAiRequest.count({where:{feature:'AI_CURATOR',activeKey:{not:null}}}) >= live.concurrency)
      throw new DeferredBlocked('Insufficient remaining research budget.')
    const budget = await budgetSnapshot(tx, live)
    const hard = Math.min(100, live.hardLimitPercent) / 100
    if (budget.hardStop || reserve + budget.todaySpend > budget.dailyBudget * hard ||
        reserve + budget.monthSpend > budget.monthlyBudget * hard)
      throw new DeferredBlocked('Insufficient remaining research budget.')
    if (!await tx.aiCuratorJob.updateMany({
      where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy, collectionId: job.collectionId,
        ...(job.reason === reviewedDefinitionReason ? {
          plantDefinitionId:job.plantDefinitionId, targetEntityId:job.plantDefinitionId,
          plantDefinition:{collectionId:job.collectionId}, targetField:job.targetField, jobType:job.jobType,
          model:settings.model, expiresAt:{gt:new Date()},
        } : {}),
        collection: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true } },
      data: { model: settings.model, claimedAt: null, resultSummary: 'Awaiting eight-hour background research.' },
    }).then(x => x.count)) throw new DeferredBlocked('Research permission or claim changed.')
  })
  if (!result.usageId || result.row.fingerprint !== fingerprint(body) || result.row.collectionId !== job.collectionId ||
      result.row.claim !== job.claimedBy || result.row.subject !== job.id || !settings.deferredCurator ||
      !await prisma.aiCuratorJob.count({ where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy,
        collection: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true } } }))
    throw new DeferredBlocked('Research context or authorization changed. Review before retrying.')
  if (result.payload.status === 'failed' && creditExhausted(result.payload.error)) throw new CreditPaused()
  if (['failed', 'cancelled'].includes(result.payload.status))
    throw new DeferredBlocked('Deferred response failed or was cancelled. Review before retrying.')
  return { ...result, usageId: result.usageId }
}

// Poll existing work before checking the budget for new submissions.
export async function pollCurator(prisma: PrismaClient) {
  return pollDeferred(prisma, 'AI_CURATOR', async (delivery, prisma) => {
    const { row } = delivery
    const [settings, job] = await Promise.all([
      prisma.aiCuratorSettings.findUnique({ where: { id: SETTINGS_ID } }),
      prisma.aiCuratorJob.findFirst({ where: { id: row.subject, status: 'RUNNING', claimedBy: row.claim } }),
    ])
    if (!job) return
    if (!settings?.enabled || !settings.deferredCurator || !await prisma.collection.count({
      where: { id: job.collectionId, status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true },
    })) {
      await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedBy: row.claim },
        data: { status: 'CANCELLED', resultSummary: 'Access changed during deferred research.' } })
      return
    }
    await processClaimedCuratorJob(prisma, settings, job, delivery)
  }, 16)
}

async function createSuggestionFromResult(prisma: PrismaClient, settings: any, job: any, currentValue: unknown, modelResult: any, actualCost: number | null) {
  if (job.targetField === 'careCadences') {
    const recommendations = modelResult.suggestedValue?.careCadenceRecommendations
    if (!Array.isArray(recommendations) || !recommendations.length) throw new Error('No structured cadence recommendations returned.')
    const context = currentValue as { missingEligibleActivities: string[] }
    if (context.missingEligibleActivities.some(activity => !recommendations.some((r: any) => r.activity === activity))) throw new Error('Cadence result omitted requested activities.')
    const proposals = await persistCadenceRecommendations(prisma, { definitionId: job.plantDefinitionId, collectionId: job.collectionId, recommendations: job.reason===followUp ? recommendations.filter((r:any)=>r.activity==='FERTILIZING') : recommendations, source: job.jobType === 'CADENCE_BULK_RESEARCH' ? 'BULK_RESEARCH' : 'AI_RESEARCH', model: settings.model, jobId: job.id, explicit: job.reason === 'Explicit re-research' })
    const actionable = proposals.filter(p => ['RECOMMENDED', 'NOT_APPLICABLE'].includes(p.applicability)).length
    await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy }, data: { status: 'COMPLETED', blockingReason: null, nextRetryAt: null, completedAt: new Date(), actualCostDollars: actualCost == null ? undefined : actualCost.toFixed(6), resultSummary: `Created ${proposals.length} research outcomes: ${actionable} recommendations for review; ${proposals.length - actionable} unresolved findings needing attention.` } })
    return proposals.length ? proposals[0] : null
  }
  if (job.targetField === 'repottingWindows' && modelResult.suggestedValue && !validWindowRecommendation(modelResult.suggestedValue, (currentValue as any)?.repottingWindows || [])) throw new Error('Invalid repotting window recommendation; choose active catalog identifiers with confidence, reasoning and assumptions.')
  const liveInheritance = job.plantDefinitionId && linkedCareFields.includes(job.targetField) ? await curatorInheritance(prisma, job.plantDefinitionId, job.collectionId) : null
  if (!linkedCarePolicy(job.targetField, modelResult.suggestedValue, modelResult.confidence, liveInheritance)) {
    await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy }, data: { status: 'SKIPPED', completedAt: new Date(), actualCostDollars: actualCost == null ? undefined : actualCost.toFixed(6), resultSummary: 'Linked care preserved: no evidence-backed local override at 90% confidence.' } })
    return null
  }
  const suggestedValue = formatAiCuratorSuggestionValue(modelResult.suggestedValue, job.targetField)
  const formatIssues = aiCuratorSuggestionFormatIssues(suggestedValue, job.targetField)
  if(job.targetField==='fertilizer' && suggestedValue && !fertilizerPlan(suggestedValue))
    formatIssues.push('Expected one compatible recipe or a justified, measured new formula.')
  if (formatIssues.length) {
    await prisma.aiCuratorJob.update({
      where: { id: job.id },
      data: {
        status: 'SKIPPED',
        completedAt: new Date(),
        actualCostDollars: actualCost == null ? undefined : actualCost.toFixed(6),
        confidence: boundedConfidence(modelResult.confidence),
        resultSummary: `Skipped invalid suggestion format: ${formatIssues.slice(0, 3).join(' ')}`.slice(0, 240),
      },
    })
    return null
  }
  if (!hasAiCuratorSuggestionChange(currentValue, suggestedValue, job.targetField)) {
    await prisma.aiCuratorJob.update({
      where: { id: job.id },
      data: {
        status: 'SKIPPED',
        completedAt: new Date(),
        actualCostDollars: actualCost == null ? undefined : actualCost.toFixed(6),
        confidence: boundedConfidence(modelResult.confidence),
        resultSummary: `Skipped no-change suggestion: ${String(modelResult.title || job.jobType).slice(0, 160)}`,
      },
    })
    return null
  }
  return withinTransaction(prisma,async tx => {
    const current = await tx.aiCuratorJob.findUnique({where:{id:job.id}})
    if (!current || current.status !== 'RUNNING' || current.claimedBy !== job.claimedBy) return null
    if (job.targetField === husbandryLinkTarget) {
      await lockHusbandryGraph(tx,job.collectionId)
      const context=(currentValue as any)?.consolidation,value=modelResult.suggestedValue
      const candidate=context?.candidates?.find((c:any)=>c.id===value?.sourcePlantDefinitionId)
      const target=await tx.plantDefinition.findUnique({where:{id:job.plantDefinitionId},include:{husbandryGuide:true}})
      const source=candidate?await tx.plantDefinition.findUnique({where:{id:candidate.id},include:{husbandryGuide:true}}):null
      const validation=await validateHusbandryLinkProposal(tx,{collectionId:job.collectionId,targetId:job.plantDefinitionId,sourceId:candidate?.id||''})
      if(!target||!source||target.husbandryGuide?.sourcePlantDefinitionId||!validCompatibilityAssessment(value,job.plantDefinitionId,context?.candidates||[])||!validation.valid||husbandryFingerprint(target)!==context?.targetFingerprint||husbandryFingerprint(source)!==candidate?.fingerprint||criticalGuideConflicts(target.husbandryGuide,source.husbandryGuide).length){
        await tx.aiCuratorJob.updateMany({where:{id:job.id,status:'RUNNING',claimedBy:job.claimedBy},data:{status:'SKIPPED',completedAt:new Date(),actualCostDollars:actualCost==null?undefined:actualCost.toFixed(6),resultSummary:'Consolidation withheld: incompatible, insufficient evidence, stale guides or reserved dependency. Independent husbandry retained.'}})
        return null
      }
    }
    const suggestion = await tx.aiCuratorSuggestion.create({
      data: {
        collectionId: job.collectionId,
        plantDefinitionId: job.plantDefinitionId,
        jobId: job.id,
        phase: job.phase,
        suggestionType: job.jobType,
        targetEntityType: job.targetEntityType,
        targetEntityId: job.targetEntityId,
        targetField: job.targetField,
        title: String(modelResult.title || `${job.phase.toLowerCase()} suggestion`).slice(0, 180),
        currentValue: jsonOrNull(currentValue),
        suggestedValue: jsonOrNull(suggestedValue),
        reasoning: String(modelResult.reasoning || 'AI Curator prepared this suggestion for human review.').slice(0, 4000),
        confidence: boundedConfidence(job.targetField === husbandryLinkTarget ? (suggestedValue as any)?.confidence : modelResult.confidence),
        supportingReferences: jsonOrNull(Array.isArray(modelResult.supportingReferences) ? modelResult.supportingReferences : []),
        promptVersion: settings.promptVersion,
        model: settings.model,
        estimatedCostDollars: job.estimatedCostDollars,
        actualCostDollars: actualCost == null ? undefined : actualCost.toFixed(6),
        sourceDataHash: job.dataHash,
        expiresAt: suggestionExpiry(settings),
      },
    })
    const completed = await tx.aiCuratorJob.updateMany({
      where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        actualCostDollars: actualCost == null ? undefined : actualCost.toFixed(6),
        confidence: suggestion.confidence,
        resultSummary: `Created suggestion: ${suggestion.title}`,
      },
    })
    if (completed.count !== 1) throw new Error('Curator job ownership changed before completion.')
    return suggestion
  })
}

async function claimNextJob(prisma: PrismaClient, workerId: string) {
  const now = new Date()
  const active = await prisma.deferredAiRequest.findMany({where:{ feature:'AI_CURATOR',activeKey:{not:null} },select:{subject:true}})
  const job = await prisma.aiCuratorJob.findFirst({
    where: {
      id: { notIn: active.map(request => request.subject) },
      status: { in: ['QUEUED', 'DEFERRED'] },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      collection: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true },
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
  })
  if (!job) return null
  const claimed = await prisma.aiCuratorJob.updateMany({
    where: { id: job.id, status: job.status },
    data: { status: 'RUNNING', claimedBy: workerId, claimedAt: now, attempts: { increment: 1 }, lastAttemptAt: now },
  })
  if (claimed.count !== 1) return null
  return prisma.aiCuratorJob.findUnique({ where: { id: job.id } })
}

export async function processClaimedCuratorJob(prisma: PrismaClient, settings: any, job: any, delivered?: Delivery) {
  if (job.targetField === 'images') {
    await prisma.aiCuratorJob.updateMany({where:{id:job.id,status:'RUNNING',claimedBy:job.claimedBy},
      data:{status:'SKIPPED',completedAt:new Date(),resultSummary:'Optional photograph tracked on the definition checklist.'}})
    return {status:'SKIPPED' as const,cost:0}
  }
  if (!process.env.OPENAI_API_KEY && job.jobType !== 'CADENCE_CALIBRATION') {
    await prisma.aiCuratorJob.update({
      where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
      data: {
        status: 'DEFERRED',
        blockingReason: 'OPENAI_API_KEY is not configured for AI Curator.',
        retryConditions: 'Configure the OpenAI API key, then let the worker wake again.',
        nextRetryAt: addDays(new Date(), 1),
        resultSummary: 'Deferred because AI credentials are unavailable.',
        errorClearedAt: null,
        errorClearedByUserId: null,
      },
    })
    return { status: 'DEFERRED' as const, cost: 0 }
  }

  let usageId: string | undefined
  let attemptCost: number | null = null
  try {
    // Reconciliation must use the original provider model even after an administrator changes the default.
    settings = { ...settings, model: delivered?.row.model ?? resolveModel(settings, curatorTask(job)) }
    if (job.jobType === 'CADENCE_CALIBRATION') {
      const result = await runCalibrationJob(prisma, job, process.env.OPENAI_API_KEY ? async evidence => {
        const result = await curatorResponse(prisma, settings, { ...job, targetField: 'cadenceCalibration' }, evidence, delivered)
        const { payload } = result
        attemptCost = result.cost
        usageId = result.usageId
        const parsed = parseCuratorResponse(payload, Number(settings.maxTokens))
        const value = parsed.suggestedValue as { supportChange?: unknown } | null
        if (!value || typeof value.supportChange !== 'boolean' || typeof parsed.reasoning !== 'string') throw new Error('Invalid calibration interpretation; statistics were not modified.')
        return { supportChange: value.supportChange, reasoning: parsed.reasoning.slice(0,2000) }
      } : undefined)
      await prisma.aiCuratorJob.updateMany({where:{id:job.id,status:'COMPLETED'},data:{actualCostDollars:(attemptCost || 0).toFixed(6)}})
      if (usageId && result.status === 'COMPLETED') await prisma.aiUsageEvent.update({ where: { id: usageId }, data: { success: true, error: null } })
      return {...result,cost:attemptCost || 0}
    }
    const draft = job.jobType === wishJob ? decodeInput(job.reason) : null
    if (job.jobType === wishJob) {
      const user = job.targetEntityId && await prisma.user.findFirst({ where: { id: job.targetEntityId, disabledAt: null }, select: { role: true } })
      const membership = user && await prisma.collectionMembership.findFirst({ where: { userId: job.targetEntityId, collectionId: job.collectionId, status: 'ACTIVE' }, select: { role: true } })
      if (!draft || !user || !(isServerAdminRole(user.role) || collectionRoleAtLeast(membership?.role, draft.minimum)) ||
          !await prisma.aiCuratorJob.count({ where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy, expiresAt:{gt:new Date()}, collection:{status:'ACTIVE',aiFeaturesEnabled:true,aiCuratorEnabled:true} } })) {
        await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy }, data: { status: 'CANCELLED' } })
        return { status: 'SKIPPED' as const, cost: 0 }
      }
    }
    const currentValue = draft ? { suppliedName: draft.name } : await currentValueForJob(prisma, job)
    if (job.reason === reviewedDefinitionReason && !currentValue) throw new Error('Reviewed definition unavailable.')
    if (job.targetField === husbandryLinkTarget && !(currentValue as any)?.consolidation?.candidates?.length) {
      await prisma.aiCuratorJob.updateMany({where:{id:job.id,status:'RUNNING',claimedBy:job.claimedBy},data:{status:'SKIPPED',completedAt:new Date(),resultSummary:'No stable, sufficiently complete and compatible source candidates; retained independent husbandry.'}})
      return {status:'SKIPPED' as const,cost:0}
    }
    if (job.targetField === 'careCadences' && !(currentValue as any).missingEligibleActivities.length) {
      await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING' }, data: { status: 'SKIPPED', completedAt: new Date(), resultSummary: 'No eligible missing activities remain.' } })
      return { status: 'SKIPPED' as const, cost: 0 }
    }
    const response = await curatorResponse(prisma, settings, job, currentValue, delivered)
    const { payload, cost: actualCost } = response
    usageId = response.usageId
    attemptCost = actualCost
    const result = parseCuratorResponse(payload, Number(settings.maxTokens))
    if (job.jobType === wishJob) {
      const proposal = wishProposal(payload, result.suggestedValue)
      const saved = await prisma.aiCuratorJob.updateMany({
        where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
        data: { status: 'COMPLETED', completedAt: new Date(), actualCostDollars: actualCost, resultSummary: JSON.stringify(proposal) },
      })
      if (saved.count) await prisma.aiUsageEvent.update({ where: { id: usageId }, data: { success: true, error: null } })
      return { status: 'COMPLETED' as const, cost: actualCost ?? dollars(job.estimatedCostDollars) }
    }
    const suggestion = await createSuggestionFromResult(prisma, settings, job, currentValue, result, actualCost)
    await prisma.aiUsageEvent.update({ where: { id: usageId }, data: { success: true, error: null } })
    return { status: suggestion ? 'COMPLETED' as const : 'SKIPPED' as const, cost: actualCost || dollars(job.estimatedCostDollars) }
  } catch (error) {
    if (error instanceof AwaitingResponse) {
      const pending = await prisma.deferredAiRequest.findUnique({ where: { activeKey: 'AI_CURATOR:' + job.id } })
      if (pending?.state !== 'REVIEW') return { status: 'RUNNING' as const, cost: 0 }
      error = new DeferredBlocked('Submission uncertain. Reconcile its reservation before retrying.')
    }
    if (error instanceof CreditPaused) {
      await prisma.aiCuratorJob.updateMany({
        where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
        data: { status: 'QUEUED', claimedAt: null, claimedBy: null, nextRetryAt: null,
          blockingReason: null, resultSummary: 'Queued until an administrator verifies AI credits.',
          attempts: Math.max(0, job.attempts - 1) },
      })
      return { status: 'DEFERRED' as const, cost: 0 }
    }
    if (error instanceof DeferredBlocked && error.message === 'Insufficient remaining research budget.') {
      await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
        data: { status: 'DEFERRED', blockingReason: error.message, nextRetryAt: addDays(new Date(), 1), attempts: { decrement: 1 } } })
      return { status: 'DEFERRED' as const, cost: 0 }
    }
    const rawMessage = job.jobType === wishJob ? 'Wishlist research failed. Review provider availability or use manual entry.' : error instanceof Error ? error.message : String(error)
    if (catalogDenied(rawMessage)) {
      const reason = 'permission denied for table ' + catalogDenied(rawMessage)
      await withinTransaction(prisma, async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 91)`
        if (!await tx.serverIncident.findFirst({where:{type:catalogIncident,status:'OPEN'}}))
          await tx.serverIncident.create({data:{type:catalogIncident,status:'OPEN',category:'AI',severity:'CRITICAL',
            title:'Curator database access blocked',description:reason,detectedAt:new Date()}})
        await tx.aiCuratorJob.updateMany({where:{id:job.id,status:'RUNNING',claimedBy:job.claimedBy},
          data:{status:'DEFERRED',nextRetryAt:new Date('9999-01-01'),blockingReason:reason,
            resultSummary:'Database access required. Use Retry database-blocked jobs after repair.'}})
      })
      return {status:'DEFERRED' as const,cost:0}
    }
    const message = isCuratorHistoryConflict(rawMessage) ? 'Unique constraint failed on AiCuratorJob_active_scope_key; terminal job history blocked completion.' : rawMessage
    if (usageId) await prisma.aiUsageEvent.update({ where: { id: usageId }, data: { success: false, error: message.slice(0, 800) } })
    const responseError = error instanceof CuratorResponseError ? error : null
    const exhausted = error instanceof DeferredBlocked || job.attempts >= job.maxAttempts || responseError?.kind === 'OUTPUT_LIMIT' || responseError?.kind === 'REFUSAL' || responseError?.kind === 'REQUEST_FORMAT'
    await prisma.aiCuratorJob.updateMany({
      where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
      data: exhausted
        ? {
            status: 'WAITING_FOR_HUMAN',
            blockingReason: message.slice(0, 800),
            humanActionRequired: responseError?.kind === 'REQUEST_FORMAT' ? 'Deploy the JSON-mode request fix, then use Retry response-error jobs. The provider rejected this request before research started.' : responseError?.kind === 'OUTPUT_LIMIT' ? 'Increase Curator Max tokens in Service settings, save, then retry this job. The limit includes reasoning and visible output.' : responseError?.kind === 'REFUSAL' ? 'Review the request and evidence before retrying; do not automatically repeat a declined request.' : responseError ? 'Retry after deploying the response-format fix. This is an AI response problem, not missing botanical evidence.' : 'Review this job and either cancel it, adjust the definition, or retry after the underlying issue is resolved.',
            retryConditions: responseError?.kind === 'OUTPUT_LIMIT' ? 'A higher configured output-token limit is required before retry.' : responseError ? 'Review the response failure and retry explicitly under the normal budget.' : 'Manual review clears the blocker or changes the source record.',
            resultSummary: responseError?.kind === 'REQUEST_FORMAT' ? 'Paused after provider request validation failed; no research result was generated.' : responseError ? 'Paused after an unusable AI response; no partial suggestion was saved.' : 'Stopped after repeated AI Curator failures.',
            errorClearedAt: null,
            errorClearedByUserId: null,
          }
        : {
            status: 'DEFERRED',
            blockingReason: message.slice(0, 800),
            nextRetryAt: addDays(new Date(), Math.min(7, job.attempts + 1)),
            resultSummary: 'Deferred after a model or parsing error.',
            errorClearedAt: null,
            errorClearedByUserId: null,
          },
    })
    return { status: exhausted ? 'WAITING_FOR_HUMAN' as const : 'DEFERRED' as const, cost: usageId ? (attemptCost ?? dollars(job.estimatedCostDollars)) : 0 }
  }
}

// Allow for two web searches as well as model input and output. Recheck against
// the current configuration at execution, including reduced hard limits.
export function wishlistEstimate(settings: {model:string, maxTokens:number}) {
  return estimateAiCostDollars(20_000, settings.maxTokens, resolveModel(settings, 'draft')) + 2 * WEB_SEARCH_CALL_DOLLARS
}
export function withinWishBudget(settings: {model:string, maxTokens:number, hardLimitPercent:number}, budget: Awaited<ReturnType<typeof budgetSnapshot>>) {
  const limit = Math.max(0, Math.min(settings.hardLimitPercent, 100)) / 100
  const remaining = Math.min(budget.dailyBudget * limit - budget.todaySpend, budget.monthlyBudget * limit - budget.monthSpend)
  return !budget.hardStop && wishlistEstimate(settings) <= remaining
}

export async function budgetSnapshot(prisma: Prisma.TransactionClient, settings: any) {
  // Deferred receipts survive deletion of their plant, job, collection or usage
  // event. Count each attempt once, retaining pre-upgrade job and failure costs.
  const now = new Date()
  const day = startOfLocalDay(now)
  const month = startOfMonth(now)
  const [totals] = await prisma.$queryRaw<{ today: number; month: number; reserved: number }[]>`
    WITH costs AS (
      SELECT "finishedAt" AS stamp, "settledMicros" / 1000000.0 AS cost
      FROM "DeferredAiRequest"
      WHERE feature = 'AI_CURATOR' AND state = 'SETTLED' AND "finishedAt" >= ${month}
      UNION ALL
      SELECT j."completedAt", CASE WHEN j."actualCostDollars" > 0
        THEN j."actualCostDollars" ELSE j."estimatedCostDollars" END
      FROM "AiCuratorJob" j
      WHERE j."completedAt" >= ${month} AND NOT EXISTS (
        SELECT 1 FROM "DeferredAiRequest" r
        WHERE r.feature = 'AI_CURATOR' AND r.subject = j.id AND r.state = 'SETTLED')
      UNION ALL
      SELECT e."createdAt", e."estimatedCostDollars"
      FROM "AiUsageEvent" e
      WHERE e.feature = 'AI_CURATOR' AND NOT e.success AND e."createdAt" >= ${month}
        AND NOT EXISTS (SELECT 1 FROM "DeferredAiRequest" r WHERE r."usageId" = e.id)
    )
    SELECT COALESCE(sum(cost) FILTER (WHERE stamp >= ${day}), 0)::float8 AS today,
      COALESCE(sum(cost), 0)::float8 AS month,
      (SELECT COALESCE(sum("reservedMicros"), 0)::float8 / 1000000
        FROM "DeferredAiRequest" WHERE feature = 'AI_CURATOR' AND "activeKey" IS NOT NULL) AS reserved
    FROM costs`
  const reserved = totals.reserved
  const todaySpend = reserved + totals.today
  const monthSpend = reserved + totals.month
  const dailyBudget = dollars(settings.dailyBudgetDollars)
  const monthlyBudget = dollars(settings.monthlyBudgetDollars)
  const hardLimit = Number(settings.hardLimitPercent || 100) / 100
  const softLimit = Number(settings.softLimitPercent || 80) / 100
  return {
    reserved,
    todaySpend,
    monthSpend,
    dailyBudget,
    monthlyBudget,
    remainingToday: Math.max(0, dailyBudget - todaySpend),
    remainingMonth: Math.max(0, monthlyBudget - monthSpend),
    hardStop: todaySpend >= dailyBudget * hardLimit || monthSpend >= monthlyBudget * hardLimit,
    softStop: todaySpend >= dailyBudget * softLimit || monthSpend >= monthlyBudget * softLimit,
  }
}

export async function processAiCuratorWake(prisma: PrismaClient) {
  await assertMigrationOutboundReleased()
  // Session locks need an owned, single-connection client. Never hold a transaction
  // (or borrow a pooled session lock) across provider HTTP calls.
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '1')
  const lock = new PrismaClient({ datasources: { db: { url: url.toString() } } })
  try {
    const [held] = await lock.$queryRaw<Array<{ acquired: boolean }>>`SELECT pg_try_advisory_lock(186104, 2) AS acquired`
    if (!held.acquired) return { status: 'WAITING' as const, processed: 0, created: 0, summary: 'Another AI Curator worker is active.' }
    return await processAiCuratorWakeLocked(prisma)
  } finally {
    // Disconnect releases the session lock even when provider calls or DB queries fail.
    await lock.$disconnect()
  }
}

async function processAiCuratorWakeLocked(prisma: PrismaClient) {
  await assertMigrationOutboundReleased()
  const settings = await ensureAiCuratorSettings(prisma)
  const startedAt = new Date()
  await pollCurator(prisma)
  if (await currentCreditPause(prisma))
    return { status: 'WAITING' as const, processed: 0, created: 0, summary: 'AI work paused pending credit verification.' }
  // Any interruption after usage settlement must stop for review, even if the process
  // exited between recording the charge and applying a recommendation.
  const interrupted = await prisma.aiCuratorJob.findMany({
    where: { status: 'RUNNING', claimedAt: null, updatedAt: { lt: new Date(Date.now() - 600000) } },
    select: { id: true, claimedBy: true },
  })
  for (const job of interrupted) {
    const request = await prisma.deferredAiRequest.findUnique({ where: { activeKey: 'AI_CURATOR:' + job.id } })
    if (!request || request.state === 'REVIEW') await prisma.aiCuratorJob.updateMany({
      where: { id: job.id, status: 'RUNNING', claimedBy: job.claimedBy },
      data: { status: 'WAITING_FOR_HUMAN', blockingReason: 'Interrupted background research. Reconcile before retrying.' },
    })
  }
  // The advisory lock serializes wakes; stale leases restore interrupted work.
  if (!settings.enabled) return { status: 'STOPPED' as const, processed: 0, created: 0, summary: 'AI Curator is disabled.' }

  if (!settings.deferredCurator || !deferredModels.includes(settings.model))
    return { status: 'WAITING' as const, processed: 0, created: 0, summary: 'Review temporary storage and select a supported deferred model in Service settings.' }
  await prisma.aiCuratorJob.updateMany({
    where: { jobType: wishJob, status: 'RUNNING', claimedAt: { lt: new Date(Date.now() - 600_000) } },
    data: { status: 'FAILED', completedAt: new Date(), resultSummary: 'Interrupted research. Use manual entry.' },
  })
  await recoverCadenceResearchLeases(prisma)
  // Before POST, claim transfer and hold creation are atomic. A timestamped
  // claim therefore has no remote request and can safely return to the queue.
  await prisma.aiCuratorJob.updateMany({
    where: { status: 'RUNNING', claimedAt: { lt: new Date(Date.now() - 600000) }, jobType: { not: wishJob } },
    data: { status: 'DEFERRED', claimedAt: null, claimedBy: null, nextRetryAt: new Date(Date.now() + 60000),
      blockingReason: 'Worker stopped before submission.' },
  })
  const expired = await expireAiCuratorWork(prisma)
  const releasedTaxonomyBlocks = await releaseLegacyTaxonomyHumanBlocks(prisma)
  const calibrationCreated = await enqueueCalibrationBatch(prisma)
  const dependencyJobs = await reconcileFertilizers(prisma)
  const seeded = await enqueueReadinessCuratorJobs(prisma)
  seeded.created += dependencyJobs
  seeded.created += calibrationCreated
  const workerId = randomUUID()
  const deadline = Date.now() + Number(settings.timeSliceSeconds || 75) * 1000
  const activeRequests = await prisma.deferredAiRequest.count({where:{feature:'AI_CURATOR',activeKey:{not:null}}})
  const maxJobs = Math.max(0, Math.min(16, Number(settings.concurrency || 1)) - activeRequests)
  let processed = 0
  let completed = 0
  let skipped = 0
  let waitingForHuman = 0
  let deferred = 0
  let spent = 0

  while (processed < maxJobs && Date.now() < deadline) {
    const budget = await budgetSnapshot(prisma, settings)
    if (budget.hardStop || budget.remainingToday <= 0 || budget.remainingMonth <= 0) {
      return { status: 'WAITING' as const, processed, created: seeded.created, expired, releasedTaxonomyBlocks, summary: 'Budget exhausted.', spent }
    }
    if (await currentCreditPause(prisma)) break
    const job = await claimNextJob(prisma, workerId)
    if (!job) break
    if (job.jobType === wishJob && !withinWishBudget(settings, budget)) {
      await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedBy: workerId },
        data: { status: 'DEFERRED', blockingReason: 'Insufficient remaining research budget.', nextRetryAt: addDays(new Date(), 1) } })
      processed += 1
      deferred += 1
      continue
    }
    const result = await processClaimedCuratorJob(prisma, settings, job)
    processed += 1
    spent += result.cost
    if (result.status === 'COMPLETED') completed += 1
    if (result.status === 'SKIPPED') skipped += 1
    if (result.status === 'WAITING_FOR_HUMAN') waitingForHuman += 1
    if (result.status === 'DEFERRED') deferred += 1
  }

  return {
    status: 'SUCCEEDED' as const,
    processed,
    completed,
    skipped,
    waitingForHuman,
    deferred,
    created: seeded.created,
    expired,
    releasedTaxonomyBlocks,
    spent,
    durationMs: Date.now() - startedAt.getTime(),
    summary: `Released ${releasedTaxonomyBlocks.released} legacy taxonomy blockers; seeded ${seeded.created}; processed ${processed}; completed ${completed}; skipped ${skipped}; waiting ${waitingForHuman}; deferred ${deferred}.`,
  }
}

export async function aiCuratorDashboard(prisma: PrismaClient) {
  const settings = await ensureAiCuratorSettings(prisma)
  const now = new Date()
  const today = startOfLocalDay(now)
  const week = startOfWeek(now)
  const [queueRows, pendingSuggestionRows, completedToday, completedWeek, waitingJobs, currentJob, recentErrors, recentAccomplishments, enabledCollections, totalCollections, budget] = await Promise.all([
    prisma.aiCuratorJob.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.aiCuratorSuggestion.findMany({
      where: { status: 'PENDING', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { currentValue: true, suggestedValue: true, targetField: true },
    }),
    prisma.aiCuratorJob.count({ where: { status: 'COMPLETED', completedAt: { gte: today } } }),
    prisma.aiCuratorJob.count({ where: { status: 'COMPLETED', completedAt: { gte: week } } }),
    prisma.aiCuratorJob.findMany({
      where: { status: 'WAITING_FOR_HUMAN', jobType: { not: wishJob } },
      orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
      take: 8,
      include: { collection: { select: { name: true, slug: true } }, plantDefinition: { include: { husbandryGuide: { select: { sourcePlantDefinitionId: true } } } } },
    }),
    prisma.aiCuratorJob.findFirst({
      where: { status: 'RUNNING', jobType: { not: wishJob } },
      orderBy: { claimedAt: 'desc' },
      include: { collection: { select: { name: true, slug: true } }, plantDefinition: { include: { husbandryGuide: { select: { sourcePlantDefinitionId: true } } } } },
    }),
    prisma.aiCuratorJob.findMany({
      where: { status: 'DEFERRED', blockingReason: { not: null }, errorClearedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: { blockingReason: true, updatedAt: true },
    }),
    prisma.aiCuratorJob.findMany({
      where: { status: 'COMPLETED', jobType: { not: wishJob }, resultSummary: { not: null } },
      orderBy: { completedAt: 'desc' },
      take: 8,
      include: { collection: { select: { name: true } }, plantDefinition: true },
    }),
    prisma.collection.count({ where: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true } }),
    prisma.collection.count({ where: { status: 'ACTIVE' } }),
    budgetSnapshot(prisma, settings),
  ])
  const queueStats = Object.fromEntries(queueRows.map((row) => [row.status, row._count._all]))
  const readyJobs = queueStats.QUEUED || 0
  const runningJobs = queueStats.RUNNING || 0
  const deferredJobs = queueStats.DEFERRED || 0
  const waitingForHumanJobs = queueStats.WAITING_FOR_HUMAN || 0
  const pendingSuggestions = pendingSuggestionRows.filter((suggestion) => hasAiCuratorSuggestionChange(suggestion.currentValue, suggestion.suggestedValue, suggestion.targetField)).length
  const estimatedQueueCompletion =
    readyJobs ? `${Math.ceil(readyJobs / Math.max(1, settings.concurrency))} wake(s) for ready jobs`
    : runningJobs || deferredJobs || waitingForHumanJobs ? 'No ready jobs; deferred or human-waiting jobs remain'
    : 'Queue empty'
  const completedDefinitions = await prisma.plantDefinition.count({ where: { collection: { aiCuratorEnabled: true }, isValidated: true } })
  const collections = await prisma.collection.findMany({ where: { status: 'ACTIVE', aiCuratorEnabled: true }, select: { id: true } })
  let averageCompleteness = 0
  let definitionCount = 0
  for (const collection of collections.slice(0, 5)) {
    const completeness = await evaluatePlantDefinitionCompletenessBatch(prisma, { collectionId: collection.id })
    for (const result of completeness.values()) {
      averageCompleteness += result.overallScore
      definitionCount += 1
    }
  }
  averageCompleteness = definitionCount ? Math.round(averageCompleteness / definitionCount) : 0
  const health = await backgroundServiceHealth(prisma, {
    name: 'ai-curator',
    enabled: settings.enabled,
    cadence: `Every ${settings.cadenceMinutes} minutes`,
    concurrency: settings.concurrency,
    currentTask: currentJob ? `${currentJob.phase.toLowerCase()} for ${currentJob.plantDefinition ? plantName(currentJob.plantDefinition) : currentJob.collection.name}` : 'Sleeping',
    queueStats,
    runtimeMetrics: {
      dailyBudget: budget.dailyBudget,
      todaySpend: budget.todaySpend,
      pendingSuggestions,
      waitingForHuman: waitingForHumanJobs,
    },
  })

  return {
    settings,
    budget,
    queueStats,
    pendingSuggestions,
    completedToday,
    completedWeek,
    waitingJobs,
    currentJob,
    recentErrors,
    recentAccomplishments,
    enabledCollections,
    totalCollections,
    completedDefinitions,
    averageCompleteness,
    health,
    estimatedQueueCompletion,
  }
}

export async function aiCuratorReviewQueue(prisma: PrismaClient) {
  const windowCatalog = await prisma.repottingWindow.findMany({ orderBy: { sortOrder: 'asc' } })
  const suggestions = (await prisma.aiCuratorSuggestion.findMany({
    where: { status: 'PENDING', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    orderBy: [{ plantDefinitionId: 'asc' }, { createdAt: 'asc' }],
    include: { collection: { select: { name: true, slug: true } }, plantDefinition: { include: { husbandryGuide: { select: { sourcePlantDefinitionId: true } } } } },
  })).filter((suggestion) => visibleLinkedCareSuggestion(suggestion) && hasAiCuratorSuggestionChange(suggestion.currentValue, suggestion.suggestedValue, suggestion.targetField))
  for (const suggestion of suggestions) if (suggestion.targetField === 'repottingWindows') suggestion.currentValue = { ...(suggestion.currentValue as any), repottingWindowsCurrent: JSON.parse(JSON.stringify(windowCatalog)) }
  const groups = new Map<string, { key: string; collectionName: string; collectionSlug: string; plantName: string; plantDefinitionId: string | null; suggestions: typeof suggestions }>()
  for (const suggestion of suggestions) {
    const key = suggestion.plantDefinitionId || `collection:${suggestion.collectionId}`
    const existing = groups.get(key)
    const group = existing || {
      key,
      collectionName: suggestion.collection.name,
      collectionSlug: suggestion.collection.slug,
      plantName: suggestion.plantDefinition ? plantName(suggestion.plantDefinition) : 'Collection stewardship',
      plantDefinitionId: suggestion.plantDefinitionId,
      suggestions: [] as typeof suggestions,
    }
    group.suggestions.push(suggestion)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function canApplyCuratorSuggestion(targetField?: string | null) {
  return SIMPLE_ACCEPT_FIELDS.includes(targetField as any) || APPLYABLE_TARGET_FIELDS.includes(targetField as any)
}

export function suggestedScalarValue(value: unknown) {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, 'value')) {
    return String((value as Record<string, unknown>).value || '').trim() || null
  }
  if (typeof value === 'string') return value.trim() || null
  return null
}

export async function enqueueCadenceResearch(prisma: PrismaClient, options: { collectionId?: string; definitionId?: string; source?: 'AI_RESEARCH' | 'BULK_RESEARCH'; explicit?: boolean } = {}) {
  const settings = await ensureAiCuratorSettings(prisma)
  const definitions = await prisma.plantDefinition.findMany({ where: { ...(options.collectionId ? { collectionId: options.collectionId } : {}), ...(options.definitionId ? { id: options.definitionId } : {}), collection: { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true } }, include: researchDefinitionInclude })
  let created = 0
  for (const d of definitions) {
    if (!missingActivities(d, options.explicit).length) continue
    const result = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
      if (await tx.aiCuratorJob.findFirst({ where: { plantDefinitionId: d.id, targetField: 'careCadences', status: { in: ACTIVE_JOB_STATUSES } } })) return 0
      // Re-read after lock to avoid duplicate work from a simultaneous completed request.
      const latest = await tx.plantDefinition.findUniqueOrThrow({ where: { id: d.id }, include: researchDefinitionInclude })
      if (!missingActivities(latest, options.explicit).length) return 0
      await tx.aiCuratorJob.create({ data: { collectionId: d.collectionId!, plantDefinitionId: d.id, phase: 'ENRICHMENT', jobType: options.source === 'AI_RESEARCH' ? 'CADENCE_RESEARCH' : 'CADENCE_BULK_RESEARCH', targetEntityType: 'PLANT_DEFINITION', targetEntityId: d.id, targetField: 'careCadences', priority: 1000, reason: options.explicit ? 'Explicit re-research' : 'Research missing care cadences', estimatedCostDollars: estimatedJobCost(resolveModel(settings, 'cadence')).toFixed(6), maxAttempts: settings.maxAttempts, model: resolveModel(settings, 'cadence'), promptVersion: settings.promptVersion } })
      return 1
    })
    created += result
  }
  return created
}

export async function recoverCadenceResearchLeases(prisma: PrismaClient, now = new Date()) {
  const stale = await prisma.aiCuratorJob.findMany({ where: { OR: [{targetField: 'careCadences'}, {jobType:'CADENCE_CALIBRATION'}], status: 'RUNNING', claimedAt: { lt: new Date(now.getTime() - 10 * 60_000) } } })
  for (const job of stale) await prisma.aiCuratorJob.updateMany({ where: { id: job.id, status: 'RUNNING', claimedAt: job.claimedAt }, data: { status: job.attempts >= job.maxAttempts ? 'WAITING_FOR_HUMAN' : 'DEFERRED', claimedBy: null, claimedAt: null, nextRetryAt: new Date(now.getTime() + 60_000), blockingReason: 'Worker lease expired; bounded retry after restart.' } })
  return stale.length
}

export async function queueReviewedResearch(tx:Prisma.TransactionClient,collectionId:string,definitionId:string){
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
 const settings=await tx.aiCuratorSettings.findUniqueOrThrow({where:{id:'global',enabled:true}})
 if (!(Number(settings.dailyBudgetDollars)>0 && Number(settings.monthlyBudgetDollars)>0)) throw Error('Research budget unavailable')
 const d=await tx.plantDefinition.findFirstOrThrow({where:{id:definitionId,collectionId,collection:{aiFeaturesEnabled:true,aiCuratorEnabled:true,status:'ACTIVE'}},include:researchDefinitionInclude})
 if(!missingActivities(d,false).length||await tx.aiCuratorJob.findFirst({where:{collectionId,plantDefinitionId:definitionId,targetField:'careCadences',OR:[{status:{in:ACTIVE_JOB_STATUSES}},{createdAt:{gte:new Date(Date.now()-86400000)}}]}}))throw Error('Research unavailable or already requested')
 return tx.aiCuratorJob.create({ data: { collectionId: d.collectionId!, plantDefinitionId: d.id, phase: 'ENRICHMENT', jobType: 'CADENCE_RESEARCH', targetEntityType: 'PLANT_DEFINITION', targetEntityId: d.id, targetField: 'careCadences', priority: 1000, reason: reviewedResearchReason, estimatedCostDollars: estimatedJobCost(resolveModel(settings, 'cadence')).toFixed(6), maxAttempts: settings.maxAttempts, model: resolveModel(settings, 'cadence'), promptVersion: settings.promptVersion } })
}
