import type { PrismaClient } from '@prisma/client'

// Only controlled categories and counts enter calibration. No user prose, identifiers or media.
export async function inspectionEvidence(
  db: PrismaClient,
  collectionId: string,
  plantDefinitionId: string
) {
  const recent = await db.plantIssue.findMany({
    where: {
      plant: { collectionId, plantDefinitionId, status: 'ACTIVE' },
      status: { in: ['Monitoring', 'Open', 'Recurring'] },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: 101,
    select: {
      observations: {
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        take: 2,
        select: { severity: true, trend: true, certainty: true },
      },
    },
  })
  const sample = recent.slice(0, 100).map((i) => i.observations)
  return {
    activeIssuesInSample: sample.length,
    truncated: recent.length > 100,
    severeOrCritical: sample.filter(([o]) =>
      ['Severe', 'Critical'].includes(o?.severity)
    ).length,
    worsening: sample.filter(([o]) => o?.trend === 'Worsening').length,
    previouslyWorsening: sample.filter(
      ([, prior]) => prior?.trend === 'Worsening'
    ).length,
    suspected: sample.filter(([o]) => o?.certainty === 'Suspected').length,
    confirmed: sample.filter(([o]) => o?.certainty === 'Confirmed').length,
  }
}
