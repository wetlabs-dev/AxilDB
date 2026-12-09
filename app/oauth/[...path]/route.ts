import { oauthProxy } from '@/lib/oauth/proxy'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(request:Request,{params}:{params:Promise<{path:string[]}>}) {
  const path=(await params).path
  if(path.some(part=>!/^[-A-Za-z0-9_]+$/.test(part)))return new Response(null,{status:404})
  return oauthProxy(request,`/oauth/${path.join('/')}`)
}
export const POST=GET
