import { getCurrentUser, isAdmin, requireServerAdmin } from '@/lib/auth'
import { captureImage } from '@/lib/admin/manual-screenshots'

export async function GET(_: Request, { params }: { params: Promise<{ batch: string; name: string }> }) {
  const user = await getCurrentUser()
  if (!user) return new Response(null, { status: 404 })
  if (isAdmin(user)) await requireServerAdmin()
  const { batch, name } = await params
  const bytes = await captureImage(batch, name, isAdmin(user))
  return bytes
    ? new Response(new Uint8Array(bytes), {
        headers: {
          'Content-Type': 'image/png',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        },
      })
    : new Response(null, { status: 404 })
}
