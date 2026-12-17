export function skippedStep(skipReason: string) {
  return { status: 'SKIPPED', skippedAt: new Date(), skipReason, required: false }
}
