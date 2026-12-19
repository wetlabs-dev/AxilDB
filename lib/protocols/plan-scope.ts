import type { Prisma } from '@prisma/client'

// Viewer and logger sessions follow collection read policy. Elevated roles
// require both a verified session and a currently enabled second factor.
export function workflowMembership(userId: string, verified: boolean): Prisma.CollectionMembershipWhereInput {
  return { userId, status: 'ACTIVE', user: { disabledAt: null }, OR: [
    { role: { in: ['VIEWER', 'LOGGER'] } },
    ...(verified ? [{
      role: { in: ['ADMIN', 'OWNER', 'GARDENER', 'MANAGER'] },
      user: { twoFactor: { enabledAt: { not: null } } },
    }] : []),
  ] }
}

// Apply inside the existing collection and treatment authorization boundary.
// Server administration alone does not confer access to Workflow records.
export function visiblePlans(userId: string | undefined, verified = true): Prisma.TreatmentPlanWhereInput {
  if (!userId) return { protocolEnrollment: null }
  return { OR: [
    { protocolEnrollment: null },
    { collection: { memberships: { some: workflowMembership(userId, verified) } } },
  ] }
}

export function visibleApplications(userId: string): Prisma.TreatmentApplicationWhereInput {
  return { OR: [{ treatmentPlanId: null }, { plan: visiblePlans(userId) }] }
}
