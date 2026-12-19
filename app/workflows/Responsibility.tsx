import { Select, Field } from '@/components/ui'
import { prisma } from '@/lib/prisma'
import { responsibleMembers, responsibilityLabel } from '@/lib/protocols/responsibility'

export async function Responsibility({collectionId,viewerId,current}:{collectionId:string;viewerId:string;current?:string|null}) {
  const options=await prisma.collectionMembership.findMany({
    where:responsibleMembers(collectionId),orderBy:{id:'asc'},take:101,select:{id:true,userId:true,role:true},
  })
  return <>
    <Select name="assigneeId" label="Responsible member" defaultValue={current===undefined?'unassigned':''} required={current!==undefined}>
      {current!==undefined&&<option value="" disabled>Choose a change</option>}
      {current!==null&&<option value="unassigned">Unassigned</option>}
      {options.slice(0,100).filter(m=>m.userId!==current).map(m=>
        <option value={m.userId} key={m.id}>{responsibilityLabel(m,viewerId)}</option>)}
      {options.length>100&&<option value="code">Use a member code</option>}
    </Select>
    {options.length>100&&<Field label="Member code" name="memberCode" maxLength={10}
      help="For members outside the first 100, choose Use a member code and enter their code."/>}
    <p>Managers can match codes in Collection Members. Assignment does not change permissions.</p>
  </>
}
