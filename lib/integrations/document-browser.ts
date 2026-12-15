import {prisma} from '../prisma'
import type {AuthUser} from '../auth'
import {executeOperation} from './service'
import {operations} from './registry'
import {binary,jobStatus} from './media-contracts'
import {fail} from './contracts'
export async function browserArtifact(user:AuthUser,id:string,download:boolean){
 const row=await prisma.integrationMutationPreview.findFirst({where:{id,userId:user.id,operation:'documents.artifacts.queue'},select:{authorizationId:true,collectionId:true}})
 if(!row)return fail(404,'document_unavailable')
 const auth=await prisma.integrationAuthorization.findFirstOrThrow({where:{id:row.authorizationId,userId:user.id},select:{clientId:true}})
 const op=operations.find(o=>o.id===(download?'documents.artifacts.download':'documents.artifacts.read'))!
 const output=await executeOperation({user,authorizationId:row.authorizationId,clientId:auth.clientId,grants:{},maxPermissions:[],disabledOperations:[]},op,{collectionId:row.collectionId,artifactId:id})
 if(download)await prisma.auditLog.create({data:{userId:user.id,collectionId:row.collectionId,entityType:'PRIVATE_ARTIFACT',entityId:id,action:'DOWNLOAD',summary:'Downloaded saved document'}})
 return download?binary.parse(output):jobStatus.parse(output)
}
