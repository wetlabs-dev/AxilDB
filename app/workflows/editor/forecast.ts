'use server'

import { RecipeReview } from '@/components/workflows/RecipeReview'
import { workflowMember } from '@/lib/protocols/access'
import { forecast } from '@/lib/protocols/forecast'
import { prisma } from '@/lib/prisma'
import { z } from 'zod'

export async function checkDraft(slug:string,id:string,accession:string,draft:unknown,values:unknown){
  const {collection,user}=await workflowMember('MANAGER',z.string().min(1).max(160).parse(slug))
  try{
    const {recipe,...result}=await prisma.$transaction(async db=>{
      await db.$executeRaw`SET TRANSACTION READ ONLY`
      return forecast(db,{collectionId:collection.id,userId:user.id},z.string().min(1).max(100).parse(id),
        z.string().trim().max(160).parse(accession),draft,values,new Date())
    },{isolationLevel:'RepeatableRead'})
    // Send only the rendered formulation. The source snapshot stays on the server.
    return {result,recipePanel:recipe?await RecipeReview({recipe,userId:user.id}):null}
  }catch(error){
    const message=error instanceof Error&&error.constructor===Error?error.message:'Check the active accession ID and draft settings in this collection.'
    return {error:message}
  }
}
