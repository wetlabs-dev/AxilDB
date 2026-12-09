import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID,randomBytes,createHash,scryptSync} from 'node:crypto'
import {PrismaClient} from '@prisma/client'
import {chromium,expect} from '@playwright/test'
import pg from 'pg'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {rotateKeys} from './rotate-keys.mjs'
import {createOAuthServer} from './server.mjs'
import {provision} from './provision.mjs'
process.env.DATABASE_URL ||= 'postgresql://postgres:integration-test@127.0.0.1:55445/axildb_integrations'
const dburl=new URL(process.env.DATABASE_URL)
assert(['127.0.0.1','localhost'].includes(dburl.hostname)&&dburl.port==='55445'&&dburl.pathname==='/axildb_integrations','Disposable OAuth database only')
const db=new PrismaClient(),base='http://localhost:3105',redirect='https://oauth-client.example.test/callback'
const hash=value=>createHash('sha256').update(value).digest('hex')
const suffix=randomUUID()
let browser,user,clientId,collection,service
try{
  const before=await db.oAuthSecret.findUniqueOrThrow({where:{id:'runtime'}})
  await Promise.all([provision(),provision()])
  assert.deepEqual((await db.oAuthSecret.findUniqueOrThrow({where:{id:'runtime'}})).value,before.value,'Concurrent provisioning preserves keys')
  const restricted=new URL(dburl);restricted.username='axildb_oauth';restricted.password=before.value.databasePassword
  if(process.argv.includes('--start-service'))service=await createOAuthServer({connectionString:restricted.toString(),baseUrl:base})
  const role=new pg.Client({connectionString:restricted.toString()});await role.connect()
  await assert.rejects(role.query('SELECT * FROM "PlantInstance"'))
  await assert.rejects(role.query('SELECT "passwordHash" FROM "User"'))
  await role.end()
  await db.integrationPolicy.upsert({where:{id:'default'},create:{enabled:true},update:{enabled:true,disabledOperations:'[]'}})
  const password=randomBytes(24).toString('hex'),salt=randomBytes(16).toString('hex')
  user=await db.user.create({data:{email:`oauth-${suffix}@example.test`,passwordHash:`${salt}:${scryptSync(password,salt,64).toString('hex')}`}})
  collection=await db.collection.create({data:{name:'OAuth test',slug:`oauth-${suffix}`,isDefault:true}})
  const session=randomBytes(32).toString('hex')
  await db.session.create({data:{userId:user.id,tokenHash:hash(session),expiresAt:new Date(Date.now()+3600000)}})
  const metadata=await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()
  assert.equal(metadata.issuer,base);assert.equal(metadata.authorization_endpoint,`${base}/oauth/authorize`)
  assert.deepEqual(metadata.code_challenge_methods_supported,['S256'])
  assert.ok(!metadata.grant_types_supported.includes('password'));assert.ok(!metadata.grant_types_supported.includes('client_credentials'))
  const jwks=await(await fetch(`${base}/oauth/jwks`)).json();assert.ok(jwks.keys.length);assert.ok(jwks.keys.every(key=>!key.d))
  const registration=await fetch(`${base}/oauth/register`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_name:'OAuth test client',redirect_uris:[redirect],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',application_type:'web',scope:'openid offline_access axildb.read'})})
  const client=await registration.json();assert.equal(registration.status,201,JSON.stringify(client));clientId=client.client_id
  browser=await chromium.launch({channel:'chrome',headless:true})
  const context=await browser.newContext();await context.addCookies([{name:'axildb_session',value:session,url:base}])
  const page=await context.newPage();let callbackUrl
  await page.route(`${base}/oauth/authorize/*`,async route=>{const result=await route.fetch({maxRedirects:0});const location=result.headers().location;if(location?.startsWith(redirect)){callbackUrl=location;await route.fulfill({status:200,body:'OAuth callback received'})}else await route.fulfill({response:result})})
  async function authorize({login=false,deny=false}={}){
    callbackUrl=undefined
    const verifier=randomBytes(32).toString('base64url'),state=randomUUID()
    const params=new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',scope:'openid offline_access axildb.read',resource:`${base}/mcp`,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state})
    if(login)await context.clearCookies()
    await page.goto(`${base}/oauth/authorize?${params}`)
    if(login){await expect(page.getByRole('heading',{name:'Sign in',exact:true})).toBeVisible();await page.getByLabel('Email',{exact:true}).first().fill(user.email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click()}
    assert.ok(!page.url().includes('/oauth/authorize?'), await page.locator('body').innerText())
    await expect(page.getByRole('heading',{name:'Authorize OAuth test client'})).toBeVisible({timeout:20000})
    const consentUrl=page.url()
    const csrf=await context.request.post(`${consentUrl}/decision`,{headers:{Origin:'https://untrusted.example'},data:{deny:true}})
    assert.equal(csrf.status(),403,'Cross-origin consent rejected')
    const decisionResponse=page.waitForResponse(response=>response.url().endsWith('/decision'))
    if(deny)await page.getByRole('button',{name:'Deny',exact:true}).click()
    else {
      await page.getByRole('checkbox',{name:'View account context',exact:true}).check()
      await page.getByRole('button',{name:'Review access',exact:true}).click()
      await page.getByRole('button',{name:'Authorize connection',exact:true}).click()
    }
    const decision=await decisionResponse;assert.equal(decision.status(),200,'Consent decision succeeded')
    await expect.poll(()=>callbackUrl,{timeout:20000}).toBeTruthy()
    const returned=new URL(callbackUrl);assert.equal(returned.searchParams.get('state'),state);if(deny){assert.equal(returned.searchParams.get('error'),'access_denied');return}
    assert.ok(returned.searchParams.get('code'),'Authorization code returned')
    const replay=await context.request.post(`${consentUrl}/decision`,{headers:{Origin:base},data:{deny:true}});assert.ok(replay.status()>=400,'Consumed handoff rejected')
    return {code:returned.searchParams.get('code'),verifier}
  }
  async function token(values){return fetch(`${base}/oauth/token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,resource:`${base}/mcp`,...values})})}
  const code=await authorize()
  assert.equal((await token({grant_type:'authorization_code',code:code.code,code_verifier:'incorrect-verifier-which-is-long-enough-for-pkce',redirect_uri:redirect})).status,400)
  let response=await token({grant_type:'authorization_code',code:code.code,code_verifier:code.verifier,redirect_uri:redirect})
  let tokens=await response.json();assert.equal(response.status,200,JSON.stringify(tokens));assert.ok(tokens.refresh_token)
  const me=value=>fetch(`${base}/api/v1/me`,{headers:{Authorization:`Bearer ${value}`}})
  assert.equal((await me(tokens.access_token)).status,200)
  assert.equal((await me(tokens.id_token)).status,401,'ID tokens cannot be API credentials')
  const sdk=new Client({name:'OAuth validation',version:'1.0.0'});await sdk.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`),{requestInit:{headers:{Authorization:`Bearer ${tokens.access_token}`}}}));assert.equal((await sdk.listTools()).tools.length,1);assert.deepEqual((await sdk.callTool({name:'get_current_user',arguments:{}})).structuredContent,{id:user.id});await sdk.close()
  if(process.argv.includes('--inspector')){const inspected=JSON.parse(execFileSync('npx',['--yes','@modelcontextprotocol/inspector@2.18.0','--cli',`${base}/mcp`,'--transport','http','--method','tools/list','--header',`Authorization: Bearer ${tokens.access_token}`],{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}));assert.equal(inspected.tools.length,1);console.log('MCP Inspector 2.18.0: authenticated HTTP initialization and tools/list passed.')}
  const management=await (await context.request.get(`${base}/api/integrations/manage`)).json();assert.ok(management.clients.every(item=>!('oauthMetadataJson' in item)),'Client credentials never exposed')
  if(service){await service.close();service=await createOAuthServer({connectionString:restricted.toString(),baseUrl:base});assert.equal((await me(tokens.access_token)).status,200,'Restart preserves tokens')}
  const stored=await db.oAuthArtifact.findUniqueOrThrow({where:{model_key:{model:'AccessToken',key:hash(tokens.access_token)}}})
  assert.ok(!JSON.stringify(stored).includes(tokens.access_token),'Bearer token not stored in payload')
  response=await token({grant_type:'refresh_token',refresh_token:tokens.refresh_token});const refreshed=await response.json();assert.equal(response.status,200,JSON.stringify(refreshed));assert.notEqual(refreshed.refresh_token,tokens.refresh_token)
  assert.equal((await me(refreshed.access_token)).status,200)
  assert.equal((await token({grant_type:'refresh_token',refresh_token:tokens.refresh_token})).status,400,'Refresh replay rejected')
  assert.equal((await me(refreshed.access_token)).status,401,'Refresh replay revokes family')
  const second=await authorize();response=await token({grant_type:'authorization_code',code:second.code,code_verifier:second.verifier,redirect_uri:redirect});tokens=await response.json();assert.equal(response.status,200,JSON.stringify(tokens))
  assert.equal((await token({grant_type:'authorization_code',code:second.code,code_verifier:second.verifier,redirect_uri:redirect})).status,400,'Code replay rejected')
  assert.equal((await me(tokens.access_token)).status,401)
  const third=await authorize();response=await token({grant_type:'authorization_code',code:third.code,code_verifier:third.verifier,redirect_uri:redirect});tokens=await response.json();assert.equal(response.status,200,JSON.stringify(tokens))
  await db.integrationAuthorization.updateMany({where:{userId:user.id},data:{grantsJson:'{}'}})
  assert.equal((await me(tokens.access_token)).status,403,'Current permission reduction enforced')
  await db.integrationAuthorization.updateMany({where:{userId:user.id},data:{revokedAt:new Date()}})
  assert.equal((await me(tokens.access_token)).status,401)
  assert.equal((await token({grant_type:'refresh_token',refresh_token:tokens.refresh_token})).status,400)
  await authorize({login:true,deny:true})
  const fourth=await authorize();response=await token({grant_type:'authorization_code',code:fourth.code,code_verifier:fourth.verifier,redirect_uri:redirect});tokens=await response.json();assert.equal(response.status,200)
  await db.integrationClient.updateMany({where:{oauthClientId:clientId},data:{enabled:false}});assert.equal((await me(tokens.access_token)).status,401);assert.equal((await token({grant_type:'refresh_token',refresh_token:tokens.refresh_token})).status,401)
  await db.integrationClient.updateMany({where:{oauthClientId:clientId},data:{enabled:true}})
  await db.user.update({where:{id:user.id},data:{disabledAt:new Date()}});assert.equal((await me(tokens.access_token)).status,401);assert.equal((await token({grant_type:'refresh_token',refresh_token:tokens.refresh_token})).status,400)
  await db.user.update({where:{id:user.id},data:{disabledAt:null}})
  const revoke=await fetch(`${base}/oauth/revoke`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,token:tokens.refresh_token,token_type_hint:'refresh_token'})});assert.equal(revoke.status,200);assert.equal((await me(tokens.access_token)).status,401)
  assert.equal((await token({grant_type:'client_credentials'})).status,400)
  const wrongAudience=await authorize();assert.equal((await token({grant_type:'authorization_code',code:wrongAudience.code,code_verifier:wrongAudience.verifier,redirect_uri:redirect,resource:'https://wrong.example/mcp'})).status,400,'Wrong audience rejected')
  if(service){
    await rotateKeys();await service.close();service=await createOAuthServer({connectionString:restricted.toString(),baseUrl:base})
    const rotated=await(await fetch(`${base}/oauth/jwks`)).json();assert.ok(rotated.keys.length>=2);assert.notEqual(rotated.keys[0].kid,jwks.keys[0].kid);assert.ok(rotated.keys.every(key=>!key.d))
    await rotateKeys(undefined,true);await service.close();service=await createOAuthServer({connectionString:restricted.toString(),baseUrl:base});assert.equal(await db.oAuthArtifact.count(),0,'Emergency rotation invalidates all sessions')
  }
  const nativeResponse=await fetch(`${base}/oauth/register`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:['http://127.0.0.1:6276/oauth/callback'],application_type:'native',grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'none'})});const native=await nativeResponse.json();assert.equal(nativeResponse.status,201);try{const result=await fetch(`${base}/oauth/authorize?${new URLSearchParams({client_id:native.client_id,redirect_uri:'http://127.0.0.1:6276/oauth/callback',response_type:'code',scope:'axildb.read',resource:`${base}/mcp`,code_challenge:randomBytes(32).toString('base64url'),code_challenge_method:'S256'})}`,{redirect:'manual'});assert.equal(result.status,303);assert.ok(result.headers.get('location')?.startsWith(`${base}/account/authorize/`),'Loopback redirect survives Next proxy unchanged')}finally{await db.integrationClient.deleteMany({where:{oauthClientId:native.client_id}})}
  const bad=await fetch(`${base}/oauth/register`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:['https://example.test/*'],response_types:['code'],grant_types:['authorization_code'],token_endpoint_auth_method:'none'})})
  assert.equal(bad.status,400)
  const noPkce=await fetch(`${base}/oauth/authorize?${new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',scope:'axildb.read',resource:`${base}/mcp`})}`,{redirect:'manual'})
  assert.ok(noPkce.status===400||noPkce.headers.get('location')?.includes('error='))
  const audit=await db.integrationActivity.findMany({where:{actorId:user.id}})
  assert.ok(!JSON.stringify(audit).includes(tokens.access_token))
  console.log('First-party OAuth passed: discovery/JWKS, restricted role, concurrent provisioning, existing session and password login, consent approval/denial/CSRF/replay, restart persistence, key rotation, official MCP SDK, code+S256, real token issuance, audience/type enforcement, refresh rotation/replay, code replay, permission reduction, user/client disable, token revocation, redirect policy and audit secrecy.')
}finally{
  await browser?.close()
  await service?.close()
  if(clientId)await db.integrationClient.deleteMany({where:{oauthClientId:clientId}})
  if(collection)await db.collection.delete({where:{id:collection.id}})
  if(user){await db.oAuthConsent.deleteMany({where:{userId:user.id}});await db.user.delete({where:{id:user.id}})}
  await db.$disconnect()
}
