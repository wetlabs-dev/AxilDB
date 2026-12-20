import type { DeploymentJob, StorageReview } from '@/lib/deployment-agent'

export const policies = {
  build: 'All unused Docker build cache',
  scanner: 'Old scanner database copies',
  images: 'Retired deployment image tags',
  legacy: 'Legacy Docker images',
}

// Keep Docker's decimal estimates distinct from host byte counts.
export function storageAmount(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const unit = bytes >= 2 ** 30 ? 3 : bytes >= 2 ** 20 ? 2 : 1
  return (bytes / 1024 ** unit).toFixed(2) + ' ' + ['', 'KiB', 'MiB', 'GiB'][unit]
}

export function cleanupPreview(review: StorageReview) {
  if (review.policy === 'build') {
    // Build pruning is evaluated at execution. Its targets array is always empty.
    const cache = review.rows.find((row) => row.Type === 'Build Cache')
    const empty = cache?.TotalCount === '0'
    return {
      empty,
      amount: empty
        ? '0 B of build cache'
        : cache?.Reclaimable
        ? 'Build cache estimate · ' + cache.Reclaimable
        : 'Build cache estimate unavailable',
      detail: empty
        ? 'There are no build cache entries. Review again after a build. Image storage is separate.'
        : 'Docker removes only build cache unused at execution time, including recent entries. Images stay in place. The actual gain may be smaller.',
    }
  }
  const count = review.targets.length
  const scanner = review.policy === 'scanner'
  if (!count) {
    return {
      empty: true,
      amount: '0 B selected',
      detail: scanner
        ? 'No scanner database copies qualify under the current retention rules.'
        : 'No image tags qualify under the current retention rules. Docker’s estimate includes images outside this selection.',
    }
  }
  return {
    empty: false,
    amount:
      scanner && review.selectedBytes != null
        ? storageAmount(review.selectedBytes) + ' allocated to selected copies'
        : count +
          (scanner
            ? count === 1
              ? ' scanner copy selected'
              : ' scanner copies selected'
            : count === 1
            ? ' image tag selected'
            : ' image tags selected'),
    detail: scanner
      ? 'Only the listed scanner database copies are eligible for this batch. The inventory includes retained copies.'
      : 'Only eligible deployment tags are removed. Other tags and shared layers can keep the image data on disk, so the space gain is unknown until cleanup.',
  }
}

type Measurement = NonNullable<DeploymentJob['data']['cacheCleanup']>

export function cleanupResult(result: Measurement) {
  const { policy, availableDeltaBytes: delta } = result
  const label =
    policy === 'legacy' || policy === 'images' || policy === 'scanner' || policy === 'build'
      ? policies[policy]
      : policy || 'Build-cache cleanup'
  return {
    label,
    filesystem: policy === 'scanner' ? 'Deployment' : 'Docker',
    change:
      delta === 0
        ? 'No net change in free space (0 B)'
        : storageAmount(Math.abs(delta)) + (delta > 0 ? ' more free space' : ' less free space'),
  }
}
