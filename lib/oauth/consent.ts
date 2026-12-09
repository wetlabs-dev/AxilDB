import { cookies } from 'next/headers'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { hashToken, SESSION_COOKIE, type AuthUser } from '@/lib/auth'
import { fail } from '@/lib/integrations/contracts'
import { validateGrants, validateScopeTargets } from '@/lib/integrations/authorization'
import { interaction } from './bridge'
export async function consentDetails(user: AuthUser, uid: string) {
  if(!/^[A-Za-z0-9_-]{10,200}$/.test(uid))return fail(400,'invalid_interaction')
  const jar=await cookies();const session=jar.get(SESSION_COOKIE)?.value
  if(!session)return fail(401,'login_required')
  const details=await interaction(jar.toString(),uid,'details')
  const client=await prisma.integrationClient.findFirst({where:{oauthClientId:details.clientId,firstParty:true,enabled:true}})
  if(!client)return fail(400,'invalid_client')
  const policy=await prisma.integrationPolicy.findUnique({where:{id:'default'}})
  if(!policy?.enabled)return fail(503,'integrations_disabled')
  const old=await prisma.oAuthConsent.findUnique({where:{uid}})
  if(old && (old.sessionHash!==hashToken(session)||old.userId!==user.id||old.clientId!==client.oauthClientId||old.consumedAt))return fail(400,'invalid_interaction')
  if(!old)await prisma.oAuthConsent.create({data:{uid,sessionHash:hashToken(session),userId:user.id,clientId:details.clientId,expiresAt:new Date(details.expiresAt*1000)}})
  const existing=await prisma.integrationAuthorization.findFirst({where:{userId:user.id,clientId:client.id,revokedAt:null},orderBy:{createdAt:'desc'}})
  return {details,client,existing,policy}
}
export async function decideConsent(user:AuthUser,uid:string,input:{deny?:boolean;grants?:unknown;days?:number}) {
  const {client,policy}=await consentDetails(user,uid)
  const grants=input.deny?{}:validateGrants(input.grants,JSON.parse(client.maxPermissions).filter((permission:string)=>!JSON.parse(policy.disabledOperations).includes(permission)))
  if(!input.deny)await validateScopeTargets(user,grants)
  const authorizationId=await prisma.$transaction(async tx=>{
    const used=await tx.oAuthConsent.updateMany({where:{uid,userId:user.id,consumedAt:null,expiresAt:{gt:new Date()}},data:{consumedAt:new Date()}})
    if(used.count!==1)return fail(409,'interaction_already_used')
    let id:string|undefined
    if(!input.deny){
      // Read the user/client grant inside the serializable transaction to prevent duplicate first grants.
      const existing=await tx.integrationAuthorization.findFirst({where:{userId:user.id,clientId:client.id,revokedAt:null},orderBy:{createdAt:'desc'}})
      const data={grantsJson:JSON.stringify(grants),oauthGrantId:randomUUID(),needsReauthorization:false,issuedAfter:new Date(),expiresAt:new Date(Date.now()+(input.days||30)*86400000),revokedAt:null}
      if(existing){await tx.integrationAuthorization.update({where:{id:existing.id},data:{...data,version:{increment:1}}});id=existing.id}
      else{id=(await tx.integrationAuthorization.create({data:{...data,userId:user.id,clientId:client.id}})).id}
    }
    await tx.integrationActivity.create({data:{actorId:user.id,clientId:client.id,authorizationId:id,requestId:randomUUID(),operation:input.deny?'oauth.consent.denied':'oauth.consent.authorized',interface:'OAUTH',status:input.deny?403:200,durationMs:0}})
    return id
  },{isolationLevel:'Serializable'})
  const result=await interaction((await cookies()).toString(),uid,input.deny?'deny':'authorize',authorizationId)
  if(!result.location)return fail(503,'oauth_unavailable')
  return result.location
}
