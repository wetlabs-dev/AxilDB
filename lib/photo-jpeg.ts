import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { imageProcessingSlots } from './image-processing'
import { fail } from './integrations/contracts'

export async function jpeg(
  photo: { filename: string; path: string },
  size: number
) {
  const release = imageProcessingSlots.acquire()
  if (!release) return fail(429, 'media_busy')
  try {
    const name = photo.filename
    if (
      !/^[^/\\\x00-\x1f]+\.jpg$/i.test(name) ||
      photo.path !== '/uploads/' + name
    )
      throw Error()
    const file = await open(
      path.join(process.cwd(), 'public', 'uploads', name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > 25000000 || stat.nlink !== 1)
        throw Error()
      const bytes = await file.readFile()
      if (bytes[0] !== 255 || bytes[1] !== 216) throw Error()
      return await sharp(bytes, { limitInputPixels: 40000000 })
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 84 })
        .toBuffer()
    } finally {
      await file.close()
    }
  } catch {
    return fail(404, 'image_unavailable')
  } finally {
    release()
  }
}
