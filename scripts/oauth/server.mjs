import http from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import Provider, { errors } from 'oidc-provider'
import { adapterFactory } from './adapter.mjs'

export async function createOAuthServer({ connectionString, baseUrl, port = 3001, host = '127.0.0.1' }) {
  const origin = new URL(baseUrl)
  if (origin.origin !== baseUrl || origin.username || origin.password || (origin.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(origin.hostname))) throw new Error('Invalid canonical OAuth origin')
  const db = new pg.Pool({ connectionString, max: 5, statement_timeout: 10000 })
  const { rows } = await db.query('SELECT value FROM "OAuthSecret" WHERE id=$1',['runtime'])
  const secret = rows[0]?.value
  if (!secret?.jwks || !secret?.cookieKeys || !secret?.bridgeKey) throw new Error('OAuth secrets are not provisioned')
  const permissions=JSON.parse(readFileSync(new URL('./registry.json',import.meta.url),'utf8'))
  const Adapter=adapterFactory(db,permissions)
  const resource=`${baseUrl}/mcp`
  const provider=new Provider(baseUrl, {
    adapter: Adapter, jwks: secret.jwks,
    cookies: { keys: secret.cookieKeys, short: { path:'/',httpOnly:true,sameSite:'lax',secure:origin.protocol==='https:' }, long:{httpOnly:true,sameSite:'lax',secure:origin.protocol==='https:'} },
    routes: { authorization:'/oauth/authorize',token:'/oauth/token',jwks:'/oauth/jwks',registration:'/oauth/register',revocation:'/oauth/revoke',introspection:'/oauth/introspect' },
    scopes:['openid','offline_access','axildb.read'], claims:{openid:['sub']},
    responseTypes:['code'], clientAuthMethods:['none','client_secret_post','client_secret_basic'],
    pkce:{required:()=>true},
    features:{devInteractions:{enabled:false},registration:{enabled:true},registrationManagement:{enabled:false},revocation:{enabled:true,allowedPolicy:(_ctx,client,token)=>client.clientId===token.clientId},introspection:{enabled:false},userinfo:{enabled:false},rpInitiatedLogout:{enabled:false},
      resourceIndicators:{enabled:true,defaultResource:()=>resource,useGrantedResource:()=>true,getResourceServerInfo:async(_ctx,value)=>{if(value!==resource)throw new errors.InvalidTarget();return {scope:'axildb.read',audience:resource,accessTokenFormat:'opaque',accessTokenTTL:300}}}},
    ttl:{IdToken:300,AccessToken:300,AuthorizationCode:60,Interaction:600,Grant:2592000,RefreshToken:2592000,Session:86400},
    rotateRefreshToken:()=>true,
    issueRefreshToken:(_ctx,client)=>client.grantTypeAllowed('refresh_token'),
    expiresWithSession:()=>false,
    loadExistingGrant:async ctx=>ctx.oidc.result?.consent?.grantId ? provider.Grant.find(ctx.oidc.result.consent.grantId) : undefined,
    findAccount:async(_ctx,id)=>{const result=await db.query('SELECT id FROM "User" WHERE id=$1 AND "disabledAt" IS NULL',[id]);return result.rowCount?{accountId:id,claims:async()=>({sub:id})}:undefined},
    interactions:{url:(_ctx,interaction)=>`${baseUrl}/account/authorize/${interaction.uid}`},
    extraClientMetadata:{properties:['axildb_policy'],validator(_ctx,_key,_value,metadata){
      if(!metadata.redirect_uris?.length || metadata.redirect_uris.length>10)throw new errors.InvalidClientMetadata('One to ten redirect URIs required')
      for(const value of metadata.redirect_uris){const url=new URL(value);if(url.username||url.password||url.hash||value.includes('*')||value.length>2048||url.protocol!=='https:' && !(metadata.application_type==='native' && url.protocol==='http:' && ['127.0.0.1','[::1]'].includes(url.hostname)))throw new errors.InvalidClientMetadata('Exact HTTPS or native loopback redirects required')}
      if(metadata.grant_types?.some(type=>!['authorization_code','refresh_token'].includes(type)) || metadata.response_types?.some(type=>type!=='code'))throw new errors.InvalidClientMetadata('Only code and refresh grants are supported')
      if(metadata.jwks_uri||metadata.sector_identifier_uri||metadata.request_uris?.length||metadata.initiate_login_uri)throw new errors.InvalidClientMetadata('Remote metadata retrieval is disabled')
      if((metadata.client_name||'').length>100)throw new errors.InvalidClientMetadata('Client name too long')
    }},
    renderError:async(ctx,out)=>{ctx.type='application/json';ctx.body={error:out.error,error_description:'OAuth request could not be completed.'}},
  })
  provider.proxy=true
  provider.use(async(ctx,next)=>{
    ctx.set('Cache-Control','no-store');ctx.set('Referrer-Policy','no-referrer')
    const policy=await db.query('SELECT enabled FROM "IntegrationPolicy" WHERE id=\'default\'')
    if(!policy.rows[0]?.enabled){ctx.status=503;ctx.body={error:'temporarily_unavailable'};return}
    if(ctx.path==='/oauth/register'){
      if(process.env.AXILDB_OAUTH_REGISTRATION_ENABLED==='false'){ctx.status=403;ctx.body={error:'registration_disabled'};return}
      const count=await db.query('SELECT COUNT(*)::int AS count FROM "IntegrationClient" WHERE "registrationSource"=\'DYNAMIC\'')
      if(count.rows[0].count>=1000){ctx.status=429;ctx.body={error:'registration_limit'};return}
    }
    // Shared budget; no spoofable forwarded-IP trust. Edge proxy can add per-source controls.
    const key=`oauth:${ctx.path==='/oauth/register'?'registration':'requests'}:${Math.floor(Date.now()/60000)}`
    const rate=await db.query('INSERT INTO "IntegrationRateWindow" (key,count,"expiresAt") VALUES ($1,1,$2) ON CONFLICT(key) DO UPDATE SET count="IntegrationRateWindow".count+1 RETURNING count',[key,new Date(Date.now()+120000)])
    if(rate.rows[0].count>(ctx.path==='/oauth/register'?20:1000)){ctx.status=429;ctx.set('Retry-After','60');ctx.body={error:'rate_limited'};return}
    await next()
  })
  for(const event of ['authorization.success','authorization.error','grant.success','grant.error','grant.revoked','registration_create.success'])provider.on(event,ctx=>{
    const actor=ctx?.oidc?.account?.accountId || ctx?.oidc?.entities?.AccessToken?.accountId || ctx?.oidc?.entities?.RefreshToken?.accountId || null
    const clientId=ctx?.oidc?.client?.clientId || null
    void db.query('INSERT INTO "IntegrationActivity" (id,"requestId",operation,interface,status,"durationMs","actorId","clientId") VALUES ($1,$2,$3,\'OAUTH\',$4,0,$5,$6)',[randomUUID(),randomUUID(),event,event.endsWith('error')?400:200,actor,clientId]).catch(()=>{})
  })
  const callback=provider.callback()
  const server=http.createServer(async(req,res)=>{
    try{
      res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer')
      if(req.url==='/health/live'){res.end('{"status":"live"}');return}
      if(req.url==='/health/ready'){await db.query('SELECT 1 FROM "OAuthSecret" WHERE id=\'runtime\'');res.end('{"status":"ready"}');return}
      // Only loopback traffic reaches this service; overwrite all proxy authority headers.
      req.headers.host=origin.host;req.headers['x-forwarded-host']=origin.host;req.headers['x-forwarded-proto']=origin.protocol.slice(0,-1)
      if(req.url==='/internal/interaction'){
        const supplied=Buffer.from(req.headers['x-axildb-oauth-bridge']||'');const expected=Buffer.from(secret.bridgeKey)
        if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){res.writeHead(403).end();return}
        let body='';for await(const chunk of req){body+=chunk;if(body.length>65536)throw new Error('Body too large')}
        const input=JSON.parse(body)
        const details=await provider.interactionDetails(req,res)
        if(details.uid!==input.uid || details.result)throw new Error('Invalid interaction')
        const client=await provider.Client.find(details.params.client_id)
        if(!client)throw new Error('Invalid client')
        if(input.action==='details'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({uid:details.uid,clientId:client.clientId,clientName:client.clientName||'Unverified application',redirectUri:details.params.redirect_uri,expiresAt:details.exp,scope:details.params.scope}));return}
        const consent=await db.query('SELECT * FROM "OAuthConsent" WHERE uid=$1 AND "consumedAt" IS NOT NULL AND "expiresAt">NOW()',[details.uid])
        if(!consent.rowCount || consent.rows[0].clientId!==client.clientId)throw new Error('Invalid consent')
        let result
        if(input.action==='deny')result={error:'access_denied',error_description:'The user denied access.'}
        else{
          const row=(await db.query(`SELECT a.* FROM "IntegrationAuthorization" a JOIN "IntegrationClient" c ON c.id=a."clientId" JOIN "User" u ON u.id=a."userId" WHERE a.id=$1 AND a."userId"=$2 AND c."oauthClientId"=$3 AND a."revokedAt" IS NULL AND a."needsReauthorization"=false AND a."expiresAt">NOW() AND c.enabled=true AND u."disabledAt" IS NULL`,[input.authorizationId,consent.rows[0].userId,client.clientId])).rows[0]
          if(!row?.oauthGrantId)throw new Error('Invalid authorization')
          const grant=new provider.Grant({jti:row.oauthGrantId,accountId:row.userId,clientId:client.clientId})
          grant.addOIDCScope('openid offline_access axildb.read');grant.addResourceScope(resource,'axildb.read');await grant.save()
          result={login:{accountId:row.userId,remember:false},consent:{grantId:grant.jti}}
        }
        const location=await provider.interactionResult(req,res,result,{mergeWithLastSubmission:false})
        res.setHeader('Content-Type','application/json');res.end(JSON.stringify({location}));return
      }
      callback(req,res)
    }catch{if(!res.headersSent){res.statusCode=400;res.setHeader('Content-Type','application/json')}res.end('{"error":"invalid_request"}')}
  })
  server.requestTimeout=15000;server.headersTimeout=10000
  // Bounded background cleanup; does not sit on the token request path.
  const cleanup=setInterval(()=>{void db.query('DELETE FROM "OAuthArtifact" WHERE (model,key) IN (SELECT model,key FROM "OAuthArtifact" WHERE "expiresAt"<NOW() LIMIT 1000)').catch(()=>{})},60000);cleanup.unref()
  await new Promise(resolve=>server.listen(port,host,resolve))
  return {server,provider,db,close:async()=>{clearInterval(cleanup);await new Promise(resolve=>server.close(resolve));await db.end()}}
}
