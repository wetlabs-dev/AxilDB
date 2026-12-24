import sharp from 'sharp'
export async function normalizeScreenshot(bytes: Buffer) {
  if (bytes.length > 5_000_000 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw Error('Invalid screenshot')
  const input = sharp(bytes, { limitInputPixels: 1440 * 4000, failOn: 'warning' })
  const meta = await input.metadata()
  if (
    meta.format !== 'png' ||
    meta.width !== 1440 ||
    meta.height < 600 ||
    meta.height > 4000 ||
    (meta.pages ?? 1) > 1
  )
    throw Error('Invalid image dimensions')
  return input.png().toBuffer()
}
