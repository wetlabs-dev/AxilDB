import type { DB } from './store'
import { collectionRoleLabel } from '../roles'

export function responsibleMembers(collectionId:string) {
  return {collectionId,status:'ACTIVE',role:{in:['GARDENER','ADMIN','MANAGER','OWNER']},
    user:{disabledAt:null}}
}

export function findAssignee(db:DB,collectionId:string,userId:string) {
  return db.collectionMembership.findFirst({where:{...responsibleMembers(collectionId),userId},
    select:{id:true,userId:true,role:true,updatedAt:true}})
}

export async function eligibleAssignee(db:DB,collectionId:string,userId:string) {
  const member=await findAssignee(db,collectionId,userId)
  if(!member) throw Error('Select an active gardener or manager.')
  return member
}

export function memberCode(id:string) {
  return id.slice(-10)
}

export function responsibilityLabel(member:{id:string,userId:string,role:string},viewerId:string) {
  return (member.userId===viewerId?'You · ':'')+collectionRoleLabel(member.role)+' · '+memberCode(member.id)
}
