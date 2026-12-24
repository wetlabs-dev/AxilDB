import sharp from 'sharp'
import {
  authenticate,
  checkCapture,
  claim,
  readManualState,
  submitCapture,
} from '@/lib/admin/manual-screenshots'

const denied = () => new Response(null, { status: 403 })
function auth(req: Request) {
  if (req.headers.has('cookie') || req.headers.has('origin')) throw Error()
  return req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] || ''
}
export async function POST(req: Request) {
  try {
    const token = auth(req)
    authenticate(await readManualState(), token)
    return Response.json({ id: await claim(token, req.headers.get('x-revision') || '') })
  } catch {
    return denied()
  }
}
export async function PUT(req: Request) {
  try {
    const token = auth(req)
    const id = req.headers.get('x-batch') || ''
    const name = req.headers.get('x-image') || ''
    checkCapture(await readManualState(), token, id, name)
    let image: Buffer | undefined
    if (name !== 'fail') {
      const size = Number(req.headers.get('content-length'))
      if (
        req.headers.get('content-type') !== 'image/png' ||
        !Number.isSafeInteger(size) ||
        size < 32 ||
        size > 5_000_000
      )
        return denied()
      const bytes = Buffer.from(await req.arrayBuffer())
      if (bytes.length !== size || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
        return denied()
      const input = sharp(bytes, { limitInputPixels: 1440 * 4000, failOn: 'warning' })
      const meta = await input.metadata()
      if (
        meta.format !== 'png' ||
        meta.width !== 1440 ||
        meta.height < 600 ||
        meta.height > 4000 ||
        (meta.pages ?? 1) > 1
      )
        return denied()
      image = await input.png().toBuffer()
    }
    await submitCapture(token, id, name, image)
    return new Response(null, { status: 204 })
  } catch {
    return denied()
  }
}
