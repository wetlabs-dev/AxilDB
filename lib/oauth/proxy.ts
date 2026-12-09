import { privateHeaders, problem } from '@/lib/integrations/security'
import { fail, IntegrationError } from '@/lib/integrations/contracts'
import { publicBaseUrl } from '@/lib/integrations/config'
export async function oauthProxy(request: Request, path: string) {
  try {
    if (process.env.AXILDB_EXTERNAL_API_ENABLED === 'false') return fail(503, 'integrations_disabled')
    const origin=request.headers.get('origin')
    if(origin && origin!==publicBaseUrl()) return fail(403,'invalid_origin')
    const headers=new Headers()
    for(const name of ['content-type','accept','authorization','cookie']) {const value=request.headers.get(name);if(value)headers.set(name,value)}
    let body: Uint8Array | undefined
    if(request.method!=='GET' && request.method!=='HEAD') {
      if(Number(request.headers.get('content-length')||0)>65536)return fail(413,'request_too_large')
      const reader=request.body?.getReader();const chunks:Uint8Array[]=[];let size=0
      if(reader){let timedOut=false;const timer=setTimeout(()=>{timedOut=true;void reader.cancel()},10000)
        try{while(true){const item=await reader.read();if(timedOut)return fail(408,'request_timeout');if(item.done)break;size+=item.value.length;if(size>65536){await reader.cancel();return fail(413,'request_too_large')}chunks.push(item.value)}}finally{clearTimeout(timer);reader.releaseLock()}}
      body=Buffer.concat(chunks)
    }
    const upstream=await fetch(`http://127.0.0.1:3001${path}${new URL(request.url).search}`,{method:request.method,headers,body:body as BodyInit|undefined,redirect:'manual',signal:AbortSignal.timeout(15000),cache:'no-store'})
    const responseHeaders=new Headers(privateHeaders)
    for(const name of ['content-type','location','www-authenticate','retry-after']){const value=upstream.headers.get(name);if(value)responseHeaders.set(name,value)}
    for(const value of upstream.headers.getSetCookie())responseHeaders.append('set-cookie',value)
    return new Response(upstream.body,{status:upstream.status,headers:responseHeaders})
  }catch(error){return problem(error instanceof IntegrationError ? error : new IntegrationError(503,'oauth_unavailable'))}
}
