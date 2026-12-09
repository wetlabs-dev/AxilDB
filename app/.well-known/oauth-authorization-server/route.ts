import { oauthProxy } from '@/lib/oauth/proxy'
export const dynamic='force-dynamic'
export const GET=(request:Request)=>oauthProxy(request,'/.well-known/oauth-authorization-server')
