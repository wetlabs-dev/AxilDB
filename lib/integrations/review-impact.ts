import { inspectionActivities, inspectionCadence } from '../inspections'
import { effectiveFertilizerAssignment } from '../fertilizers'
import { settingsOverlap } from '../protocols/care-conflict'
import { digest, reviewDigest } from '../protocols/store'
import { dateInputValue } from '../time'
import type { DB, Context } from './record-contracts'
import { impact } from './review-husbandry-contracts'
import { inspectSchedule } from './schedules'
import { fail } from './contracts'

export async function impactRead(db: DB, ctx: Context, input: unknown) {
  const p = impact.parse(input)
  const { collectionId, activity, offset, limit } = p
  if (offset && !p.fingerprint) return fail(400, 'impact_fingerprint_required')
  const { result, state, plants, definition, now } = await inspectSchedule(
    db,
    ctx.user.id,
    { collectionId, target: p.target, targetId: p.targetId, activity }
  )
  const inspection = inspectionActivities.some((a) => a === activity)
  const items = plants.map((plant, index) => {
    const adjustment = plant.careAdjustments[0]
    const manual = adjustment
      ? {
          initialAnchorAt: adjustment.initialAnchorAt?.toISOString() ?? null,
          nextDueAt: adjustment.nextDueAt?.toISOString() ?? null,
          snoozedUntil: adjustment.snoozedUntil?.toISOString() ?? null,
          disabled: adjustment.disabled,
          cadenceOverrideDays: adjustment.cadenceOverrideDays,
        }
      : null
    const settings = plant.protocolEnrollments
      .flatMap((e) =>
        e.visits.flatMap((v) =>
          v.contributions
            .filter(
              (c) => c.startsAt <= now && settingsOverlap(c.dimension, activity)
            )
            .map((c) => ({ ...c, enrollmentId: e.id }))
        )
      )
      .sort((a, b) => +a.startsAt - +b.startsAt || a.id.localeCompare(b.id))
    // Compare full profile snapshots, even when the displayed intervals coincide.
    const conflictingContributions =
      new Set(settings.map((c) => digest([c.dimension, c.value]))).size > 1
    const temporary = settings.map((c) => {
      const resolved = inspectionCadence(
        activity,
        {
          ...plant,
          plantDefinition: definition,
          inspectionWatches: [],
          protocolEnrollments: [{ visits: [{ contributions: [c] }] }],
        },
        now,
        result.timezone
      )
      return {
        enrollmentId: c.enrollmentId,
        dimension: c.dimension,
        startsAt: c.startsAt.toISOString(),
        interval: resolved.cadence?.interval ?? null,
        unit: resolved.cadence?.unit ?? null,
      }
    })
    const watchRows = inspection
      ? plant.inspectionWatches.filter(
          (w) =>
            w.startsAt <= now &&
            (!w.endsAt || now < w.endsAt) &&
            (w.activity === activity || w.activity === 'BOTH')
        )
      : []
    const permanent = inspectionCadence(
      activity,
      {
        ...plant,
        plantDefinition: definition,
        inspectionWatches: [],
        protocolEnrollments: [],
      },
      now,
      result.timezone
    )
    return {
      ...result.items[index],
      manual,
      temporary,
      conflictingContributions,
      permanent: {
        source: permanent.source,
        status: permanent.status,
        interval: permanent.cadence?.interval ?? null,
        unit: permanent.cadence?.unit ?? null,
      },
      activeWatches: watchRows.length,
      watches: watchRows.map((w) => ({
        id: w.id,
        interval: w.interval,
        unit: w.unit,
        startsAt: w.startsAt.toISOString(),
        endsAt: w.endsAt?.toISOString() ?? null,
      })),
      fertilizerPaused: effectiveFertilizerAssignment(
        definition.husbandryGuide,
        plant.husbandryOverride
      ).paused,
    }
  })
  // Bind all rows and time-dependent winners, not just this page. Do not hash the clock instant itself.
  const fingerprint = await reviewDigest(db, [
    ctx.user.id,
    ctx.authorizationId,
    collectionId,
    p.target,
    p.targetId,
    activity,
    dateInputValue(now, result.timezone),
    state,
    items,
  ])
  if (p.fingerprint && p.fingerprint !== fingerprint)
    return fail(409, 'schedule_impact_changed')
  return {
    ...result,
    fingerprint,
    total: items.length,
    hasMore: offset + limit < items.length,
    items: items.slice(offset, offset + limit),
  }
}
