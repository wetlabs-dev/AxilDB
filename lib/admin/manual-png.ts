import { scenes } from '../manual-scenes'
import { manualScreenshotTargets } from '../user-manual'
import sharp from 'sharp'
export async function normalizeScreenshot(bytes: Buffer, name: string) {
  const t = manualScreenshotTargets.find((t) => t.screenshot === name)
  const scene = t && scenes[t.id]
  if (!scene) throw Error('Unknown screenshot')
  if (bytes.length > 5_000_000 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw Error('Invalid screenshot')
  const input = sharp(bytes, { limitInputPixels: 1440 * 4000, failOn: 'warning' })
  const meta = await input.metadata()
  if (
    meta.format !== 'png' ||
    meta.width !== (scene.compact ? 660 : 1086) ||
    Math.abs(meta.height - scene.height * 1.5) > 0.5 ||
    (meta.pages ?? 1) > 1
  )
    throw Error('Invalid image dimensions')
  return input.png().toBuffer()
}
