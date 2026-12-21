/** Preserve supplier wording and units. Blank is never a size. */
export const acquiredPotLimit = 200
export function validAcquiredPotSize(value: string) {
  return (
    value.length > 0 &&
    value.length <= acquiredPotLimit &&
    value === value.trim() &&
    [...value].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
  )
}
